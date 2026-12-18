import { screen } from '@testing-library/react';
import PrivacyPage from '@/app/(public)/privacy/page';
import TermsPage from '@/app/(public)/terms/page';
import { SiteFooter } from '@/components/site-footer';
import { RegisterForm } from '@/features/auth/register-form';
import { renderWithProviders } from './render';

const gaps = () => screen.getAllByTestId('to-fill').map((el) => el.textContent);

describe('legal pages', () => {
  it('privacy states what is stored, for how long and how to delete it', () => {
    renderWithProviders(<PrivacyPage />);
    const text = document.body.textContent ?? '';
    for (const fact of ['ค่าแฮชด้วยกุญแจลับ', '90 วัน', 'สถิติรวมรายวัน', 'หน้าตั้งค่า']) {
      expect(text).toContain(fact);
    }
  });

  it('marks missing owner details instead of inventing them', () => {
    const { unmount } = renderWithProviders(<PrivacyPage />);
    expect(gaps()).toContain('[ต้องเติม: ชื่อผู้ให้บริการ]');
    expect(gaps()).toContain('[ต้องเติม: ช่องทางติดต่อ]');
    unmount();
    renderWithProviders(<TermsPage />);
    expect(gaps()).toContain('[ต้องเติม: ชื่อผู้ให้บริการ]');
    expect(gaps()).toContain('[ต้องเติม: ช่องทางติดต่อ]');
  });

  it.each([
    ['footer', <SiteFooter key="f" />],
    ['register form', <RegisterForm key="r" />],
  ])('%s links to both pages', (_name, ui) => {
    renderWithProviders(ui);
    expect(screen.getByRole('link', { name: 'นโยบายความเป็นส่วนตัว' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(screen.getByRole('link', { name: 'ข้อกำหนดการใช้งาน' })).toHaveAttribute('href', '/terms');
  });
});
