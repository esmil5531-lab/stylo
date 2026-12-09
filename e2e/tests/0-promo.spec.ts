import { expect, test } from '../helpers';

/**
 * «الدعاية المؤقتة» — the promo splash on the first home page of a tab: logo, tagline, skippable,
 * gone after a few seconds, and only once per tab. (The other journeys start with it already seen.)
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('the promo splash opens on the home page, can be skipped and shows once per tab', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('stylo.e2e.promo')) {
      sessionStorage.setItem('stylo.e2e.promo', '1');
      sessionStorage.removeItem('stylo.promoSeen');
    }
  });
  const skip = page.getByRole('button', { name: 'تخطي' }).filter({ visible: true });

  await test.step('1. home page → the splash with the tagline and «تخطي»', async () => {
    await page.goto('/');
    await expect(skip).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('كل ستايل في مكان واحد').filter({ visible: true }).first()).toBeVisible();
  });

  await test.step('2. «تخطي» → the home page', async () => {
    await skip.click();
    await expect(skip).toBeHidden({ timeout: 5_000 });
    await expect(page.getByText('لأجلك').filter({ visible: true }).first()).toBeVisible();
  });

  await test.step('3. reload in the same tab → no splash again', async () => {
    await page.reload();
    await expect(page.getByText('لأجلك').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1_000);
    await expect(skip).toBeHidden();
  });
});
