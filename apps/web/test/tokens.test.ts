import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('design tokens', () => {
  it('src/app/tokens.css matches docs/design/tokens.css', () => {
    const copy = read('../src/app/tokens.css').replace(/^\/\* Copied from.*\*\/\n/, '');
    expect(copy).toBe(read('../../../docs/design/tokens.css'));
  });

  it('dark background is not pure black (UI-TH-04)', () => {
    const dark = read('../src/app/tokens.css').split('.dark')[1] ?? '';
    const bg = dark.match(/--background:\s*([^;]+);/)?.[1];
    expect(bg).toBeDefined();
    expect(bg).not.toMatch(/\b0%\s*$/);
  });
});
