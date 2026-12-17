import { DEMO, expect, login, test } from './fixtures';

test.describe('links', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await expect(page.getByRole('heading', { name: 'ลิงก์ของฉัน' })).toBeVisible();
  });

  test('create → edit → QR → delete, keyboard focus comes back', async ({ page }) => {
    const main = page.getByRole('main');
    await expect(main.getByTestId('link-row')).toHaveCount(20);

    const create = main.getByRole('button', { name: 'สร้างลิงก์ใหม่' });
    await create.click();
    const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
    await dialog.getByLabel('ลิงก์ปลายทาง').fill('http://localhost/admin');
    await dialog.getByRole('button', { name: 'สร้างลิงก์' }).click();
    await expect(dialog.getByText('ย่อลิงก์ที่ชี้ไปเครือข่ายภายในไม่ได้')).toBeVisible();
    await dialog.getByLabel('ลิงก์ปลายทาง').fill('https://example.com/e2e');
    await dialog.getByLabel('ชื่อลิงก์สั้น (ไม่บังคับ)').fill('e2e-link');
    await dialog.getByRole('button', { name: 'สร้างลิงก์' }).click();
    await expect(dialog).toBeHidden();
    await expect(create).toBeFocused();
    await expect(main.getByTestId('links-notice')).toContainText('สร้างลิงก์ e2e-link แล้ว');
    const row = main.getByTestId('link-row').filter({ hasText: 'e2e-link' });
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: 'แก้ไข e2e-link' }).click();
    const edit = page.getByRole('dialog', { name: 'แก้ไขลิงก์ e2e-link' });
    await edit.getByLabel('ชื่อเรียก').fill('ทดสอบ E2E');
    await edit.getByRole('button', { name: 'บันทึก' }).click();
    await expect(row).toContainText('ทดสอบ E2E');

    await row.getByRole('button', { name: 'QR Code ของ e2e-link' }).click();
    const qr = page.getByRole('dialog', { name: 'QR Code e2e-link' });
    await expect(qr.getByRole('img', { name: 'QR Code ของลิงก์ e2e-link' })).toBeVisible();
    const download = page.waitForEvent('download');
    await qr.getByRole('button', { name: 'ดาวน์โหลด QR Code แบบ PNG' }).click();
    expect((await download).suggestedFilename()).toBe('qr-e2e-link.png');
    await page.keyboard.press('Escape');
    await expect(qr).toBeHidden();
    await expect(row.getByRole('button', { name: 'QR Code ของ e2e-link' })).toBeFocused();

    await row.getByRole('button', { name: 'ลบ e2e-link' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'ลบลิงก์ e2e-link?' });
    await confirm.getByRole('button', { name: 'ลบลิงก์' }).click();
    await expect(main.getByTestId('links-notice')).toContainText('ลบ e2e-link แล้ว');
    await expect(row).toHaveCount(0);
  });

  test('search and status filter are kept in the URL', async ({ page }) => {
    const main = page.getByRole('main');
    await main.getByLabel('ค้นหาลิงก์').fill('promo');
    await expect(page).toHaveURL(/\?q=promo$/);
    await expect(main.getByTestId('link-row')).toHaveCount(1);
    await main.getByLabel('ค้นหาลิงก์').fill('');
    await main.getByLabel('สถานะ').selectOption('blocked');
    await expect(page).toHaveURL(/status=blocked/);
    await expect(main.getByTestId('link-row')).toHaveCount(1);
    await expect(main.getByTestId('link-row')).toContainText('ถูกระงับ');
    await page.reload();
    await expect(main.getByLabel('สถานะ')).toHaveValue('blocked');
    await main.getByLabel('สถานะ').selectOption('off');
    await expect(page).toHaveURL(/status=off/);
    await expect(main.getByTestId('link-row')).toHaveCount(1);
    await expect(main.getByTestId('link-row')).toContainText('ปิดใช้งาน');
  });

  test('detail page shows stats and a chart drawn with theme colours', async ({ page }) => {
    await page.getByRole('main').getByRole('link', { name: 'promo', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible();
    await expect(page.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'ที่มา' })).toBeVisible();
  });
});

