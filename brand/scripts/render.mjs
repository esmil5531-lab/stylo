// STYLO — renders brand/**/*.svg to PNG and installs the app icons, splash and favicons.
//   node brand/scripts/render.mjs          (after: python brand/scripts/build_logo.py)
// Uses sharp from api/node_modules (already a dependency of the API).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
const sharp = createRequire(join(REPO, 'api', 'package.json'))('sharp');

const png = async (svg, out, width, opts = {}) => {
  mkdirSync(dirname(out), { recursive: true });
  let img = sharp(svg, { density: 384 }).resize({ width });
  if (opts.flatten) img = img.flatten({ background: opts.flatten });
  await img.png({ compressionLevel: 9 }).toFile(out);
  console.log('png', out.replace(REPO + '/', ''), width);
};

// 1. Every logo at 1× (1000 px wide) and 2× for print/web.
for (const f of readdirSync(join(ROOT, 'logo')).filter((n) => n.endsWith('.svg'))) {
  const base = join(ROOT, 'logo', 'png', f.replace('.svg', ''));
  await png(join(ROOT, 'logo', f), `${base}.png`, 1000);
  await png(join(ROOT, 'logo', f), `${base}@2x.png`, 2000);
}

// 2. App icons (Expo / EAS: 1024 × 1024 PNG; iOS icon must be opaque — it has a full background).
const icons = join(ROOT, 'icons');
await png(join(icons, 'app-icon.svg'), join(icons, 'png', 'app-icon-1024.png'), 1024);
await png(join(icons, 'app-icon-light.svg'), join(icons, 'png', 'app-icon-light-1024.png'), 1024);
await png(join(icons, 'android-foreground.svg'), join(icons, 'png', 'android-foreground-1024.png'), 1024);
await png(join(icons, 'android-background.svg'), join(icons, 'png', 'android-background-1024.png'), 1024);
await png(join(icons, 'android-monochrome.svg'), join(icons, 'png', 'android-monochrome-1024.png'), 1024);
for (const s of [16, 32, 48, 180, 192, 196, 512]) {
  await png(join(icons, 'favicon.svg'), join(icons, 'png', `favicon-${s}.png`), s);
}

// 3. Splash image (centred on navy by expo-splash-screen).
await png(join(ROOT, 'splash', 'splash.svg'), join(ROOT, 'splash', 'splash-1024.png'), 1024);

// 4. Install into the apps.
const install = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  console.log('install', to.replace(REPO + '/', ''));
};
const assets = join(REPO, 'mobile', 'assets');
install(join(icons, 'png', 'app-icon-1024.png'), join(assets, 'icon.png'));
install(join(icons, 'png', 'android-foreground-1024.png'), join(assets, 'android-icon-foreground.png'));
install(join(icons, 'png', 'android-background-1024.png'), join(assets, 'android-icon-background.png'));
install(join(icons, 'png', 'android-monochrome-1024.png'), join(assets, 'android-icon-monochrome.png'));
install(join(icons, 'png', 'favicon-196.png'), join(assets, 'favicon.png'));
install(join(ROOT, 'splash', 'splash-1024.png'), join(assets, 'splash-icon.png'));
install(join(icons, 'favicon.svg'), join(REPO, 'admin', 'public', 'favicon.svg'));
install(join(icons, 'png', 'favicon-180.png'), join(REPO, 'admin', 'public', 'apple-touch-icon.png'));

// 5. Artwork used inside the app (onboarding, hero without a photo, login).
const appBrand = join(assets, 'brand');
for (const [from, to] of [
  [join(ROOT, 'textures', 'navy-fabric-portrait.jpg'), 'navy-fabric-portrait.jpg'],
  [join(ROOT, 'textures', 'navy-fabric-wide.jpg'), 'navy-fabric-wide.jpg'],
  [join(ROOT, 'logo', 'png', 'stylo-logo-reversed-transparent.png'), 'logo-reversed.png'],
  [join(ROOT, 'logo', 'png', 'stylo-logo-primary.png'), 'logo-primary.png'],
  [join(ROOT, 'logo', 'png', 'stylo-mark-silver.png'), 'mark-silver.png'],
  [join(ROOT, 'logo', 'png', 'stylo-mark-navy.png'), 'mark-navy.png'],
]) {
  install(from, join(appBrand, to));
}

// 6. Back office (STYLO Admin / STYLO Store): logo + fabric, served from admin/public/brand/.
const adminBrand = join(REPO, 'admin', 'public', 'brand');
for (const [from, to] of [
  [join(ROOT, 'logo', 'stylo-logo-horizontal-reversed.svg'), 'logo-horizontal-reversed.svg'],
  [join(ROOT, 'logo', 'stylo-logo-horizontal.svg'), 'logo-horizontal.svg'],
  [join(ROOT, 'logo', 'stylo-logo-primary.svg'), 'logo-primary.svg'],
  [join(ROOT, 'logo', 'stylo-mark-silver.svg'), 'mark-silver.svg'],
  [join(ROOT, 'textures', 'navy-fabric-wide.jpg'), 'navy-fabric-wide.jpg'],
]) {
  install(from, join(adminBrand, to));
}

// 7. Customer website (Google, link previews, phones' home screen): served at the site root
//    from mobile/public (Expo copies it into the web export).
const site = join(REPO, 'mobile', 'public');
install(join(icons, 'favicon.svg'), join(site, 'favicon.svg'));
install(join(icons, 'png', 'favicon-180.png'), join(site, 'apple-touch-icon.png'));
install(join(icons, 'png', 'favicon-192.png'), join(site, 'icon-192.png'));
install(join(icons, 'png', 'favicon-512.png'), join(site, 'icon-512.png'));
// logo.png: square 512 px on white (schema.org Organization logo, Google Knowledge Panel).
await sharp(join(ROOT, 'logo', 'stylo-logo-primary.svg'), { density: 384 })
  .resize({ width: 512, height: 512, fit: 'contain', background: '#FFFFFF' })
  .flatten({ background: '#FFFFFF' })
  .png({ compressionLevel: 9 })
  .toFile(join(site, 'logo.png'));
