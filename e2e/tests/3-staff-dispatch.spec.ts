import { adminLogin, DRIVER_NAME, expect, expectOrder, PHONES, test, untilSaved } from '../helpers';
import { readState, STAFF_SESSION, tokens } from '../state';

/**
 * Journey 3 (Stylo staff, part 1) — the operations manager sees «طلبات مؤكدة بلا سائق», finds the
 * order under «بانتظار مندوب» in «إدارة العمليات», and assigns the order the store is preparing to a driver of the same city,
 * then gets «أرسل له واتساب؟» with the ready message; the order shows «لم يفتح الطلب بعد».
 */
test('Stylo staff see the order without a driver and assign an available one', async ({ page }) => {
  const { orderId, orderNumber } = readState();
  test.skip(!orderId, 'needs the order prepared by the store journey');

  await expectOrder(tokens().admin, orderId!, { status: 'processing', driver: false }, 'the store journey (2)');
  await adminLogin(page, PHONES.operations);
  await expect(page.getByText('STYLO ADMIN')).toBeVisible();
  await page.context().storageState({ path: STAFF_SESSION }); // reused by the custody journey

  // Dispatch alert, then the order.
  await expect(page.locator('.order-alert.tone-info')).toContainText('طلبات مؤكدة بلا سائق', { timeout: 30_000 });
  // «إدارة العمليات»: the order is under «بانتظار مندوب» (map + live orders).
  await page.goto('/admin/operations');
  await expect(page.getByRole('heading', { name: 'إدارة العمليات' })).toBeVisible();
  await expect(page.locator('.ops-map .leaflet-container, .ops-map.leaflet-container').first()).toBeVisible();
  await page.getByRole('tab', { name: /بانتظار مندوب/ }).click();
  const ordersTable = page.locator('table').first(); // then the drivers table
  await expect(ordersTable.locator('tbody tr', { hasText: `#${orderNumber}` })).toBeVisible();

  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByText(`طلب #${orderNumber}`)).toBeVisible();
  await expect(page.getByText('قيد التجهيز', { exact: true }).first()).toBeVisible();

  await expect(page.getByText('إسناد لسائق متاح')).toBeVisible();
  const select = page.locator('select', { has: page.locator('option', { hasText: DRIVER_NAME }) });
  const option = select.locator('option', { hasText: DRIVER_NAME });
  await select.selectOption({ value: (await option.getAttribute('value'))! });
  await untilSaved(page, 'POST', /\/v1\/admin\/orders\/[^/]+\/driver$/, () =>
    page.getByRole('button', { name: 'إسناد الطلب' }).click(),
  );
  await expect(page.getByText(DRIVER_NAME).first()).toBeVisible();
  await expect(page.getByText('تغيير السائق')).toBeVisible();
  // «تم الإسناد — أرسل له واتساب؟»: a ready message for the driver, never the delivery code.
  const prompt = page.locator('.driver-prompt');
  await expect(prompt).toContainText('أرسل له واتساب؟');
  const wa = prompt.getByRole('link', { name: 'واتساب للمندوب' });
  const href = (await wa.getAttribute('href'))!;
  expect(href).toMatch(/^https:\/\/wa\.me\/2189\d{8}\?text=/);
  const text = decodeURIComponent(href.split('?text=')[1]!);
  expect(text).toContain(`#${orderNumber}`);
  expect(text).toContain(`/driver?order=${orderId}`);
  expect(text).not.toContain('رمز');
  await prompt.getByRole('button', { name: 'لاحقاً' }).click();
  await expect(prompt).toHaveCount(0);
  // Until the driver opens it in driver mode (journey 4).
  await expect(page.getByText('لم يفتح الطلب بعد')).toBeVisible();
  await expect(page.getByRole('link', { name: 'واتساب للمندوب' })).toBeVisible();
  await expectOrder(tokens().admin, orderId!, { status: 'processing', driver: true }, 'the assignment');
});
