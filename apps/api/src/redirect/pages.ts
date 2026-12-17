/**
 * Minimal server-rendered pages for the redirect (design: docs/design/mockups/errors.html, warning.html).
 * No scripts, no external assets; colours from docs/design/tokens.css, light/dark by prefers-color-scheme.
 */

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/** CSP for these pages: inline styles only, nothing else may load or run. */
export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STYLE = `
:root{--bg:#f5f8fc;--surface:#fff;--border:#c9d5e6;--text:#0b1b3a;--muted:#4a5b78;--primary:#12306b;--primaryFg:#fff;--warning:#a15c07;--danger:#b91c1c;--ring:#0284c7}
@media (prefers-color-scheme:dark){:root{--bg:#0f1729;--surface:#17223b;--border:#34446A;--text:#e8eef9;--muted:#a5b4d0;--primary:#7cc4ff;--primaryFg:#07182e;--warning:#fbbf24;--danger:#fca5a5;--ring:#7cc4ff}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:16px/1.6 'IBM Plex Sans Thai','Noto Sans Thai',system-ui,sans-serif;padding:16px}
main{max-width:480px;width:100%;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:28px}
h1{font-size:22px;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
.code{font-size:14px;font-weight:600;color:var(--muted)}
.warn h1{color:var(--warning)}
.host{display:block;font-family:ui-monospace,monospace;color:var(--text);word-break:break-all;margin-top:4px}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:10px 18px;border-radius:8px;background:var(--primary);color:var(--primaryFg);text-decoration:none;font-weight:600}
.sec{display:inline-flex;align-items:center;min-height:44px;margin-top:8px;padding:8px 0;color:var(--danger);font-size:14px}
a:focus-visible{outline:3px solid var(--ring);outline-offset:2px}
`;

function layout(title: string, body: string, cls = ''): string {
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main class="${cls}">${body}</main></body></html>`;
}

export function notFoundPage(): string {
  return layout(
    'ไม่พบลิงก์นี้',
    `<div class="code">404</div><h1>ไม่พบลิงก์นี้</h1><p>ลิงก์อาจพิมพ์ผิด หรือถูกลบไปแล้ว</p><a class="btn" href="/">ไปหน้าแรก</a>`,
  );
}

export function inactivePage(): string {
  return layout(
    'ลิงก์นี้ถูกปิดใช้งาน',
    `<div class="code">410</div><h1>ลิงก์นี้ถูกปิดใช้งาน</h1><p>เจ้าของลิงก์ปิดการใช้งานแล้ว หรือลิงก์หมดอายุ</p><a class="btn" href="/">ไปหน้าแรก</a>`,
  );
}

export function blockedPage(): string {
  return layout(
    'ลิงก์ถูกระงับ',
    `<div class="code">410</div><h1>ลิงก์ถูกระงับเพราะไม่ปลอดภัย</h1><p>ปลายทางของลิงก์นี้ถูกตรวจพบว่าเป็นอันตราย จึงไม่สามารถเปิดได้</p><a class="btn" href="/">ไปหน้าแรก</a>`,
  );
}

export function rateLimitedPage(): string {
  return layout(
    'เปิดลิงก์ถี่เกินไป',
    `<div class="code">429</div><h1>เปิดลิงก์ถี่เกินไป</h1><p>กรุณารอสักครู่แล้วลองใหม่</p>`,
  );
}

export function unavailablePage(): string {
  return layout(
    'ระบบขัดข้องชั่วคราว',
    `<div class="code">503</div><h1>ระบบขัดข้องชั่วคราว</h1><p>กรุณาลองใหม่อีกครั้งในอีกสักครู่</p>`,
  );
}

/**
 * Flagged link (ARCHITECTURE §9.4): 200 + warning. The destination is shown as plain text,
 * never as a clickable link; "continue" goes back through the redirect with a signed `go` token.
 */
export function warningPage(destinationHost: string, continueHref: string): string {
  return layout(
    'ลิงก์นี้อาจไม่ปลอดภัย',
    `<h1>⚠ ลิงก์นี้อาจไม่ปลอดภัย</h1><p>ระบบตรวจพบว่าปลายทางอาจเป็นฟิชชิงหรือมัลแวร์ ปลายทาง:<span class="host">${escapeHtml(destinationHost)}</span></p><a class="btn" href="/">‹ กลับไปที่ปลอดภัย</a><br><a class="sec" href="${escapeHtml(continueHref)}" rel="noreferrer">ฉันเข้าใจความเสี่ยง ไปต่อ (ไม่แนะนำ)</a>`,
    'warn',
  );
}
