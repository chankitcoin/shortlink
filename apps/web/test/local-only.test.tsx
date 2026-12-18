import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { Captcha } from '@/components/captcha';
import { contentSecurityPolicy } from '@/lib/security-headers';

vi.unmock('@/components/captcha');
vi.mock('@marsidev/react-turnstile', () => ({ Turnstile: () => <div data-testid="turnstile" /> }));
const env = vi.hoisted(() => ({
  LOCAL_ONLY_MODE: true,
  PUBLIC_WITHOUT_KEYS: false,
  TURNSTILE_SITE_KEY: '',
}));
vi.mock('@/lib/env', () => env);

describe('local-only mode', () => {
  it('no widget: says CAPTCHA is off and hands the form a token once', () => {
    const onToken = vi.fn();
    const { rerender } = render(<Captcha action="login" onToken={onToken} />);
    rerender(<Captcha action="login" onToken={(t) => onToken(t)} />);
    expect(screen.getByTestId('captcha-off')).toHaveTextContent('ปิดการตรวจ CAPTCHA');
    expect(screen.queryByTestId('turnstile')).toBeNull();
    expect(onToken).toHaveBeenCalledExactlyOnceWith('captcha-off');
  });

  it('public without keys: hands over the token and does not mention this machine', () => {
    Object.assign(env, { LOCAL_ONLY_MODE: false, PUBLIC_WITHOUT_KEYS: true });
    const onToken = vi.fn();
    const { container } = render(<Captcha action="register" onToken={onToken} />);
    expect(container).toBeEmptyDOMElement();
    expect(onToken).toHaveBeenCalledExactlyOnceWith('captcha-off');
    env.PUBLIC_WITHOUT_KEYS = false;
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
