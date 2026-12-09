import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../config.js';
import { createPool } from '../db.js';
import { main as drawDemoImages } from './demo-images.js';

// fileURLToPath, not URL.pathname: on Windows .pathname gives "/C:/…", which fs cannot open.
const SEED = fileURLToPath(new URL('../../../database/seeds/dev_seed.sql', import.meta.url));
// Extra Tripoli catalogue for trying the app (API tests load dev_seed.sql alone).
const DEMO = fileURLToPath(new URL('../../../database/seeds/demo_tripoli.sql', import.meta.url));
// The seed wipes users: give the owner's general manager account back (same SQL as the migration).
const OWNER = fileURLToPath(new URL('../../../database/migrations/0018_owner_general_manager.sql', import.meta.url));
// Real photos (Unsplash) for the demo products: the migration ran before the demo data existed.
const PHOTOS = fileURLToPath(new URL('../../../database/migrations/0020_demo_product_photos.sql', import.meta.url));
// Hair care category + category photos + demo hair product photos (needs the demo data too).
const HAIR = fileURLToPath(new URL('../../../database/migrations/0021_hair_care_and_category_photos.sql', import.meta.url));
// Real photos for the kids' demo pieces (the seed already carries their updated text and colours).
const KIDS = fileURLToPath(new URL('../../../database/migrations/0025_kids_demo_photos.sql', import.meta.url));

async function main() {
  const config = loadConfig();
  if (config.env === 'production') throw new Error('Refusing to seed a production database');
  const pool = createPool(config.database);
  try {
    await pool.query(await readFile(SEED, 'utf8'));
    await pool.query(await readFile(DEMO, 'utf8'));
    await pool.query(await readFile(OWNER, 'utf8'));
    await pool.query(await readFile(PHOTOS, 'utf8'));
    await pool.query(await readFile(HAIR, 'utf8'));
    await pool.query(await readFile(KIDS, 'utf8'));
    console.log('✓ seeded development data');
  } finally {
    await pool.end();
  }
  // Drawn product photos for products still without one (no people). --no-images skips them.
  if (!process.argv.includes('--no-images')) await drawDemoImages([]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
