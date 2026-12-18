import { useEffect } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { vi } from 'vitest';
import { VerifyBanner } from '@/components/verify-banner';
import { VerifyEmailView } from '@/features/auth/verify-email-view';
import { errorMessageTh } from '@/lib/errors';
import { server } from '@/mocks/node';
import { renderSignedIn, renderWithProviders } from './render';

/** Like the real widget for most visitors: solves itself on every mount, one new token each time. */
let solved = 0;
vi.mock('@/components/captcha', () => ({
  Captcha: function AutoCaptcha({ onToken }: { onToken: (token: string) => void }) {
    useEffect(() => {
      const timer = setTimeout(() => onToken(`token-${(solved += 1)}`), 10);
      return () => clearTimeout(timer);
    }, []); // once per mount
    return <div data-testid="captcha" />;
  },
}));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The API spends a token even when the request then fails. The first `failures` calls answer `status`. */
function mockResend(failures: number, status: number, code: string) {
  const tokens: string[] = [];
  server.use(
    http.post('*/api/v1/auth/resend-verification', async ({ request }) => {
      const { captchaToken } = (await request.json()) as { captchaToken: string };
      const reused = tokens.includes(captchaToken);
      tokens.push(captchaToken);
      if (reused) {
        return HttpResponse.json({ error: { code: 'CAPTCHA_FAILED' } }, { status: 403 });
      }
      if (tokens.length <= failures) {
        return HttpResponse.json({ error: { code } }, { status });
      }
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return tokens;
}

beforeEach(() => {
  solved = 0;
});

describe('resend on the verify-email page', () => {
  it('a retry after a failed send uses a new captcha token', async () => {
    const tokens = mockResend(1, 503, 'SERVICE_UNAVAILABLE');
    sessionStorage.setItem('shortlink:pending-verify-email', 'new@example.com');
    renderWithProviders(<VerifyEmailView />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'ส่งอีเมลอีกครั้ง' }));
    await waitFor(() => expect(solved).toBe(1));
    await user.click(screen.getByRole('button', { name: 'ส่งลิงก์ยืนยันใหม่' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      errorMessageTh('SERVICE_UNAVAILABLE'),
    );

    await pause(50); // the new widget, if any, has solved itself by now
    await user.click(screen.getByRole('button', { name: 'ส่งลิงก์ยืนยันใหม่' }));
    expect(await screen.findByText(/เราได้ส่งลิงก์ใหม่ไปแล้ว/)).toBeInTheDocument();
    expect(tokens).toEqual(['token-1', 'token-2']);
  });
});

describe('resend from the banner', () => {
  it.each([
    [429, 'RATE_LIMITED'],
    [503, 'SERVICE_UNAVAILABLE'],
  ] as const)('%i: sends once, then waits for the user to try again', async (status, code) => {
    const tokens = mockResend(1000, status, code);
    renderSignedIn(<VerifyBanner />, 'unverified@example.com');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }));
    await waitFor(() => expect(tokens.length).toBeGreaterThan(0));
    await pause(500);
    expect(tokens).toEqual(['token-1']);

    expect(screen.getByRole('alert')).toHaveTextContent(errorMessageTh(code));
    expect(screen.queryByTestId('captcha')).not.toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'ลองส่งอีกครั้ง' });
    // The widget that had the focus is gone; do not send keyboard users back to the top.
    expect(retry).toHaveFocus();
    expect(retry).toHaveAccessibleDescription(errorMessageTh(code));

    await user.click(retry);
    await waitFor(() => expect(tokens).toEqual(['token-1', 'token-2']));
  });

  it('sends after a manual retry and leaves the focus where the user moved it', async () => {
    const tokens = mockResend(1, 503, 'SERVICE_UNAVAILABLE');
    renderSignedIn(
      <>
        <VerifyBanner />
        <input aria-label="other" />
      </>,
      'unverified@example.com',
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'ส่งอีเมลยืนยันอีกครั้ง' }));
    screen.getByLabelText('other').focus();
    const retry = await screen.findByRole('button', { name: 'ลองส่งอีกครั้ง' });
    expect(screen.getByLabelText('other')).toHaveFocus();
    await user.click(retry);
    expect(await screen.findByRole('status')).toHaveTextContent('ส่งแล้ว');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tokens).toEqual(['token-1', 'token-2']);
  });
});
