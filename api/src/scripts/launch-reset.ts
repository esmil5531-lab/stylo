/**
 * `npm run launch:reset` — «تصفير الإطلاق», for launch day only (see lib/launch-reset.ts).
 *
 *   npm run launch:reset                                   → shows what would be erased (changes nothing)
 *   npm run launch:reset -- --execute --confirm RESET-STYLO-FOR-LAUNCH [--demo-catalog] [--demo-people]
 *
 * Take a backup first (`npm run backup`) and settle the drivers' custody in the back office.
 */
import { loadConfig } from '../config.js';
import { createPool } from '../db.js';
import { LAUNCH_RESET_PHRASE, planLaunchReset, runLaunchReset, type LaunchResetPlan } from '../lib/launch-reset.js';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? '') : '';
};
const opts = { demoCatalog: flag('--demo-catalog'), demoPeople: flag('--demo-people') };

function show(p: LaunchResetPlan) {
  console.log(`  orders ${p.orders} · returns ${p.returns} · payouts ${p.payouts} · custody settlements ${p.settlements}`);
  console.log(`  reviews ${p.reviews} · carts ${p.carts} · shared carts ${p.sharedCarts}`);
  console.log(`  customers ${p.customers} · guests ${p.guests} · sessions ${p.sessions} · message log ${p.messages}`);
  console.log(`  visitor events ${p.visitorEvents} · visitor days ${p.visitorDays}`);
  console.log(
    `  demo stores ${p.demoStores} (${p.demoProducts} products) · demo banners ${p.demoBanners} · demo accounts ${p.demoPeople}` +
      `  ${opts.demoCatalog || opts.demoPeople ? '' : '(only with --demo-catalog / --demo-people)'}`,
  );
  if (p.openCustody > 0) console.log(`  ⚠ ${p.openCustody / 1000} LYD still in drivers' custody — settle it first`);
}

const config = loadConfig();
const pool = createPool(config.database);
try {
  if (!flag('--execute')) {
    console.log('Launch reset — DRY RUN, nothing is changed. It would erase:');
    show(await planLaunchReset(pool));
    console.log(`\nTo run it on launch day: npm run launch:reset -- --execute --confirm ${LAUNCH_RESET_PHRASE}`);
  } else {
    const before = await runLaunchReset(pool, { ...opts, confirm: value('--confirm') });
    console.log('✓ launch reset done. Erased:');
    show(before);
  }
} catch (err) {
  console.error(`✗ ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
