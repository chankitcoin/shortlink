import {
  countryFrom,
  parseUserAgent,
  referrerHost,
  UNKNOWN_COUNTRY,
} from '../src/clicks/click-enrich';
import { signWarningToken, verifyWarningToken } from '../src/redirect/warning-token';
import { escapeHtml } from '../src/redirect/pages';

describe('countryFrom (CF-IPCountry)', () => {
  it.each([
    ['TH', 'TH'],
    ['th', 'TH'],
    [' us ', 'US'],
    ['T1', 'T1'],
    ['XX', UNKNOWN_COUNTRY],
    ['', UNKNOWN_COUNTRY],
    [undefined, UNKNOWN_COUNTRY],
    ['THA', UNKNOWN_COUNTRY],
    ['<s>', UNKNOWN_COUNTRY],
  ])('%p → %p', (input, out) => expect(countryFrom(input)).toBe(out));
});

describe('referrerHost', () => {
  it.each([
    ['https://www.facebook.com/x?fbclid=1', 'facebook.com'],
    ['https://L.Facebook.com/l.php?u=secret', 'l.facebook.com'],
    ['http://line.me/R/', 'line.me'],
    ['android-app://com.google.android.gm/', 'direct'],
    ['not a url', 'direct'],
    [undefined, 'direct'],
  ])('%p → %p', (input, out) => expect(referrerHost(input)).toBe(out));
});

describe('parseUserAgent', () => {
  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'desktop',
      'Chrome',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'desktop',
      'Edge',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      'mobile',
      'Safari',
    ],
    [
      'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
      'tablet',
      'Chrome',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36',
      'mobile',
      'Samsung Internet',
    ],
    [
      'Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'tablet',
      'Chrome',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0',
      'mobile',
      'LINE',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]',
      'mobile',
      'Facebook',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
      'desktop',
      'Firefox',
    ],
  ])('%s', (ua, device, browser) => {
    expect(parseUserAgent(ua)).toEqual({ device, browser, isBot: false });
  });

  it.each([
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Twitterbot/1.0',
    'TelegramBot (like TwitterBot)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'WhatsApp/2.23.20.0',
    'Mozilla/5.0 (compatible; Linespider/1.1; +https://lin.ee/4dwXkTH)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0 Safari/537.36',
    'curl/8.5.0',
    'python-requests/2.32.3',
    'Go-http-client/1.1',
    '',
  ])('bot: %s', (ua) => {
    expect(parseUserAgent(ua).isBot).toBe(true);
  });
});

describe('warning token', () => {
  const secret = 'k'.repeat(40);
  it('accepts its own fresh token only for the same code and visitor', () => {
    const t = signWarningToken('abc1234', 'v1', secret);
    expect(verifyWarningToken(t, 'abc1234', 'v1', secret)).toBe(true);
    expect(verifyWarningToken(t, 'abc1235', 'v1', secret)).toBe(false);
    expect(verifyWarningToken(t, 'abc1234', 'v2', secret)).toBe(false);
    expect(verifyWarningToken(t, 'abc1234', 'v1', 'x'.repeat(40))).toBe(false);
  });
  it('expires after 10 minutes and rejects garbage', () => {
    const t = signWarningToken('abc1234', 'v1', secret, Date.now() - 10 * 60_000 - 1);
    expect(verifyWarningToken(t, 'abc1234', 'v1', secret)).toBe(false);
    for (const bad of ['', '1', '1.2', `${Date.now() + 1000}.${'A'.repeat(43)}`]) {
      expect(verifyWarningToken(bad, 'abc1234', 'v1', secret)).toBe(false);
    }
  });
});

describe('escapeHtml', () => {
  it('escapes markup characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