console.log('png mobile/public/logo.png 512');
// og-image.png: 1200 × 630 link-preview card = the Arabic lockup on deep navy.
const lockup = await sharp(join(ROOT, 'logo', 'stylo-lockup-ar-navy.svg'), { density: 384 })
  .resize({ height: 560 })
  .png()
  .toBuffer();
await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#0B1F2E' } })
  .composite([{ input: lockup, gravity: 'center' }])
  .png({ compressionLevel: 9 })
  .toFile(join(site, 'og-image.png'));
console.log('png mobile/public/og-image.png 1200x630');

// 8. Social media kit (profile pictures, covers, transparent logos): brand/social/, also published at
//    https://<site>/brand-kit/<file> (mobile/public/brand-kit) so it can be downloaded from a phone.
const social = join(ROOT, 'social');
const kitPublic = join(site, 'brand-kit');
mkdirSync(social, { recursive: true });
const NAVY = '#0B1F2E';
const IVORY = '#F8F6F1';
const logoBuf = (file, size) => sharp(join(ROOT, 'logo', file), { density: 600 }).resize(size).png().toBuffer();
const onCanvas = async (out, width, height, background, layers) => {
  const parts = [];
  for (const l of layers) parts.push({ input: await logoBuf(l.file, l.size), gravity: 'center' });
  await sharp({ create: { width, height, channels: 4, background } })
    .composite(parts)
    .png({ compressionLevel: 9 })
    .toFile(join(social, out));
  console.log('png brand/social/' + out, `${width}x${height}`);
};
// Profile pictures 1080 × 1080: the platforms crop them to a circle, so the logo stays inside
// a circle of 86 % of the width (its corners never touch the crop).
await onCanvas('stylo-profile-navy-1080.png', 1080, 1080, NAVY, [{ file: 'stylo-logo-reversed-transparent.svg', size: { height: 720 } }]);
await onCanvas('stylo-profile-ivory-1080.png', 1080, 1080, IVORY, [{ file: 'stylo-logo-primary.svg', size: { height: 720 } }]);
await onCanvas('stylo-profile-mark-navy-1080.png', 1080, 1080, NAVY, [{ file: 'stylo-mark-silver.svg', size: { width: 640 } }]);
// Covers: X/Twitter header 1500 × 500, Facebook cover 1640 × 856 (logo kept in the centre safe zone).
await onCanvas('stylo-cover-x-1500x500.png', 1500, 500, NAVY, [{ file: 'stylo-logo-horizontal-reversed.svg', size: { height: 220 } }]);
await onCanvas('stylo-cover-facebook-1640x856.png', 1640, 856, NAVY, [{ file: 'stylo-logo-horizontal-reversed.svg', size: { height: 260 } }]);
// Story / reels cover 1080 × 1920 (Arabic lockup in the middle, clear of the top and bottom bars).
await onCanvas('stylo-story-1080x1920.png', 1080, 1920, NAVY, [{ file: 'stylo-lockup-ar-navy.svg', size: { width: 760 } }]);
// Transparent PNGs (2000 px) for designs: navy logo for light backgrounds, white/silver for dark ones.
for (const [file, out, size] of [
  ['stylo-logo-primary.svg', 'stylo-logo-transparent-navy.png', { width: 2000 }],
  ['stylo-logo-reversed-transparent.svg', 'stylo-logo-transparent-white.png', { width: 2000 }],
  ['stylo-lockup-ar.svg', 'stylo-logo-arabic-transparent-navy.png', { width: 2000 }],
  ['stylo-logo-horizontal.svg', 'stylo-logo-horizontal-transparent-navy.png', { width: 2400 }],
  ['stylo-logo-horizontal-reversed.svg', 'stylo-logo-horizontal-transparent-white.png', { width: 2400 }],
  ['stylo-mark-navy.svg', 'stylo-mark-transparent-navy.png', { width: 1600 }],
  ['stylo-mark-silver.svg', 'stylo-mark-transparent-silver.png', { width: 1600 }],
]) {
  await sharp(join(ROOT, 'logo', file), { density: 600 }).resize(size).png({ compressionLevel: 9 }).toFile(join(social, out));
  console.log('png brand/social/' + out);
}
mkdirSync(kitPublic, { recursive: true });
for (const f of readdirSync(social).filter((n) => n.endsWith('.png'))) install(join(social, f), join(kitPublic, f));
// The whole kit in one zip (same bytes on every run: fixed dates, no extra attributes).
// Skipped where the zip command is missing (e.g. Windows) — the PNGs above are enough.
try {
  const { execFileSync } = await import('node:child_process');
  const { rmSync, utimesSync } = await import('node:fs');
  const files = readdirSync(kitPublic).filter((n) => n.endsWith('.png')).sort();
  for (const f of files) utimesSync(join(kitPublic, f), new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
  rmSync(join(kitPublic, 'stylo-brand-kit.zip'), { force: true });
  execFileSync('zip', ['-X', '-q', '-D', 'stylo-brand-kit.zip', ...files], { cwd: kitPublic });
  console.log('zip mobile/public/brand-kit/stylo-brand-kit.zip');
} catch (err) {
  console.warn('brand kit zip skipped:', err.message);
}
