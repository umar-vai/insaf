import { describe, expect, it } from 'vitest';
import { autoGranularity, bucketsFor, compareValues, datePresets, daysBetween, lastDayOf, parsePeriod, previousPeriod, shiftBuckets, shiftDay, shiftMonth, sumBuckets, weekStart } from '../src/lib/period';
import { todayDhaka } from '../src/lib/offline';

const q = (s: string) => new URLSearchParams(s);
const pick = (today: string, key: string) => datePresets(today).find((p) => p.key === key)!;

describe('presets', () => {
  const today = '2026-11-08'; // Sunday
  it('has every required quick range', () => {
    expect(datePresets(today).map((p) => p.key)).toEqual([
      'today', 'yesterday', 'today_yesterday', 'last_7', 'last_14', 'last_28', 'last_30', 'last_90', 'last_365', 'last_730',
      'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_year',
    ]);
  });
  it('counts today and yesterday', () => {
    expect(pick(today, 'today')).toMatchObject({ from: today, to: today });
    expect(pick(today, 'yesterday')).toMatchObject({ from: '2026-11-07', to: '2026-11-07' });
    expect(pick(today, 'today_yesterday')).toMatchObject({ from: '2026-11-07', to: today });
  });
  it('last N days is exactly N calendar days including today', () => {
    for (const n of [7, 14, 28, 30, 90, 365, 730]) {
      const p = pick(today, `last_${n}`);
      expect(p.to).toBe(today);
      expect(daysBetween(p.from, p.to)).toBe(n);
    }
    expect(pick(today, 'last_7').from).toBe('2026-11-02');
  });
  it('weeks run Saturday to Friday', () => {
    expect(weekStart('2026-11-08')).toBe('2026-11-07'); // Sunday belongs to the week that began Saturday
    expect(weekStart('2026-11-07')).toBe('2026-11-07');
    expect(weekStart('2026-11-06')).toBe('2026-10-31');
    expect(pick(today, 'this_week')).toMatchObject({ from: '2026-11-07', to: today });
    expect(pick(today, 'last_week')).toMatchObject({ from: '2026-10-31', to: '2026-11-06' });
  });
  it('this month runs to today, last month is whole', () => {
    expect(pick(today, 'this_month')).toMatchObject({ from: '2026-11-01', to: today });
    expect(pick(today, 'last_month')).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
  });
  it('year boundaries', () => {
    expect(pick('2027-01-01', 'last_month')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(pick('2027-01-01', 'this_year')).toMatchObject({ from: '2027-01-01', to: '2027-01-01' });
    expect(pick('2027-03-10', 'last_year')).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
  });
  it('leap years and month ends', () => {
    expect(lastDayOf('2028-02')).toBe('2028-02-29');
    expect(lastDayOf('2027-02')).toBe('2027-02-28');
    expect(pick('2028-03-15', 'last_month')).toMatchObject({ from: '2028-02-01', to: '2028-02-29' });
    expect(pick('2028-03-01', 'yesterday').from).toBe('2028-02-29');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftDay('2028-02-28', 1)).toBe('2028-02-29');
    expect(pick('2028-12-31', 'last_365').from).toBe('2028-01-02'); // 2028 has 366 days
  });
  it('uses the Dhaka day, not the UTC day', () => {
    expect(todayDhaka(new Date('2026-11-07T18:30:00Z'))).toBe('2026-11-08');
    expect(todayDhaka(new Date('2026-11-07T17:59:00Z'))).toBe('2026-11-07');
  });
});

describe('parsePeriod', () => {
  const today = '2026-11-08';
  it('falls back to this month', () => {
    expect(parsePeriod(q(''), today)).toMatchObject({ from: '2026-11-01', to: today, preset: 'this_month', compare: false });
  });
  it('reads from, to and compare, and names the matching preset', () => {
    const p = parsePeriod(q('from=2026-10-01&to=2026-10-31&compare=1'), today);
    expect(p).toMatchObject({ preset: 'last_month', label: 'গত মাস', compare: true, days: 31 });
    expect(p.prev).toEqual({ from: '2026-08-31', to: '2026-09-30' });
  });
  it('custom ranges have no preset name', () => {
    expect(parsePeriod(q('from=2026-01-15&to=2026-02-20'), today)).toMatchObject({ preset: '', label: '' });
  });
  it('swaps reversed dates, clamps the future, trims huge ranges', () => {
    const a = parsePeriod(q('from=2026-11-05&to=2026-11-01'), today);
    expect(a).toMatchObject({ from: '2026-11-01', to: '2026-11-05' });
    expect(a.notices).toContain('swapped');
    const b = parsePeriod(q('from=2026-11-01&to=2027-05-01'), today);
    expect(b.to).toBe(today);
    expect(b.notices).toContain('future');
    const c = parsePeriod(q('from=2020-01-01&to=2026-11-08'), today);
    expect(c.days).toBe(1100);
    expect(c.notices).toContain('trimmed');
  });
  it('a start in the future becomes a single day today', () => {
    expect(parsePeriod(q('from=2027-01-01&to=2027-01-05'), today)).toMatchObject({ from: today, to: today });
  });
  it('ignores garbage', () => {
    expect(parsePeriod(q('from=abc&to=2026-02-31x'), today).preset).toBe('this_month');
    expect(parsePeriod(q('from=garbage&to=2027-99-99'), today).preset).toBe('this_month');
    expect(parsePeriod(q('from=0000-00-00&to=9999-99-99'), today).preset).toBe('this_month');
    expect(parsePeriod(q('from=2026-02-30&to=2026-04-31'), today).preset).toBe('this_month');
  });
  it('keeps older links working', () => {
    expect(parsePeriod(q('p=last'), today)).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    expect(parsePeriod(q('p=quarter'), today)).toMatchObject({ from: '2026-09-01', to: today });
    expect(parsePeriod(q('p=lastyear'), today)).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
    expect(parsePeriod(q('m=2026-02'), today)).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
  });
  it('can show all time for lists that always did', () => {
    expect(parsePeriod(q(''), today, { fallback: null })).toMatchObject({ open: true });
    expect(parsePeriod(q('from=2026-01-01'), today, { fallback: null })).toMatchObject({ from: '2026-01-01', to: today });
  });
});

