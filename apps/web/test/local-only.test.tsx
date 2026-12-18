import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { Captcha } from '@/components/captcha';
import { contentSecurityPolicy } from '@/lib/security-headers';

vi.unmock('@/components/captcha');
vi.mock('@marsidev/react-turnstile', () => ({ Turnstile: () => <div data-testid="turnstile" /> }));
const env = vi.hoisted(() => ({ LOCAL_ONLY_MODE: true, TURNSTILE_SITE_KEY: '' }));
vi.mock('@/lib/env', () => env);

describe('local-only mode', () => {
  it('no widget: says CAPTCHA is off and hands the form a token once', () => {
    const onToken = vi.fn();
    const { rerender } = render(<Captcha action="login" onToken={onToken} />);
    rerender(<Captcha action="login" onToken={(t) => onToken(t)} />);
    expect(screen.getByTestId('captcha-off')).toHaveTextContent('ปิดการตรวจ CAPTCHA');
    expect(screen.queryByTestId('turnstile')).toBeNull();
    expect(onToken).toHaveBeenCalledExactlyOnceWith('local-only');
  });

  it('off: a missing site key still gives no token', () => {
    env.LOCAL_ONLY_MODE = false;
    const onToken = vi.fn();
    render(<Captcha action="login" onToken={onToken} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onToken).not.toHaveBeenCalled();
  });

  it('http://127.0.0.1 is not upgraded to https', () => {
    expect(contentSecurityPolicy({ isProduction: true, localOnly: true })).not.toContain('upgrade');
    expect(contentSecurityPolicy({ isProduction: true })).toContain('upgrade-insecure-requests');
  });
});
