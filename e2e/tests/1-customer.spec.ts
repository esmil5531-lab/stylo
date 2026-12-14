import { codeOnScreen, expect, localPhone, newCustomerPhone, simpleLauraProduct, test, untilSaved } from '../helpers';

/**
 * Journey 1 — a NEW customer on her phone: browses as a guest, adds a piece to the cart, signs in
 * with WhatsApp code only at «إتمام الطلب», gives her name, adds a Tripoli address and orders.
 * Each part is a named step: a failure report (e2e/e2e-errors.txt) says which one stopped.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('a new customer browses as a guest, signs in at checkout, adds her address and orders', async ({ page }) => {
  // Expo Router keeps earlier screens mounted (hidden): only look at what is on screen.
  const see = (text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();
  const tap = (name: string | RegExp) => page.getByRole('button', { name }).filter({ visible: true }).first();
  const product = await simpleLauraProduct();
  const phone = newCustomerPhone();

  await test.step('1. home page (first load of the site)', async () => {
    await page.goto('/');
    // The first load downloads and starts the whole app: slower than any later screen.
    await expect(see('لأجلك')).toBeVisible({ timeout: 60_000 });
  });

  await test.step(`2. product page «${product.name}» and add to cart as a guest`, async () => {
    await page.goto(`/product/${product.id}`);
    await expect(see(product.name)).toBeVisible({ timeout: 30_000 });
    await expect(see('توصيل مباشر')).toBeVisible(); // Tripoli by default: delivered there
    // Wait for the server to save it: opening /cart right away would cancel the request.
    // (The first add also creates the guest session: POST /v1/auth/guest.)
    await untilSaved(page, 'POST', /\/v1\/cart\/items$/, () => tap('أضف إلى السلة').click());
  });

  await test.step('3. cart as a guest → «إتمام الطلب» asks to sign in', async () => {
    await page.goto('/cart');
    await expect(see('طلبك من «أزياء لورا»')).toBeVisible({ timeout: 30_000 });
    await tap(/^إتمام الطلب ·/).click();
    await expect(page).toHaveURL(/\/login/);
  });

  await test.step('4. sign in with the code, then her name (new number)', async () => {
    await page.getByLabel('رقم الهاتف').filter({ visible: true }).fill(localPhone(phone));
    await untilSaved(page, 'POST', /\/v1\/auth\/otp\/request$/, () => tap('إرسال رمز الدخول').click());
    await page.getByLabel('رمز الدخول').filter({ visible: true }).fill(await codeOnScreen(page));
    await page.getByRole('button', { name: 'دخول', exact: true }).filter({ visible: true }).click();
    await page.getByLabel('الاسم الكامل').filter({ visible: true }).fill('نجلاء اختبار');
    await untilSaved(page, 'POST', /\/v1\/auth\/otp\/verify$/, () => tap('إنشاء الحساب والدخول').click());
  });

  await test.step('5. back in the cart (piece kept) → add a Tripoli address', async () => {
    await expect(page).toHaveURL(/\/cart/);
    await expect(see('طلبك من «أزياء لورا»')).toBeVisible();
    await see('أضف عنوان التوصيل').click();
    await expect(page).toHaveURL(/\/addresses\/new/);
    // «عنوان جديد» on the map: the map is drawn, then the pin comes from a pasted Google Maps link.
    await expect(page.locator('.leaflet-container').filter({ visible: true })).toBeVisible();
    await page.getByLabel('أو الصق رابط موقعك من خرائط قوقل').filter({ visible: true }).fill(
      'https://www.google.com/maps?q=32.8945,13.1802',
    );
    await untilSaved(page, 'POST', /\/v1\/me\/addresses\/locate$/, () => tap('استخدم الرابط').click());
    await expect(see('تم تحديد الموقع · ميدان الشهداء')).toBeVisible();
    await page.getByLabel('وصف قصير أو أقرب معلم (اختياري)').filter({ visible: true }).fill('قرب جامع ميزران');
    const recipient = page.getByLabel('اسم المستلم').filter({ visible: true });
    if (!(await recipient.inputValue())) await recipient.fill('نجلاء اختبار');
    const recipientPhone = page.getByLabel('هاتف المستلم').filter({ visible: true });
    if (!(await recipientPhone.inputValue())) await recipientPhone.fill(localPhone(phone));
    await untilSaved(page, 'POST', /\/v1\/me\/addresses$/, () => tap('حفظ العنوان').click());
  });

  let orderNumber = 0;
  await test.step('6. one «توصيل مباشر» (no fast / regular choice) → place the order', async () => {
    await expect(page).toHaveURL(/\/cart/);
    await expect(see('توصيل مباشر')).toBeVisible();
    await expect(page.getByText(/أسرع توصيل|توصيل عادي|يصلك/).filter({ visible: true })).toHaveCount(0);
    await untilSaved(page, 'POST', /\/v1\/checkout$/, () => tap(/^إتمام الطلب ·/).click());
    await expect(see('تم استلام طلبك 🎉')).toBeVisible();
    const placed = await see(/#\d{6}⁩? من «أزياء لورا»/).textContent();
    orderNumber = Number(/#(\d{6})/.exec(placed ?? '')?.[1]);
    expect(orderNumber).toBeGreaterThan(100000);
  });

  await test.step('7. «طلباتي» lists it as «قيد الانتظار»', async () => {
    await page.goto('/orders');
    await expect(see(new RegExp(`#${orderNumber}`))).toBeVisible({ timeout: 30_000 });
    await expect(see('قيد الانتظار')).toBeVisible();
    // Its page says where it is in one sentence; no driver before pick-up and no delivery code at all.
    await see(new RegExp(`#${orderNumber}`)).click();
    await expect(see('بانتظار تأكيد المتجر')).toBeVisible();
    await expect(see('رمز التسليم')).toHaveCount(0);
    await expect(see('اتصال بالمندوب')).toHaveCount(0);
  });
});
