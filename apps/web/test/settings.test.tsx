import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { RequireAuth } from '@/components/require-auth';
import { AccountDeletedNotice } from '@/features/settings/account-deleted-notice';
import { SettingsView } from '@/features/settings/settings-view';
import { getAccessToken } from '@/lib/api/client';
import { DEMO_PASSWORD, readDb } from '@/mocks/db';
import { server } from '@/mocks/node';
import { navigation } from './navigation-mock';
import { renderSignedIn, renderWithProviders } from './render';

const passwordField = () => screen.getByLabelText('ยืนยันด้วยรหัสผ่าน');

async function openDialog(password = DEMO_PASSWORD) {
  const user = userEvent.setup();
  await screen.findByRole('heading', { name: 'ตั้งค่า' });
  await user.type(passwordField(), password);
  await user.click(screen.getByRole('button', { name: 'ลบบัญชีของฉัน' }));
  return { user, dialog: await screen.findByRole('alertdialog', { name: 'ลบบัญชีถาวร?' }) };
}

async function confirm(password?: string) {
  const { user, dialog } = await openDialog(password);
  await user.type(within(dialog).getByLabelText('พิมพ์คำว่า "ลบ" เพื่อยืนยัน'), 'ลบ');
  await user.click(within(dialog).getByRole('button', { name: 'ลบบัญชีถาวร' }));
  return { user, dialog };
}

describe('SettingsView', () => {
  it('shows the account info', async () => {
    renderSignedIn(<SettingsView />);
    expect(await screen.findByText('ผู้ใช้ทดลอง')).toBeInTheDocument();
    expect(screen.getByText('demo@example.com')).toHaveTextContent('ยืนยันแล้ว');
    expect(screen.getByText('1 ธันวาคม 2569')).toBeInTheDocument();
  });

  it('says when the email is not verified', async () => {
    renderSignedIn(<SettingsView />, 'unverified@example.com');
    expect(await screen.findByText('ยังไม่ได้ยืนยัน')).toBeInTheDocument();
  });

  it('switches and remembers the theme', async () => {
    renderSignedIn(<SettingsView />);
    const group = await screen.findByRole('group', { name: 'ธีม' });
    await userEvent.click(within(group).getByRole('radio', { name: 'มืด' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(localStorage.getItem('shortlink-theme')).toBe('dark');
    await userEvent.click(within(group).getByRole('radio', { name: 'ตามระบบ' }));
    expect(localStorage.getItem('shortlink-theme')).toBe('system');
  });
});

describe('delete account', () => {
  it('asks for the password first', async () => {
    renderSignedIn(<SettingsView />);
    await userEvent.click(await screen.findByRole('button', { name: 'ลบบัญชีของฉัน' }));
    expect(passwordField()).toHaveAccessibleDescription('กรุณากรอกรหัสผ่าน');
    expect(passwordField()).toHaveFocus();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('needs the word "ลบ"; cancel keeps the account', async () => {
    renderSignedIn(<SettingsView />);
    const { user, dialog } = await openDialog();
    const submit = within(dialog).getByRole('button', { name: 'ลบบัญชีถาวร' });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox'), 'ลบนะ{Enter}');
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(readDb().users.some((u) => u.id === 'u_demo')).toBe(true);
  });

  it('wrong password: Thai message at the field, still signed in', async () => {
    renderSignedIn(<SettingsView />);
    await confirm('wrong-password');
    await waitFor(() =>
      expect(passwordField()).toHaveAccessibleDescription('รหัสผ่านไม่ถูกต้อง บัญชียังไม่ถูกลบ'),
    );
    expect(passwordField()).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(passwordField()).toHaveFocus());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(getAccessToken()).not.toBeNull();
  });

  it('423: talks about deleting the account, not about logging in', async () => {
    server.use(
      http.post('*/api/v1/me/delete', () =>
        HttpResponse.json(
          { error: { code: 'ACCOUNT_LOCKED', message: 'x' } },
          { status: 423, headers: { 'Retry-After': '700' } },
        ),
      ),
    );
    renderSignedIn(<SettingsView />);
    const { dialog } = await confirm();
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('ลบบัญชีได้อีกครั้งในอีก 12 นาที');
    expect(alert).not.toHaveTextContent('ล็อกอิน');
  });

  it('other API errors stay in the dialog', async () => {
    server.use(
      http.post('*/api/v1/me/delete', () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'x' } },
          { status: 429, headers: { 'Retry-After': '45' } },
        ),
      ),
    );
    renderSignedIn(<SettingsView />);
    const { dialog } = await confirm();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('ลองใหม่ในอีก 45 วินาที');
    expect(within(dialog).getByRole('button', { name: 'ลบบัญชีถาวร' })).toBeEnabled();
  });

  it('success: session cleared, goes to the landing page (not /login), which confirms it', async () => {
    navigation.pathname = '/app/settings';
    sessionStorage.setItem('shortlink:pending-verify-email', 'demo@example.com');
    // The session cookie stand-in: lets RequireAuth restore the user like a page load.
    const db = readDb();
    db.session = 'u_demo';
    localStorage.setItem('shortlink-mock-db', JSON.stringify(db));
    renderWithProviders(
      <>
        <AccountDeletedNotice />
        <RequireAuth>
          <SettingsView />
        </RequireAuth>
      </>,
    );
    expect(screen.queryByTestId('account-deleted')).not.toBeInTheDocument();
    await confirm();
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/'));
    expect(navigation.router.replace).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('account-deleted')).toHaveTextContent('ลบบัญชีแล้ว');
    expect(screen.getByTestId('account-deleted')).toHaveFocus();
    expect(getAccessToken()).toBeNull();
    expect(sessionStorage.getItem('shortlink:pending-verify-email')).toBeNull();
    expect(readDb().users.some((u) => u.id === 'u_demo')).toBe(false);
    expect(readDb().links).toHaveLength(0);
  });
});
