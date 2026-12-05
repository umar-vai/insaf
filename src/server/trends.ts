/**
 * Date range figures for the admin dashboards. Every query filters by the
 * Dhaka calendar day first (both ends included), then adds up, so totals,
 * charts and tables of the same page agree. The day used is the day the money
 * counts: when a gift was paid, when a fee was received, when an expense was
 * spent. Voided and unapproved entries never count, as everywhere else.
 */
import { COUNTED, DONOR_KEY } from './donations';

const DONATION_DAY = `substr(datetime(d.paid_at, '+6 hours'), 1, 10)`;

type DayRow = { day: string; v: number };
const toMap = (rows: DayRow[]) => new Map(rows.map((r) => [r.day, r.v]));

/** Money per Dhaka day: counted donations, fee receipts, approved expenses. */
export async function dailyMoney(db: D1Database, from: string, to: string) {
  const [gifts, fees, spent] = await db.batch([
    db.prepare(`SELECT ${DONATION_DAY} AS day, sum(d.amount_minor) AS v FROM donations d WHERE ${COUNTED} AND ${DONATION_DAY} BETWEEN ?1 AND ?2 GROUP BY day`).bind(from, to),
    db.prepare(`SELECT paid_on AS day, sum(amount_minor) AS v FROM offline_payments WHERE voided_at IS NULL AND paid_on BETWEEN ?1 AND ?2 GROUP BY day`).bind(from, to),
    db.prepare(`SELECT spent_on AS day, sum(amount_minor) AS v FROM expenses WHERE voided_at IS NULL AND status = 'approved' AND spent_on BETWEEN ?1 AND ?2 GROUP BY day`).bind(from, to),
  ]);
  return {
    donations: toMap(gifts!.results as DayRow[]),
    fees: toMap(fees!.results as DayRow[]),
    expenses: toMap(spent!.results as DayRow[]),
  };
}

export type DonationFigures = { totalMinor: number; gifts: number; donors: number; newDonors: number; avgMinor: number; byDay: Map<string, number>; giftsByDay: Map<string, number> };

/** Counted gifts inside a period, with new donors (no earlier counted gift) and a per day series. */
export async function donationFigures(db: D1Database, from: string, to: string): Promise<DonationFigures> {
  const [sum, days] = await db.batch([
    db
      .prepare(
        `SELECT coalesce(sum(d.amount_minor), 0) AS totalMinor, count(*) AS gifts, count(DISTINCT ${DONOR_KEY}) AS donors,
           count(DISTINCT CASE WHEN NOT EXISTS (
             SELECT 1 FROM donations e WHERE e.status = 'paid' AND e.voided_at IS NULL
               AND (CASE WHEN e.donor_phone <> '' THEN e.donor_phone ELSE lower(e.donor_name) END) = (${DONOR_KEY})
               AND substr(datetime(e.paid_at, '+6 hours'), 1, 10) < ?1
           ) THEN ${DONOR_KEY} END) AS newDonors
         FROM donations d WHERE ${COUNTED} AND ${DONATION_DAY} BETWEEN ?1 AND ?2`,
      )
      .bind(from, to),
    db.prepare(`SELECT ${DONATION_DAY} AS day, sum(d.amount_minor) AS v, count(*) AS n FROM donations d WHERE ${COUNTED} AND ${DONATION_DAY} BETWEEN ?1 AND ?2 GROUP BY day`).bind(from, to),
  ]);
  const s = sum!.results[0] as { totalMinor: number; gifts: number; donors: number; newDonors: number };
  const rows = days!.results as { day: string; v: number; n: number }[];
  return {
    ...s,
    avgMinor: s.gifts ? Math.round(s.totalMinor / s.gifts) : 0,
    byDay: new Map(rows.map((r) => [r.day, r.v])),
    giftsByDay: new Map(rows.map((r) => [r.day, r.n])),
  };
}

/** Counted money by where the donor came from, inside a period. */
export async function donationsBySource(db: D1Database, from: string, to: string) {
  const { results } = await db
    .prepare(
      `SELECT CASE WHEN d.utm_source = '' THEN (CASE WHEN d.gateway = 'manual' THEN 'office' ELSE 'direct' END) ELSE d.utm_source END AS source,
         d.utm_campaign AS campaign, count(*) AS gifts, sum(d.amount_minor) AS minor
       FROM donations d WHERE ${COUNTED} AND ${DONATION_DAY} BETWEEN ?1 AND ?2 GROUP BY source, campaign ORDER BY minor DESC LIMIT 50`,
    )
    .bind(from, to)
    .all<{ source: string; campaign: string; gifts: number; minor: number }>();
  return results;
}

/** Counted money by fund, inside a period. */
export async function donationsByFund(db: D1Database, from: string, to: string) {
  const { results } = await db
    .prepare(
      `SELECT f.id AS id, f.title AS title, count(*) AS gifts, sum(d.amount_minor) AS minor
       FROM donations d JOIN funds f ON f.id = d.fund_id WHERE ${COUNTED} AND ${DONATION_DAY} BETWEEN ?1 AND ?2 GROUP BY f.id ORDER BY minor DESC`,
    )
    .bind(from, to)
    .all<{ id: string; title: string; gifts: number; minor: number }>();
  return results;
}
