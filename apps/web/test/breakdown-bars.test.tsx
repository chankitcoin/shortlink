import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BreakdownBars } from '@/features/stats/breakdown-bars';

describe('BreakdownBars', () => {
  it('UI-CH-03 many categories: each has a name, a share and a count, so colour is never needed', () => {
    const counts = [400, 250, 150, 100, 50, 30, 20];
    render(
      <BreakdownBars
        items={counts.map((count, i) => ({ key: `c${i}`, label: `ประเทศ ${i + 1}`, count }))}
      />,
    );
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows).toEqual([
      'ประเทศ 140% (400 คลิก)',
      'ประเทศ 225% (250 คลิก)',
      'ประเทศ 315% (150 คลิก)',
      'ประเทศ 410% (100 คลิก)',
      'ประเทศ 55% (50 คลิก)',
      'อื่น ๆ5% (50 คลิก)',
    ]);
    // The bar repeats the number, so screen readers skip it.
    for (const row of screen.getAllByRole('listitem')) {
      expect(within(row).queryByRole('img')).toBeNull();
      expect(row.querySelector('[aria-hidden="true"]')).not.toBeNull();
    }
  });
});