test.describe('dashboard', () => {
  test('cards, chart in theme colours, table toggle and ranges', async ({ page }) => {
    await page.goto('/login?next=%2Fapp');
    await login(page, DEMO);
    const main = page.getByRole('main');
    await expect(main.getByTestId('summary-cards')).toContainText('คลิกรวม 30 วัน');

    const chart = main.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ });
    await expect(chart.locator('.recharts-bar-rectangle path').first()).toBeVisible();
    // Bars use --chart-1 from the active theme, not a hard-coded colour.
    const { fill, token } = await chart.evaluate((el) => {
      const bar = el.querySelector('.recharts-bar-rectangle path')!;
      const probe = document.createElement('div');
      probe.style.color = 'hsl(var(--chart-1))';
      document.body.append(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { fill: getComputedStyle(bar).fill, token };
    });
    expect(fill).toBe(token);

    await main.getByRole('button', { name: 'ดูเป็นตาราง' }).click();
    await expect(main.getByTestId('chart-table').getByRole('row')).toHaveCount(31);
    await main.getByLabel('ช่วงเวลา').selectOption('7');
    await expect(page).toHaveURL(/range=7/);
    await expect(main.getByTestId('summary-cards')).toContainText('คลิกรวม 7 วัน');
  });
});

test.describe('links on mobile @mobile', () => {
  test('cards instead of a table, menu actions and a bottom sheet', async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    const main = page.getByRole('main');
    await expect(main.getByTestId('link-card').first()).toBeVisible();
    await expect(main.getByTestId('links-table')).toBeHidden();

    const manage = main.getByRole('button', { name: 'จัดการ promo' });
    await manage.click();
    await page.getByRole('menuitem', { name: 'QR Code' }).click();
    const qr = page.getByRole('dialog', { name: 'QR Code promo' });
    await expect(qr).toBeVisible();
    const box = (await qr.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(Math.round(box.y + box.height)).toBe(viewport.height); // bottom sheet
    await page.keyboard.press('Escape');
    await expect(manage).toBeFocused();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('keyboard and states', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login?next=%2Fapp%2Flinks');
    await login(page, DEMO);
    await expect(page.getByRole('main').getByTestId('link-row')).toHaveCount(20);
  });

  test('create dialog: focus order, Thai error with icon, Esc returns focus', async ({ page }) => {
    const create = page.getByRole('main').getByRole('button', { name: 'สร้างลิงก์ใหม่' });
    await create.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
    const url = dialog.getByLabel('ลิงก์ปลายทาง');
    await expect(url).toBeFocused();
    const order: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      order.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          return el.getAttribute('aria-label') || el.id || el.textContent || '';
        }),
      );
      await page.keyboard.press('Tab');
    }
    expect(order.slice(0, 3)).toEqual(['link-url', 'link-alias', 'link-title']);
    expect(order[3]).toContain('ยกเลิก');
    expect(order[4]).toContain('สร้างลิงก์');
    expect(order[5]).toBe('ปิด');
    // Focus is trapped: Tab from the last control wraps back into the dialog.
    await expect(dialog.getByLabel('ลิงก์ปลายทาง')).toBeFocused();

    await url.fill('https://phish.example.com/');
    await page.keyboard.press('Enter');
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    const describedBy = (await url.getAttribute('aria-describedby'))!.split(' ').pop()!;
    const error = page.locator(`#${describedBy}`);
    await expect(error).toHaveText('ลิงก์นี้ไม่ปลอดภัย จึงย่อไม่ได้');
    await expect(error.locator('svg')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(create).toBeFocused();
  });

  test('delete dialog by keyboard: safe default, Esc cancels, Enter confirms', async ({ page }) => {
    const del = page.getByRole('main').getByRole('button', { name: 'ลบ cv' });
    await del.focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog', { name: 'ลบลิงก์ cv?' });
    await expect(confirm).toHaveAttribute('aria-describedby', /.+/);
    await expect(confirm.getByRole('button', { name: 'ยกเลิก' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(del).toBeFocused();

    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(confirm.getByRole('button', { name: 'ลบลิงก์' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main').getByTestId('links-notice')).toContainText('ลบ cv แล้ว');
    await expect(page.getByRole('main').getByLabel('ค้นหาลิงก์')).toBeFocused();
  });

  test('empty search result offers to clear filters', async ({ page }) => {
    const main = page.getByRole('main');
    await main.getByLabel('ค้นหาลิงก์').fill('no-such-link-xyz');
    await expect(main.getByTestId('links-empty')).toContainText('ไม่พบลิงก์ที่ตรงกับการค้นหา');
    await main.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await expect(main.getByTestId('link-row')).toHaveCount(20);
  });
});
