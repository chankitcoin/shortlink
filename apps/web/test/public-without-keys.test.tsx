/** The pages of a site that is open without CAPTCHA, Safe Browsing and email: no promise it cannot keep. */
import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import HomePage from '@/app/(public)/page';
import PrivacyPage from '@/app/(public)/privacy/page';
import TermsPage from '@/app/(public)/terms/page';
import { VerifyBanner } from '@/components/verify-banner';
import { ForgotForm } from '@/features/auth/forgot-form';
import { RegisterForm } from '@/features/auth/register-form';
import { VerifyEmailView } from '@/features/auth/verify-email-view';
import { LinksPage } from '@/features/links/links-page';
import { SettingsView } from '@/features/settings/settings-view';
import { renderSignedIn, renderWithProviders } from './render';

vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  PUBLIC_WITHOUT_KEYS: true,
  EMAIL_OFF: true,
  LEGAL: {
    name: 'Example Owner',
    contact: 'contact@example.com',
    effectiveDate: '1 มกราคม 2570',
    hosting: 'Example Host',
    minAge: '20 ปี',
    law: 'Example Law',
  },
}));

const text = () => document.body.textContent ?? '';
const unverified = 'unverified@example.com';

describe('public without keys', () => {
  it('home page does not claim that dangerous links are found', () => {
    renderWithProviders(<HomePage />);
    expect(text()).toContain('ไม่ได้ตรวจว่าเว็บปลายทางปลอดภัย');
    expect(text()).not.toMatch(/ตรวจลิงก์อันตราย|Google/);
  });

  it('legal pages name only services in use, and are no draft once the owner facts are set', () => {
    const { unmount } = renderWithProviders(<PrivacyPage />);
    expect(text()).not.toMatch(/Turnstile|Safe Browsing|ต้องเติม|ฉบับร่าง/);
    expect(text()).toContain('contact@example.com');
    expect(text()).toContain('เว็บไม่ส่งอีเมล');
    unmount();
    renderWithProviders(<TermsPage />);
    expect(text()).not.toMatch(/Safe Browsing|ต้องยืนยันอีเมล|ต้องเติม|ฉบับร่าง/);
    expect(text()).toContain('ระบบไม่ได้ตรวจว่าเว็บปลายทางอันตรายหรือไม่');
    expect(text()).toContain('20 ลิงก์ต่อชั่วโมง');
  });

  it('sign-up warns about the password, then sends people to login instead of an inbox', () => {
    const { unmount } = renderWithProviders(<RegisterForm />);
    expect(text()).toContain('ตั้งรหัสผ่านใหม่เองไม่ได้ถ้าลืม');
    unmount();
    renderWithProviders(<VerifyEmailView />);
    expect(screen.getByRole('link', { name: 'ไปหน้าเข้าสู่ระบบ' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('button', { name: 'ส่งอีเมลอีกครั้ง' })).toBeNull();
  });

  it('forgot password says it is not possible and has no form', () => {
    renderWithProviders(<ForgotForm />);
    expect(text()).toContain('เว็บยังไม่ส่งอีเมล');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('an unverified account can create links and is not asked to verify', async () => {
    const { unmount } = renderSignedIn(
      <>
        <VerifyBanner />
        <LinksPage />
      </>,
      unverified,
    );
    for (const button of await screen.findAllByRole('button', { name: /สร้างลิงก์/ })) {
      expect(button).toBeEnabled();
    }
    expect(text()).not.toContain('ยืนยันอีเมล');
    unmount();
    renderSignedIn(<SettingsView />, unverified);
    expect(await screen.findByText(unverified)).toBeInTheDocument();
    expect(text()).not.toContain('ยังไม่ได้ยืนยัน');
  });
});
