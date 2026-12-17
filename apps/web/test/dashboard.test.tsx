import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Dashboard } from '@/features/stats/dashboard';
import { seriesSummary } from '@/features/stats/daily-chart';
import { countryLabel, deviceLabel, percent, referrerLabel } from '@/features/stats/labels';
import { formatDate, formatDateTime, formatShortDate, lastDays } from '@/lib/dates';
import { server } from '@/mocks/node';
import { navigation } from './navigation-mock';
import { renderSignedIn } from './render';

beforeEach(() => {
  navigation.pathname = '/app';
});

describe('Dashboard', () => {
  it('shows the 3 summary cards, the chart and the breakdowns', async () => {
    renderSignedIn(<Dashboard />);
    const cards = await screen.findByTestId('summary-cards');
    expect(within(cards).getByText('คลิกรวม 30 วัน')).toBeInTheDocument();
    expect(within(cards).getByText('ลิงก์ทั้งหมด')).toBeInTheDocument();
    expect(within(cards).getByText('26')).toBeInTheDocument();
    expect(within(cards).getByText('คลิกวันนี้')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /กราฟแท่งคลิกรายวัน/ })).toBeInTheDocument();
    expect(screen.getByText('เขตเวลา Asia/Bangkok · มีตารางข้อมูลสำรองให้สลับดู')).toBeInTheDocument();
    const top = screen.getByTestId('top-links');
    expect(within(top).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(top).getAllByText(/%$/).length).toBeGreaterThan(0);
    expect(within(top).getByRole('link', { name: 'โปรหน้าร้อน' })).toBeInTheDocument();
  });

  it('switches the chart to a table and back', async () => {
    renderSignedIn(<Dashboard />);
    const toggle = await screen.findByRole('button', { name: 'ดูเป็นตาราง' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    const table = screen.getByTestId('chart-table');
    expect(within(table).getAllByRole('row')).toHaveLength(31); // header + 30 days
    await userEvent.click(screen.getByRole('button', { name: 'ดูเป็นกราฟ' }));
    expect(screen.queryByTestId('chart-table')).not.toBeInTheDocument();
  });

  it('asks the API for the range in the URL, ending today in Bangkok', async () => {
    navigation.setSearch('range=7');
    const seen: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('/stats/overview')) seen.push(new URL(request.url).search);
    });
    renderSignedIn(<Dashboard />);
    await screen.findByText('คลิกรวม 7 วัน');
    const { from, to } = lastDays(7);
    expect(seen).toContain(`?from=${from}&to=${to}`);
    await userEvent.selectOptions(screen.getByLabelText('ช่วงเวลา'), '90');
    expect(navigation.router.replace).toHaveBeenCalledWith('/app?range=90', { scroll: false });
    server.events.removeAllListeners();
  });

  it('shows an empty message instead of an empty chart', async () => {
    const { from } = lastDays(30);
    server.use(
      http.get('*/api/v1/stats/overview', () =>
        HttpResponse.json({
          totalClicks: 0,
          previousTotalClicks: 0,
          totalLinks: 0,
          activeLinks: 0,
          series: Array.from({ length: 30 }, (_, i) => ({
            date: new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000)
              .toISOString()
              .slice(0, 10),
            clicks: 0,
          })),
          topLinks: [],
          byCountry: [],
          byDevice: [],
        }),
      ),
    );
    renderSignedIn(<Dashboard />);
    expect(await screen.findByTestId('chart-empty')).toHaveTextContent('ยังไม่มีคลิกในช่วงนี้');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ดูเป็นตาราง' })).not.toBeInTheDocument();
  });

  it('shows a Thai error with retry', async () => {
    let calls = 0;
    server.use(
      http.get('*/api/v1/stats/overview', () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json(
              { error: { code: 'VALIDATION_ERROR', message: 'bad range' } },
              { status: 400 },
            )
          : undefined;
      }),
    );
    renderSignedIn(<Dashboard />);
    const error = await screen.findByTestId('dashboard-error');
    expect(within(error).getByRole('alert')).toHaveTextContent('โหลดสถิติไม่สำเร็จ');
    await userEvent.click(within(error).getByRole('button', { name: 'ลองใหม่' }));
    await waitFor(() => expect(screen.getByTestId('summary-cards')).toBeInTheDocument());
  });
});

describe('date format (one helper for every page)', () => {
  it('uses short Thai months, Buddhist-era year on tooltips/tables/details', () => {
    expect(formatShortDate('2026-12-15')).toBe('15 ธ.ค.');
    expect(formatDate('2026-12-15')).toBe('15 ธ.ค. 69');
    expect(formatDateTime('2026-12-15T17:30:00.000Z')).toBe('16 ธ.ค. 69 00:30 น.');
  });

  it('shows the table dates in that format', async () => {
    renderSignedIn(<Dashboard />);
    await userEvent.click(await screen.findByRole('button', { name: 'ดูเป็นตาราง' }));
    const { to } = lastDays(30);
    expect(within(screen.getByTestId('chart-table')).getByText(formatDate(to))).toBeInTheDocument();
  });
});

describe('stats labels', () => {
  it('turns keys into Thai words', () => {
    expect(countryLabel('TH')).toBe('ไทย');
    expect(countryLabel('ZZ')).toBe('ไม่ทราบ');
    expect(deviceLabel('mobile')).toBe('มือถือ');
    expect(referrerLabel('direct')).toBe('เข้าตรง (ไม่มีที่มา)');
    expect(referrerLabel('line.me')).toBe('line.me');
    expect(percent(1, 3)).toBe('33%');
    expect(percent(1, 40)).toBe('2.5%');
    expect(percent(0, 0)).toBe('0%');
    expect(percent(6, 100)).toBe('6%');
  });

  it('summarises the chart for screen readers', () => {
    expect(
      seriesSummary([
        { date: '2026-12-16', clicks: 2 },
        { date: '2026-12-17', clicks: 5 },
      ]),
    ).toMatch(/รวม 7 คลิก วันที่มากที่สุดคือ 17 ธันวาคม 2569 5 คลิก/);
  });
});
