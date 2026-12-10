#!/usr/bin/env node
/**
 * Builds Stylo for Vercel (Build Output API v3). vercel.json hands the whole build to this script
 * (`builds` + @vercel/static-build → `npm run vercel-build`), which also stops Vercel from turning
 * every file under api/ into a public function. Locally: `npm run vercel-build` or `npx vercel build`.
 *
 * Output, in .vercel/output/:
 *   functions/index.func/   ONE Node function = the whole Fastify app (api/src/vercel.ts) with the
 *                           two built websites, the migrations and production node_modules, laid out
 *                           like the repository so every path the server uses stays the same.
 *   static/                 every non-HTML file of both websites (bundles, fonts, images, favicons)
 *                           served from Vercel's CDN; pages and /v1 go to the function.
 *   config.json             routes + the daily clean-up cron (/v1/internal/cron/daily).
 *
 * On a production deployment with DATABASE_URL set, pending migrations are applied first
 * (STYLO_MIGRATE_ON_BUILD=0 turns that off).
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.vercel', 'output');
const FUNC = join(OUT, 'functions', 'index.func');
const STATIC = join(OUT, 'static');
const NODE_RUNTIME = process.env.STYLO_NODE_RUNTIME ?? 'nodejs22.x';
// Next to the database: Supabase project in eu-west-1 (Ireland) → Vercel Dublin. Same value as vercel.json.
const REGION = process.env.STYLO_VERCEL_REGION ?? 'dub1';

const run = (cmd, cwd = ROOT, env = {}) => {
  console.log(`\n▶ ${cmd}${cwd === ROOT ? '' : `   (in ${cwd.slice(ROOT.length + 1)})`}`);
  execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
};

// 0. Dependencies of the three apps (vercel.json uses `builds`, so Vercel only runs this script;
//    locally, folders that are already installed are kept).
for (const app of ['api', 'admin', 'mobile']) {
  if (process.env.VERCEL || !existsSync(join(ROOT, app, 'node_modules'))) {
    // --include=dev: the build tools are devDependencies, and NODE_ENV=production (set in Vercel)
    // would otherwise make npm skip them.
    run('npm ci --include=dev --no-audit --no-fund', join(ROOT, app));
  }
}

// 1. Build the API, the customer site and the back office (same commands as `npm run build`).
//    Error monitoring: one SENTRY_DSN in Vercel also reaches both websites (their DSN is baked in
//    at build time). Empty = off; the build never needs it.
const sentryDsn = process.env.SENTRY_DSN?.trim();
if (sentryDsn) {
  process.env.EXPO_PUBLIC_SENTRY_DSN ||= sentryDsn;
  process.env.VITE_SENTRY_DSN ||= sentryDsn;
  process.env.EXPO_PUBLIC_SENTRY_ENV ||= process.env.VERCEL_ENV || 'production';
  process.env.VITE_SENTRY_ENV ||= process.env.VERCEL_ENV || 'production';
  console.log('• Sentry: on for the API and both websites');
} else {
  console.log('• Sentry: off (SENTRY_DSN not set)');
}
run('npm run build');

// 2. Database: apply pending migrations on production deployments.
const migrate =
  process.env.STYLO_MIGRATE_ON_BUILD !== '0' && process.env.VERCEL_ENV === 'production' && process.env.DATABASE_URL;
if (migrate) run('node api/dist/scripts/migrate.js');
else console.log('\n• migrations not run on this build (production deployments with DATABASE_URL only)');

// 3. The function: the repository layout, trimmed to what the server reads at runtime.
rmSync(OUT, { recursive: true, force: true });
mkdirSync(FUNC, { recursive: true });
const copy = (from, to = from) => cpSync(join(ROOT, from), join(FUNC, to), { recursive: true });
copy('api/dist');
copy('api/package.json');
copy('api/package-lock.json');
copy('mobile/dist');
copy('admin/dist');
copy('database/migrations');
run('npm ci --omit=dev --no-audit --no-fund', join(FUNC, 'api'));
writeFileSync(join(FUNC, 'index.mjs'), "export { default } from './api/dist/vercel.js';\n");
writeFileSync(
  join(FUNC, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: NODE_RUNTIME,
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      maxDuration: 30,
      regions: [REGION],
    },
    null,
    2,
  ),
);

// 4. Every file of the two websites except their HTML pages goes to the CDN: the function does
//    not serve files (no @fastify/static on Vercel, see staticFiles in api/src/web.ts). HTML pages
//    stay in the function, which adds SEO tags, the CSP and the admin SPA fallback.
const toStatic = (from, to) => {
  if (!existsSync(join(ROOT, from))) return;
  cpSync(join(ROOT, from), join(STATIC, to), { recursive: true, filter: (src) => !src.endsWith('.html') });
};
toStatic('mobile/dist', '.');
toStatic('admin/dist', 'admin');

const immutable = {
  'cache-control': 'public, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
};
writeFileSync(
  join(OUT, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/(_expo/static|assets|admin/assets)/(.*)$', headers: immutable, continue: true },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index' },
      ],
      // Daily clean-up at 01:15 UTC (03:15 in Libya). Vercel sends Authorization: Bearer $CRON_SECRET.
      crons: [{ path: '/v1/internal/cron/daily', schedule: '15 1 * * *' }],
    },
    null,
    2,
  ),
);

console.log(`\n✓ Vercel output ready: ${OUT.slice(ROOT.length + 1)} (function ${NODE_RUNTIME} + static files + daily cron)`);
