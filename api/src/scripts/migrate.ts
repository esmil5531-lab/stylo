import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { loadDatabaseConfig } from '../config.js';
import { createPool } from '../db.js';
import { MIGRATIONS_DIR, migrationVersions } from '../lib/migrations.js';

/**
 * Applies database/migrations/NNNN_*.sql in order, once each, tracked in schema_migrations.
 * Each file manages its own BEGIN/COMMIT.
 */
async function main() {
  const pool = createPool(loadDatabaseConfig());
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    // Hidden from Supabase's data API like every table (migration 0017); the owner is not affected.
    await pool.query('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');

    // Baseline: databases set up by hand from CLAUDE.md before this runner existed.
    const { rows: base } = await pool.query(
      `SELECT to_regtype('order_status') IS NOT NULL AS has0001,
              to_regtype('delivery_mode') IS NOT NULL AS has0002`,
    );
    if (base[0].has0001) await record(pool, '0001_init');
    if (base[0].has0002) await record(pool, '0002_libya_looks_delivery_sharing');

    const applied = new Set((await pool.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
    for (const version of await migrationVersions()) {
      if (applied.has(version)) continue;
      const file = `${version}.sql`;
      console.log(`→ applying ${file}`);
      await pool.query(await readFile(join(MIGRATIONS_DIR, file), 'utf8'));
      await record(pool, version);
    }
    console.log('✓ database is up to date');
  } finally {
    await pool.end();
  }
}

async function record(pool: ReturnType<typeof createPool>, version: string) {
  await pool.query('INSERT INTO schema_migrations(version) VALUES ($1) ON CONFLICT DO NOTHING', [version]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
