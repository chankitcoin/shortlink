import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { LinksPage } from '@/features/links/links-page';
import { LinkDetail } from '@/features/links/link-detail';
import { errorMessageTh } from '@/lib/errors';
import { readDb } from '@/mocks/db';
import { server } from '@/mocks/node';
import { navigation } from './navigation-mock';
import { renderSignedIn } from './render';

const table = () => screen.findByTestId('links-table');

beforeEach(() => {
  navigation.pathname = '/app/links';
});

describe('LinksPage', () => {
  it('lists the first page with text status badges and pagination', async () => {
    renderSignedIn(<LinksPage />);
    const rows = within(await table()).getAllByTestId('link-row');
    expect(rows).toHaveLength(20);
    expect(screen.getByText('หน้า 1 / 2 · ทั้งหมด 26 ลิงก์')).toBeInTheDocument();
    const all = screen.getByTestId('links-table');
    expect(within(all).getAllByText('ใช้งาน').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'ก่อนหน้า' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'ถัดไป' }));
    expect(navigation.router.replace).toHaveBeenCalledWith('/app/links?page=2', { scroll: false });
  });

  it('reads filters from the URL and writes the search to it', async () => {
    navigation.setSearch('q=promo');
    renderSignedIn(<LinksPage />);
    await waitFor(async () =>
      expect(within(await table()).getAllByTestId('link-row')).toHaveLength(1),
    );
    const search = screen.getByLabelText('ค้นหาลิงก์');
    expect(search).toHaveValue('promo');
    await userEvent.clear(search);
    await userEvent.type(search, 'cv');
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith('/app/links?q=cv', { scroll: false }),
    );
  });

  it('keeps a filter chosen while the previous URL change is still pending', async () => {
    // The mocked router never changes the URL, like a navigation that has not finished yet.
    renderSignedIn(<LinksPage />);
    await table();
    await userEvent.selectOptions(screen.getByLabelText('สถานะ'), 'blocked');
    await userEvent.type(screen.getByLabelText('ค้นหาลิงก์'), 'cv');
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenLastCalledWith('/app/links?q=cv&status=blocked', {
        scroll: false,
      }),
    );
  });

  it('shows blocked/flagged/inactive links with words, not colour only', async () => {
    renderSignedIn(<LinksPage />);
    const t = await table();
    for (const word of ['ถูกระงับ', 'รอตรวจสอบ', 'ปิดใช้งาน']) {
      expect(within(t).getByText(word)).toBeInTheDocument();
    }
  });

  it('filters disabled links with isActive=false and active ones with isActive=true', async () => {
    navigation.setSearch('status=off');
    const { unmount } = renderSignedIn(<LinksPage />);
    await waitFor(async () =>
      expect(within(await table()).getAllByTestId('link-row')).toHaveLength(1),
    );
    expect(within(await table()).getByTestId('link-row')).toHaveTextContent('ปิดใช้งาน');
    expect(screen.getByLabelText('สถานะ')).toHaveValue('off');
    unmount();

    navigation.setSearch('status=active');
    renderSignedIn(<LinksPage />);
    expect(await screen.findByText('หน้า 1 / 2 · ทั้งหมด 23 ลิงก์')).toBeInTheDocument();
    for (const word of ['ถูกระงับ', 'รอตรวจสอบ', 'ปิดใช้งาน']) {
      expect(within(await table()).queryByText(word)).not.toBeInTheDocument();
    }
  });

  it('shows an empty state for a search with no results', async () => {
    navigation.setSearch('q=nothing-matches-this');
    renderSignedIn(<LinksPage />);
    expect(await screen.findByTestId('links-empty')).toHaveTextContent('ไม่พบลิงก์ที่ตรงกับการค้นหา');
  });

  it('shows a load error with a retry button', async () => {
    let calls = 0;
    server.use(
      http.get('*/api/v1/links', () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ error: { code: 'SERVICE_UNAVAILABLE' } }, { status: 503 })
          : undefined;
      }),
    );
    renderSignedIn(<LinksPage />);
    const error = await screen.findByTestId('links-error');
    expect(within(error).getByRole('alert')).toHaveTextContent(
      errorMessageTh('SERVICE_UNAVAILABLE'),
    );
    await userEvent.click(within(error).getByRole('button', { name: 'ลองใหม่' }));
    expect(await table()).toBeInTheDocument();
  });

  it('disables create for unverified users and says why', async () => {
    renderSignedIn(<LinksPage />, 'unverified@example.com');
    const create = await screen.findByRole('button', { name: 'สร้างลิงก์ใหม่' });
    expect(create).toBeDisabled();
    expect(create).toHaveAccessibleDescription('ยืนยันอีเมลก่อนจึงจะสร้างลิงก์ได้');
  });

  it('UI-ERR-02: previews the short link in lower case and announces it once typing stops', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' }));
    const dialog = await screen.findByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
    const alias = within(dialog).getByLabelText('ชื่อลิงก์สั้น (ไม่บังคับ)');
    const preview = within(dialog).getByTestId('alias-preview');
    const status = within(dialog).getByRole('status');
    expect(alias).toHaveAccessibleDescription(/ยาว 3–32 ตัว/);
    expect(preview).toHaveTextContent(`ลิงก์สั้น: ${window.location.origin}/…`);

    const spoken: string[] = [];
    const observer = new MutationObserver(() => {
      if (status.textContent) spoken.push(status.textContent);
    });
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await user.type(alias, 'Promo');
    expect(preview).toHaveTextContent(`${window.location.origin}/promo`);
    const sentence = `ลิงก์สั้นจะเป็น ${window.location.origin}/promo`;
    await waitFor(() => expect(status).toHaveTextContent(sentence), { timeout: 3000 });
    observer.disconnect();
    expect(spoken).toEqual([sentence]); // not once per letter

    // Names that cannot be saved get no preview: too short, bad characters, reserved.
    for (const bad of ['ab', 'โปรโม', 'Login']) {
      await user.clear(alias);
      await user.type(alias, bad);
      expect(preview).toHaveTextContent(`${window.location.origin}/…`);
      expect(status).toBeEmptyDOMElement();
    }
  });

  it('creates a link and shows it with a copy button', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' }));
    const dialog = await screen.findByRole('dialog', { name: 'สร้างลิงก์ใหม่' });
    await user.type(within(dialog).getByLabelText('ลิงก์ปลายทาง'), 'https://example.com/new');
    await user.type(within(dialog).getByLabelText('ชื่อลิงก์สั้น (ไม่บังคับ)'), 'My-New');
    await user.click(within(dialog).getByRole('button', { name: 'สร้างลิงก์' }));
    const notice = await screen.findByTestId('links-notice');
    expect(notice).toHaveTextContent('สร้างลิงก์ my-new แล้ว');
    expect(notice).toHaveTextContent('https://short.macdev.online/my-new');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Focus returns to the button that opened the dialog.
    expect(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' })).toHaveFocus();
  });

  it('checks the form before calling the API', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'สร้างลิงก์' }));
    expect(await within(dialog).findByText('กรุณากรอกลิงก์ปลายทาง')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('ลิงก์ปลายทาง'), 'ftp://example.com');
    await user.type(within(dialog).getByLabelText('ชื่อลิงก์สั้น (ไม่บังคับ)'), 'login');
    await user.click(within(dialog).getByRole('button', { name: 'สร้างลิงก์' }));
    expect(
      await within(dialog).findByText('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('ชื่อนี้สงวนไว้ใช้ในระบบ กรุณาเลือกชื่ออื่น')).toBeInTheDocument();
  });

  // Every error the create endpoint can return, shown in Thai at the right place.
  it.each([
    ['URL_PRIVATE_NETWORK', 'http://localhost:3000/x', '', 'url'],
    ['URL_SELF_REFERENCE', 'https://short.macdev.online/abc', '', 'url'],
    ['URL_UNSAFE', 'https://phish.example.com/', '', 'url'],
    ['URL_INVALID', 'https://user:pass@example.com/', '', 'url'],
    ['ALIAS_TAKEN', 'https://example.com/', 'promo', 'alias'],
    ['SERVICE_UNAVAILABLE', 'https://down.example.com/', '', 'form'],
  ] as const)('shows %s in Thai', async (code, url, alias, where) => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('ลิงก์ปลายทาง'), url);
    if (alias) await user.type(within(dialog).getByLabelText('ชื่อลิงก์สั้น (ไม่บังคับ)'), alias);
    await user.click(within(dialog).getByRole('button', { name: 'สร้างลิงก์' }));
    const message = errorMessageTh(code);
    if (where === 'form') {
      expect(await within(dialog).findByTestId('form-error')).toHaveTextContent(message);
    } else {
      const label = where === 'url' ? 'ลิงก์ปลายทาง' : 'ชื่อลิงก์สั้น (ไม่บังคับ)';
      await waitFor(() =>
        expect(within(dialog).getByLabelText(label)).toHaveAttribute('aria-invalid', 'true'),
      );
      const input = within(dialog).getByLabelText(label);
      expect(input).toHaveAccessibleDescription(expect.stringContaining(message));
      // Icon + text, not colour only.
      const error = document.getElementById(
        input.getAttribute('aria-describedby')!.split(' ').pop()!,
      )!;
      expect(error.querySelector('svg')).not.toBeNull();
      // Announced when it appears (polite live region that was already mounted).
      expect(error.parentElement).toHaveAttribute('aria-live', 'polite');
    }
  });

  it('shows RATE_LIMITED with the wait time from Retry-After', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'สร้างลิงก์ใหม่' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('ลิงก์ปลายทาง'), 'https://ratelimit.example.com');
    await user.click(within(dialog).getByRole('button', { name: 'สร้างลิงก์' }));
    expect(await within(dialog).findByTestId('form-error')).toHaveTextContent('12 นาที');
  });

  it('edits only changed fields', async () => {
    const bodies: unknown[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PATCH') bodies.push(await request.clone().json());
    });
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'แก้ไข promo' }));
    const dialog = await screen.findByRole('dialog', { name: 'แก้ไขลิงก์ promo' });
    const title = within(dialog).getByLabelText('ชื่อเรียก');
    await user.clear(title);
    await user.type(title, 'โปรใหม่');
    await user.click(within(dialog).getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByTestId('links-notice')).toHaveTextContent('บันทึก promo แล้ว');
    expect(bodies).toEqual([{ title: 'โปรใหม่' }]);
    expect(within(screen.getByTestId('links-table')).getByText('โปรใหม่')).toBeInTheDocument();
    server.events.removeAllListeners();
  });

  it('deletes after confirmation, and Esc cancels', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'ลบ promo' });
    await user.click(trigger);
    expect(await screen.findByRole('alertdialog', { name: 'ลบลิงก์ promo?' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'ลบลิงก์' }));
    expect(await screen.findByTestId('links-notice')).toHaveTextContent('ลบ promo แล้ว');
    await waitFor(() => expect(screen.getByText(/ทั้งหมด 25 ลิงก์/)).toBeInTheDocument());
  });

  it('opens the QR dialog with an image and download buttons', async () => {
    renderSignedIn(<LinksPage />);
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'QR Code ของ promo' }));
    const dialog = await screen.findByRole('dialog', { name: 'QR Code promo' });
    expect(
      await within(dialog).findByRole('img', { name: 'QR Code ของลิงก์ promo' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'ดาวน์โหลด QR Code แบบ SVG' })).toBeEnabled();
  });
});

describe('LinkDetail', () => {
  it('shows the link, its stats and toggles it off', async () => {
    navigation.params.id = readDb().links.find((l) => l.code === 'promo')!.id;
    renderSignedIn(<LinkDetail />);
    expect(await screen.findByRole('heading', { level: 1, name: 'promo' })).toBeInTheDocument();
    expect(screen.getByTestId('short-url')).toHaveTextContent('https://short.macdev.online/promo');
    expect(await screen.findByTestId('daily-chart')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'ปิดใช้งาน' }));
    expect(await screen.findByText('ปิดใช้งานลิงก์แล้ว')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'เปิดใช้งาน' })).toBeInTheDocument();
  });

  it('says when the link does not exist', async () => {
    navigation.params.id = 'missing';
    renderSignedIn(<LinkDetail />);
    expect(await screen.findByTestId('link-error')).toHaveTextContent('ไม่พบลิงก์นี้');
  });
});
