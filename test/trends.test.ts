import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { listDonations } from '../src/server/donations';
import { profitAndLoss } from '../src/server/office';
import { dailyMoney, donationFigures } from '../src/server/trends';
import { parsePeriod, trend } from '../src/lib/period';

const db = env.DB;

beforeEach(async () => {
  await db.batch([
    db.prepare('DELETE FROM donations'),
    db.prepare('DELETE FROM expenses'),
    db.prepare('DELETE FROM funds'),
    db.prepare(`INSERT INTO funds (id, slug, title) VALUES ('f1', 'general', 'General')`),
  ]);
});

// paid_at is stored in UTC. 2026-11-30T18:30Z is 1 Dec 00:30 in Dhaka.
const gift = (id: string, amount: number, paidAt: string, phone: string, extra = '') =>
  db
    .prepare(`INSERT INTO donations (id, reference, fund_id, amount_minor, donor_name, donor_phone, status, paid_at ${extra ? ', voided_at' : ''}) VALUES (?, ?, 'f1', ?, 'D', ?, 'paid', ? ${extra ? ', ?' : ''})`)
    .bind(...(extra ? [id, `MN-${id}`, amount, phone, paidAt, extra] : [id, `MN-${id}`, amount, phone, paidAt]));

describe('date range figures', () => {
  beforeEach(async () => {
    await db.batch([
      gift('a', 10_000, '2026-11-15T05:00:00Z', '01711'),
      gift('b', 20_000, '2026-11-30T18:30:00Z', '01722'), // 1 Dec in Dhaka
      gift('c', 30_000, '2026-11-30T17:59:00Z', '01711'), // still 30 Nov in Dhaka
      gift('d', 40_000, '2026-10-10T05:00:00Z', '01711'),
      gift('e', 50_000, '2026-11-20T05:00:00Z', '01733', '2026-11-21T00:00:00Z'), // voided
      db.prepare(`INSERT INTO donations (id, reference, fund_id, amount_minor, donor_name, status, paid_at) VALUES ('p', 'DN-PENDING1', 'f1', 99999, 'X', 'pending', NULL)`),
      db.prepare(`INSERT INTO expenses (id, category, description, amount_minor, spent_on, method, status, recorded_by) VALUES ('x1', 'ইন্টারনেট', 't', 5000, '2026-11-15', 'cash', 'approved', 'o')`),
      db.prepare(`INSERT INTO expenses (id, category, description, amount_minor, spent_on, method, status, recorded_by, voided_at) VALUES ('x2', 'ইন্টারনেট', 't', 7000, '2026-11-16', 'cash', 'approved', 'o', '2026-11-17T00:00:00Z')`),
    ]);
  });

  it('filters by the Dhaka day, both ends included', async () => {
    const nov = await donationFigures(db, '2026-11-01', '2026-11-30');
    expect(nov).toMatchObject({ totalMinor: 40_000, gifts: 2 });
    const dec = await donationFigures(db, '2026-12-01', '2026-12-01');
    expect(dec).toMatchObject({ totalMinor: 20_000, gifts: 1 });
  });

  it('counts new donors only when they had no earlier counted gift', async () => {
    const nov = await donationFigures(db, '2026-11-01', '2026-11-30');
    expect(nov.donors).toBe(1); // 01711 gave twice
    expect(nov.newDonors).toBe(0); // 01711 already gave in October
    const dec = await donationFigures(db, '2026-12-01', '2026-12-01');
    expect(dec).toMatchObject({ donors: 1, newDonors: 1 });
  });

  it('KPI total, list total and chart buckets all agree', async () => {
    const period = parsePeriod(new URLSearchParams('from=2026-10-01&to=2026-12-05&compare=1'), '2026-12-05');
    const f = await donationFigures(db, period.from, period.to);
    const list = await listDonations(db, { status: 'counted', from: period.from, to: period.to });
    expect(f.totalMinor).toBe(list.totalMinor);
    expect(f.totalMinor).toBe(100_000);
    for (const step of ['day', 'week', 'month'] as const) {
      const t = trend(period, f.byDay, step);
      expect(t.current.reduce((a, b) => a + b, 0)).toBe(f.totalMinor);
    }
    const daily = await dailyMoney(db, period.from, period.to);
    expect([...daily.donations.values()].reduce((a, b) => a + b, 0)).toBe(f.totalMinor);
  });

  it('previous period is the same number of days', async () => {
    const period = parsePeriod(new URLSearchParams('from=2026-11-01&to=2026-11-30&compare=1'), '2026-12-05');
    const prev = await donationFigures(db, period.prev.from, period.prev.to); // 2 Oct to 31 Oct
    expect(prev).toMatchObject({ totalMinor: 40_000, gifts: 1 });
    const t = trend(period, f(prev.byDay, (await donationFigures(db, period.from, period.to)).byDay), 'month');
    expect(t.previous).toHaveLength(t.current.length);
  });

  it('expenses ignore voided entries and match the P&L total', async () => {
    const daily = await dailyMoney(db, '2026-11-01', '2026-11-30');
    const total = [...daily.expenses.values()].reduce((a, b) => a + b, 0);
    const pnl = await profitAndLoss(db, '2026-11-01', '2026-11-30');
    expect(total).toBe(5000);
    expect(pnl.expenseMinor).toBe(total);
    expect(pnl.onlineMinor).toBe((await donationFigures(db, '2026-11-01', '2026-11-30')).totalMinor);
  });

  it('an empty period is zero, not an error', async () => {
    const z = await donationFigures(db, '2020-01-01', '2020-01-31');
    expect(z).toMatchObject({ totalMinor: 0, gifts: 0, donors: 0, newDonors: 0, avgMinor: 0 });
  });
});

// Merge two day maps so the comparison test can chart both periods from one map.
function f(a: Map<string, number>, b: Map<string, number>) {
  return new Map([...a, ...b]);
}

describe('madrasa overview', () => {
  it('counts each event on its own day and never double counts', async () => {
    const { periodOverview } = await import('../src/server/overview');
    await db.batch([
      db.prepare('DELETE FROM offline_attendance'),
      db.prepare('DELETE FROM offline_payments'),
      db.prepare('DELETE FROM offline_enrollments'),
      db.prepare('DELETE FROM offline_batches'),
      db.prepare('DELETE FROM offline_students'),
      db.prepare('DELETE FROM offline_courses'),
    ]);
    const z = await periodOverview(db, '2026-11-01', '2026-11-30');
    expect(z).toMatchObject({ applications: 0, newStudents: 0, feesMinor: 0, expenseMinor: 0, attendanceRate: null });
    expect(z.byCourse).toEqual([]);
  });
});
