import type { Locator, Page } from '@playwright/test';
import { DEMO, expect, login, test } from './fixtures';

/**
 * Colours axe does not measure (test plan UI-A11Y-02/03, UI-CH-01/02/04/05): hover, keyboard focus,
 * field borders, error states, the chart and its tooltip. Runs in Light and Dark (projects).
 * Disabled controls have no contrast requirement in WCAG, so they are left out.
 */

const CONTROLS =
  'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), [role="menuitem"], [role="menuitemradio"]';

/** Adds `window.__contrast`: colours as painted, with alpha, opacity and parents taken into account. */
async function installMeter(page: Page) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important}' });
  await page.evaluate(() => {
    type Rgb = [number, number, number];
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    /** Paints a CSS colour over a solid one. */
    const over = (color: string, below: Rgb, alpha = 1): Rgb => {
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgb(${below.join(',')})`;
      ctx.fillRect(0, 0, 1, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!];
    };
    const background = (el: Element | null): Rgb => {
      if (!el) return [255, 255, 255];
      const cs = getComputedStyle(el);
      return over(cs.backgroundColor, background(el.parentElement), Number(cs.opacity));
    };
    const opacity = (el: Element | null): number =>
      el ? Number(getComputedStyle(el).opacity) * opacity(el.parentElement) : 1;
    const luminance = (rgb: Rgb) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: Rgb, b: Rgb) => {
      const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
      return (light! + 0.05) / (dark! + 0.05);
    };
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility === 'visible';
    };
    const api = {
      /** `color` (a CSS colour) against what is painted behind `el`. */
      against: (color: string, el: Element | null) => {
        const bg = background(el);
        return ratio(over(color, bg), bg);
      },
      /** Text and icons inside `root` below 4.5:1 (3:1 for large text and icons). */
      lowText: (root: Element) => {
        const low: string[] = [];
        for (const el of [root, ...root.querySelectorAll('*')]) {
          if (!visible(el)) continue;
          const text = [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent!.trim())
            .join('');
          const icon = el instanceof SVGSVGElement;
          const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
          if (!text && !icon && !field) continue;
          const cs = getComputedStyle(el);
          const size = parseFloat(cs.fontSize);
          const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
          const bg = background(el);
          const r = ratio(over(cs.color, bg, opacity(el)), bg);
          const need = icon || large ? 3 : 4.5;
          if (r < need) low.push(`"${(text || el.tagName).slice(0, 40)}" ${r.toFixed(2)}`);
        }
        return low;
      },
    };
    Object.assign(window, { __contrast: api });
  });
}

type Meter = {
  against(color: string, el: Element | null): number;
  lowText(root: Element): string[];
};
declare global {
  interface Window {
    __contrast: Meter;
  }
}

async function describeControl(el: Locator) {
  return el.evaluate(
    (n) =>
      `${n.tagName.toLowerCase()} "${(n.getAttribute('aria-label') || n.textContent || n.getAttribute('name') || n.id).trim().slice(0, 40)}"`,
  );
}

/** Every visible control in `scope`: text on hover, focus ring, and the edge of form fields. */
async function checkControls(page: Page, scope: Locator, where: string) {
  const problems: string[] = [];
  const seen = new Set<string>();
  const controls = await scope.locator(CONTROLS).filter({ visible: true }).all();
  expect(controls.length, `${where}: no controls`).toBeGreaterThan(0);
  for (const el of controls) {
    // The same kind of control in every table row looks the same: check it once.
    const kind = await el.evaluate((n) => `${n.tagName}|${n.className}|${!!n.closest('tr, li')}`);
    if (seen.has(kind)) continue;
    seen.add(kind);
    const name = await describeControl(el);

    // A key press first, so the browser treats the focus as a keyboard one (:focus-visible).
    await page.keyboard.press('Shift');
    await el.focus();
    const focus = await el.evaluate((n) => {
      // A visually hidden radio shows its ring on the label around it.
      const own = getComputedStyle(n);
      const shown = [n, n.closest('label'), n.nextElementSibling].find((e) => {
        if (!e) return false;
        const cs = getComputedStyle(e);
        const box = e.getBoundingClientRect();
        return box.width > 4 && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
      });
      if (!shown) return { ring: 0, outline: `${own.outlineStyle} ${own.outlineWidth}` };
      const cs = getComputedStyle(shown);
      const outside = parseFloat(cs.outlineOffset) >= 0 ? shown.parentElement : shown;
      return { ring: window.__contrast.against(cs.outlineColor, outside), outline: cs.outline };
    });
    if (focus.ring < 3) {
      problems.push(`${where} focus ${name}: ring ${focus.ring.toFixed(2)} (${focus.outline})`);
    }

    // Focus first: the skip link only shows then. force: a label may cover a radio.
    await el.hover({ force: true });
    const low = await el.evaluate((n) => window.__contrast.lowText(n.closest('tr') ?? n));
    for (const l of low) problems.push(`${where} hover ${name}: ${l}`);

    const edge = await el.evaluate((n) => {
      if (!n.matches('input:not([type=checkbox]), select')) return null;
      const cs = getComputedStyle(n);
      return window.__contrast.against(cs.borderTopColor, n.parentElement);
    });
    if (edge !== null && edge < 3) problems.push(`${where} border ${name}: ${edge.toFixed(2)}`);
  }
  expect.soft(problems, where).toEqual([]);
}

async function openApp(page: Page, path: string) {
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await login(page, DEMO);
}

/** The page behind a mailed link: a form that asks for the sign-up password. */
const VERIFY_EMAIL = '/auth/verify-email?token=valid-token';

test.describe('contrast of states (UI-A11Y-02/03)', () => {
  test.setTimeout(180_000);

  test('public pages: hover, focus and field borders', async ({ page }) => {
    for (const path of [
      '/',
      '/login',
      '/register',
      '/auth/forgot-password',
      VERIFY_EMAIL,
      '/privacy',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await installMeter(page);
      await checkControls(page, page.locator('body'), path);
    }
  });

  for (const { path, submit, fields } of [
    { path: '/login', submit: 'เข้าสู่ระบบ', fields: 2 },
    { path: VERIFY_EMAIL, submit: 'ยืนยันอีเมล', fields: 1 },
  ]) {
    test(`${path} with errors: messages and red borders`, async ({ page }) => {
      await page.goto(path);
      await page.getByRole('button', { name: submit, exact: true }).click();
      const invalid = page.locator('[aria-invalid="true"]');
      await expect(invalid).toHaveCount(fields);
      await installMeter(page);
      const low = await page
        .locator('form')
        .evaluate((n) => window.__contrast.lowText(n as HTMLElement));
      expect.soft(low).toEqual([]);
      for (const field of await invalid.all()) {
        const { edge, red } = await field.evaluate((n) => {
          const probe = document.createElement('i');
          probe.style.color = 'hsl(var(--destructive))';
          document.body.append(probe);
          const destructive = getComputedStyle(probe).color;
          probe.remove();
          const border = getComputedStyle(n).borderTopColor;
          return {
            edge: window.__contrast.against(border, n.parentElement),
            red: border === destructive,
          };
        });
        expect.soft(red, 'the border shows the error').toBe(true);
        expect.soft(edge).toBeGreaterThanOrEqual(3);
      }
      await checkControls(page, page.locator('form'), `${path} with errors`);
    });
  }

  test('signed-in pages, menu and dialogs', async ({ page }) => {
    await openApp(page, '/app');
    const main = page.getByRole('main');
    await expect(main.getByTestId('summary-cards')).toBeVisible();
    await installMeter(page);
    await checkControls(page, page.locator('body'), '/app');

    await page.getByRole('button', { name: 'บัญชีของฉัน' }).click();
    await checkControls(page, page.getByRole('menu'), 'account menu');
    await page.keyboard.press('Escape');

    // Client-side navigation from here: the meter and the session stay.
    await page.getByRole('link', { name: 'ลิงก์', exact: true }).first().click();
    await expect(page.getByTestId('link-row')).toHaveCount(20);
    await checkControls(page, main, '/app/links');
    await main.getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
    await checkControls(page, page.getByRole('dialog'), 'create dialog');
    await page.keyboard.press('Escape');
    await main.getByRole('link', { name: 'promo', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'promo' })).toBeVisible();
    await expect(page.getByTestId('daily-chart')).toBeVisible();
    await checkControls(page, main, 'link detail');

    await openApp(page, '/app/settings');
    // The login page has a level 1 heading too: wait for something only this page has.
    await expect(main.getByRole('group', { name: 'ธีม' })).toBeVisible();
    await installMeter(page);
    await checkControls(page, main, '/app/settings');
  });
});

/** Axis labels that touch each other or stick out of the drawing. */
async function axisProblems(chart: Locator) {
  return chart.evaluate((root) => {
    const svg = root.querySelector('svg.recharts-surface')!.getBoundingClientRect();
    const problems: string[] = [];
    for (const axis of ['xAxis', 'yAxis']) {
      const labels = [...root.querySelectorAll(`.recharts-${axis}-tick-labels text`)];
      if (labels.length < 2) problems.push(`${axis}: ${labels.length} labels`);
      const boxes = labels.map((l) => ({ t: l.textContent, r: l.getBoundingClientRect() }));
      boxes.forEach(({ t, r }, i) => {
        if (r.left < svg.left - 1 || r.right > svg.right + 1 || r.bottom > svg.bottom + 1) {
          problems.push(`${axis}: "${t}" is cut off`);
        }
        for (const o of boxes.slice(i + 1)) {
          if (
            r.left < o.r.right &&
            o.r.left < r.right &&
            r.top < o.r.bottom &&
            o.r.top < r.bottom
          ) {
            problems.push(`${axis}: "${t}" overlaps "${o.t}"`);
          }
        }
      });
    }
    return problems;
  });
}

test.describe('chart (UI-CH-01/02/04/05)', () => {
  const chartOf = (page: Page) => page.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ });

  test('bars, axis labels, tooltip and breakdown bars have enough contrast', async ({ page }) => {
    await openApp(page, '/app');
    const chart = chartOf(page);
    const bars = chart.locator('.recharts-bar-rectangle path');
    await expect(bars.first()).toBeVisible();
    await installMeter(page);

    const colours = await chart.evaluate((root) => {
      const m = window.__contrast;
      const fill = (s: string) => getComputedStyle(root.querySelector(s)!).fill;
      return {
        bar: m.against(fill('.recharts-bar-rectangle path'), root),
        xLabel: m.against(fill('.recharts-xAxis-tick-labels text'), root),
        yLabel: m.against(fill('.recharts-yAxis-tick-labels text'), root),
      };
    });
    expect.soft(colours.bar).toBeGreaterThanOrEqual(3);
    expect.soft(colours.xLabel).toBeGreaterThanOrEqual(4.5);
    expect.soft(colours.yLabel).toBeGreaterThanOrEqual(4.5);

    await bars.nth(15).hover();
    const tooltip = chart.locator('.recharts-tooltip-wrapper > div');
    await expect(tooltip).toContainText('คลิก');
    const tip = await tooltip.evaluate((el) => {
      const m = window.__contrast;
      const root = el.closest('[role="img"]')!;
      const bar = getComputedStyle(root.querySelector('.recharts-bar-rectangle path')!).fill;
      const cursor = document.createElement('div');
      cursor.style.background = getComputedStyle(
        root.querySelector('.recharts-tooltip-cursor')!,
      ).fill;
      root.append(cursor);
      const onCursor = m.against(bar, cursor);
      cursor.remove();
      return {
        low: m.lowText(el),
        onCursor,
        // 1 = white. The tooltip must follow the theme, not stay white in Dark.
        whiteness: 1.05 / (m.against('white', el) * 1.05),
      };
    });
    expect.soft(tip.low, 'tooltip text').toEqual([]);
    expect.soft(tip.onCursor, 'bar on the hover band').toBeGreaterThanOrEqual(3);
    const dark = test.info().project.name === 'dark';
    if (dark) expect.soft(tip.whiteness, 'dark tooltip').toBeLessThan(0.2);
    else expect.soft(tip.whiteness, 'light tooltip').toBeGreaterThan(0.8);

    const tracks = await page
      .getByRole('main')
      .locator('.bg-chart-1')
      .evaluateAll((els) =>
        els.map((el) =>
          window.__contrast.against(getComputedStyle(el).backgroundColor, el.parentElement),
        ),
      );
    expect(tracks.length).toBeGreaterThan(0);
    expect.soft(Math.min(...tracks), 'breakdown bar on its track').toBeGreaterThanOrEqual(3);
  });

  test('axis labels never overlap or get cut off, 375 px included', async ({ page }) => {
    await openApp(page, '/app');
    await expect(chartOf(page)).toBeVisible();
    for (const width of [1280, 768, 375]) {
      await page.setViewportSize({ width, height: 812 });
      for (const range of ['7', '30', '90']) {
        await page.getByRole('main').getByLabel('ช่วงเวลา').selectOption(range);
        await expect(page.getByTestId('summary-cards')).toContainText(`${range} วัน`);
        await expect(chartOf(page).locator('.recharts-bar-rectangle path').first()).toBeVisible();
        await expect
          .poll(() => axisProblems(chartOf(page)), { message: `${width}px, ${range} days` })
          .toEqual([]);
      }
    }
  });

  test('a day with 1,234,567 clicks: the whole number is on the axis and in the tooltip', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const real = window.fetch;
      window.fetch = async (...args) => {
        const res = await real(...args);
        if (!res.url.includes('/stats/overview')) return res;
        const body = (await res.json()) as { series: { clicks: number }[] };
        body.series.at(-1)!.clicks = 1_234_567;
        return new Response(JSON.stringify(body), { status: res.status, headers: res.headers });
      };
    });
    await openApp(page, '/app');
    const chart = chartOf(page);
    await expect(chart).toHaveAttribute('aria-label', /1,234,567/);
    await expect(chart.locator('.recharts-yAxis-tick-labels text').last()).toBeVisible();
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 812 });
      await expect.poll(() => axisProblems(chart), { message: `${width}px` }).toEqual([]);
    }
    await chart.locator('.recharts-bar-rectangle path').last().hover();
    await expect(chart.locator('.recharts-tooltip-wrapper')).toContainText('1,234,567');
  });
});
