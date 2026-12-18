import fs from 'node:fs/promises';
import jsQR from 'jsqr';
import { expect, test } from '../e2e/fixtures';
import {
  apiToken,
  bearer,
  createLinkInUi,
  newAlias,
  ownClientIp,
  safeBrowsing,
  signIn,
  verifiedUser,
} from './helpers';

/** E2E-04, E2E-04b, E2E-06 (test plan §4.3) on the real web + real API. */

const DEST = 'http://dest.e2e.test/landing';

test.use({ extraHTTPHeaders: ownClientIp });

test('E2E-04 link life cycle: mixed-case alias, search, edit, off, on, delete', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'life');
  await signIn(page, user);
  const alias = newAlias('Life');
  const code = alias.toLowerCase();
  const word = `find${Date.now().toString(36)}`;
  const first = `${DEST}?tag=${word}`;
  const notice = page.getByTestId('links-notice');

  await test.step('create with a mixed-case alias; it is stored in lower case', async () => {
    const dialog = await createLinkInUi(page, { url: first, alias });
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('link-row')).toContainText(code);
  });

  await test.step('both spellings redirect', async () => {
    for (const c of [code, alias]) {
      const res = await request.get(`/${c}`, { maxRedirects: 0 });
      expect(res.status(), c).toBe(302);
      expect(res.headers().location, c).toBe(first);
    }
  });

  await test.step('search finds it, and only it', async () => {
    const other = newAlias('other');
    await expect(await createLinkInUi(page, { url: DEST, alias: other })).toBeHidden();
    await expect(page.getByTestId('link-row')).toHaveCount(2);
    const search = page.getByLabel('ค้นหาลิงก์');
    const row = page.getByTestId('link-row');
    // By alias as typed (mixed case) and by a word in the destination; every search changes the list.
    for (const text of [other, word, other, alias]) {
      await search.fill(text);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(text === other ? other.toLowerCase() : code);
    }
  });

  await test.step('edit the destination; the redirect follows at once', async () => {
    await page.getByRole('button', { name: `แก้ไข ${code}` }).click();
    const dialog = page.getByRole('dialog', { name: `แก้ไขลิงก์ ${code}` });
    await dialog.getByLabel('ลิงก์ปลายทาง').fill(`${DEST}?v=2`);
    await dialog.getByRole('button', { name: 'บันทึก' }).click();
    await expect(dialog).toBeHidden();
    const res = await request.get(`/${code}`, { maxRedirects: 0 });
    expect(res.headers().location).toBe(`${DEST}?v=2`);
  });

  await test.step('turn it off: visitors get 410; on again: redirect works', async () => {
    const token = await apiToken(request, user);
    const list = await request.get('/api/v1/links', { headers: bearer(token) });
    const { items } = (await list.json()) as { items: Array<{ id: string; code: string }> };
    await page.goto(`/app/links/${items.find((l) => l.code === code)!.id}`);
    await page.getByRole('button', { name: 'ปิดใช้งาน' }).click();
    await expect(page.getByText('ปิดใช้งานลิงก์แล้ว')).toBeVisible();

    const visitor = await page.context().newPage();
    const off = await visitor.goto(`/${code}`);
    expect(off!.status()).toBe(410);
    await expect(visitor.getByRole('heading', { name: 'ลิงก์นี้ถูกปิดใช้งาน' })).toBeVisible();

    await page.getByRole('button', { name: 'เปิดใช้งาน', exact: true }).click();
    await expect(page.getByText('เปิดใช้งานลิงก์แล้ว')).toBeVisible();
    await visitor.goto(`/${code}`);
    await expect(visitor).toHaveURL(`${DEST}?v=2`);
    await visitor.close();
  });

  await test.step('delete: visitors get 404', async () => {
    await page.goto('/app/links');
    await page.getByRole('button', { name: `ลบ ${code}` }).click();
    const confirm = page.getByRole('alertdialog', { name: `ลบลิงก์ ${code}?` });
    await confirm.getByRole('button', { name: 'ลบลิงก์' }).click();
    await expect(notice).toContainText(`ลบ ${code} แล้ว`);
    const gone = await page.context().newPage();
    const res = await gone.goto(`/${code}`);
    expect(res!.status()).toBe(404);
    await expect(gone.getByRole('heading', { name: 'ไม่พบลิงก์นี้' })).toBeVisible();
    await gone.close();
  });

  await test.step('the same alias cannot be used again', async () => {
    const dialog = await createLinkInUi(page, { url: DEST, alias });
    await expect(dialog.getByText('ชื่อลิงก์นี้ถูกใช้แล้ว กรุณาเลือกชื่ออื่น')).toBeVisible();
    await expect(page.getByTestId('link-row')).toHaveCount(1);
  });
});