describe('previous period', () => {
  it('has the same number of days and ends the day before', () => {
    expect(previousPeriod('2026-11-01', '2026-11-30')).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect(previousPeriod('2026-11-08', '2026-11-08')).toEqual({ from: '2026-11-07', to: '2026-11-07' });
    expect(previousPeriod('2028-03-01', '2028-03-10')).toEqual({ from: '2028-02-20', to: '2028-02-29' });
    for (const [f, t] of [['2026-01-01', '2026-12-31'], ['2026-03-05', '2026-03-05'], ['2024-02-01', '2024-03-01']] as const) {
      const p = previousPeriod(f, t);
      expect(daysBetween(p.from, p.to)).toBe(daysBetween(f, t));
      expect(shiftDay(p.to, 1)).toBe(f);
    }
  });
});

describe('compareValues', () => {
  it('percent change, up and down', () => {
    expect(compareValues(150, 100)).toMatchObject({ kind: 'up', pct: 50, diff: 50, tone: 'good' });
    expect(compareValues(75, 100)).toMatchObject({ kind: 'down', pct: -25, tone: 'bad' });
    expect(compareValues(1, 3)).toMatchObject({ pct: -66.7 });
  });
  it('lower is better flips the tone, not the direction', () => {
    expect(compareValues(10, 20, { lowerIsBetter: true })).toMatchObject({ kind: 'down', tone: 'good' });
    expect(compareValues(30, 20, { lowerIsBetter: true })).toMatchObject({ kind: 'up', tone: 'bad' });
  });
  it('never divides by zero', () => {
    expect(compareValues(5, 0)).toMatchObject({ kind: 'new', pct: null, tone: 'good' });
    expect(compareValues(5, 0, { lowerIsBetter: true })).toMatchObject({ kind: 'new', tone: 'bad' });
    expect(compareValues(0, 0)).toMatchObject({ kind: 'flat', pct: 0 });
    expect(compareValues(0, 40)).toMatchObject({ kind: 'down', pct: -100 });
    expect(compareValues(5, null)).toMatchObject({ kind: 'na', pct: null });
  });
});

describe('chart buckets', () => {
  it('picks a step from the length', () => {
    expect(autoGranularity(7)).toBe('day');
    expect(autoGranularity(31)).toBe('day');
    expect(autoGranularity(32)).toBe('week');
    expect(autoGranularity(180)).toBe('week');
    expect(autoGranularity(181)).toBe('month');
  });
  it('buckets cover the period exactly once', () => {
    for (const g of ['day', 'week', 'month'] as const) {
      const b = bucketsFor('2026-10-20', '2026-12-03', g);
      expect(b[0]!.from).toBe('2026-10-20');
      expect(b.at(-1)!.to).toBe('2026-12-03');
      for (let i = 1; i < b.length; i++) expect(b[i]!.from).toBe(shiftDay(b[i - 1]!.to, 1));
    }
    expect(bucketsFor('2026-10-20', '2026-12-03', 'month').map((x) => x.to)).toEqual(['2026-10-31', '2026-11-30', '2026-12-03']);
  });
  it('sums add up to the total and compare buckets line up', () => {
    const byDay = new Map<string, number>();
    for (let d = '2026-09-01'; d <= '2026-11-30'; d = shiftDay(d, 1)) byDay.set(d, 100);
    const cur = bucketsFor('2026-11-01', '2026-11-30', 'week');
    const prev = shiftBuckets(cur, 30);
    expect(sumBuckets(cur, byDay).reduce((a, b) => a + b, 0)).toBe(3000);
    expect(sumBuckets(prev, byDay).reduce((a, b) => a + b, 0)).toBe(3000);
    expect(prev[0]!.from).toBe('2026-10-02');
    expect(prev).toHaveLength(cur.length);
  });
});