test('E2E-04b flagged link warns first; once found unsafe it is blocked', async ({
  page,
  request,
}) => {
  const user = await verifiedUser(request, 'flagged');
  await signIn(page, user);
  const alias = newAlias('flag');

  try {
    await test.step('Safe Browsing is down, so the new link is flagged', async () => {
      await safeBrowsing(request, 'down');
      await expect(await createLinkInUi(page, { url: DEST, alias })).toBeHidden();
    });

    await test.step('a visitor sees the warning, then can go on', async () => {
      const res = await page.goto(`/${alias}`);
      expect(res!.status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'ลิงก์นี้อาจไม่ปลอดภัย' })).toBeVisible();
      await expect(page.locator('.host')).toHaveText('dest.e2e.test');
      await page.getByRole('link', { name: /ฉันเข้าใจความเสี่ยง/ }).click();
      await expect(page).toHaveURL(DEST);
      await expect(page.getByRole('heading', { name: 'dest-e2e-landing' })).toBeVisible();
    });

    await test.step('the re-check finds it unsafe: blocked, with no way on', async () => {
      await safeBrowsing(request, 'unsafe');
      const run = await request.post(`${process.env.E2E_MAIL_URL}/safety-recheck`);
      expect(run.status(), await run.text()).toBe(200);
      const res = await page.goto(`/${alias}`);
      expect(res!.status()).toBe(410);
      await expect(page.getByRole('heading', { name: 'ลิงก์ถูกระงับเพราะไม่ปลอดภัย' })).toBeVisible();
      await expect(page.getByRole('link', { name: /ไปต่อ/ })).toHaveCount(0);
    });
  } finally {
    await safeBrowsing(request, 'up');
  }
});

test('E2E-06 QR code downloads as PNG and SVG', async ({ page, request }) => {
  const user = await verifiedUser(request, 'qr');
  await signIn(page, user);
  const alias = newAlias('qr');
  const code = alias.toLowerCase();
  await expect(await createLinkInUi(page, { url: DEST, alias })).toBeHidden();
  await page.getByRole('button', { name: `QR Code ของ ${code}` }).click();
  const dialog = page.getByTestId('qr-dialog');
  await expect(dialog.getByRole('img', { name: `QR Code ของลิงก์ ${code}` })).toBeVisible();

  const save = async (type: 'PNG' | 'SVG') => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: `ดาวน์โหลด QR Code แบบ ${type}` }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`qr-${code}.${type.toLowerCase()}`);
    return fs.readFile(await download.path());
  };
  const png = await save('PNG');
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  const svg = (await save('SVG')).toString('utf8');
  expect(svg).toMatch(/<svg[\s>]/);
  expect(svg).not.toMatch(/<script|onload=/i);

  // A phone camera reads the short URL from the downloaded file.
  const pixels = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
    return { data: Array.from(data), width, height };
  }, png.toString('base64'));
  const decoded = jsQR(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
  expect(decoded?.data).toBe(new URL(`/${code}`, page.url()).href);
});
