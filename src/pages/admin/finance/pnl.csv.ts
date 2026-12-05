import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { profitAndLoss } from '../../../server/office';
import { todayDhaka, toCsv } from '../../../lib/offline';
import { parsePeriod } from '../../../lib/period';

// Income and expense statement for a date range (?from=&to=), for Excel.
export const GET: APIRoute = async ({ url }) => {
  const today = todayDhaka();
  const { from, to } = parsePeriod(url.searchParams, today);
  const r = await profitAndLoss(env.DB, from, to);
  const tk = (minor: number) => minor / 100;
  const income = r.onlineMinor + r.offlineMinor;
  const rows: unknown[][] = [
    ['Madrasatul Insaf income and expense statement', `${from} to ${to}`],
    [],
    ['INCOME', 'Amount (Tk)'],
    ['Online course sales', tk(r.onlineMinor)],
    ...r.onlineByCourse.map((c) => [`  ${c.label}`, tk(c.totalMinor)]),
    ['Offline course fees', tk(r.offlineMinor)],
    ...r.offlineByCourse.map((c) => [`  ${c.label}`, tk(c.totalMinor)]),
    ['Total income', tk(income)],
    [],
    ['EXPENSES', ''],
    ...r.expensesByCategory.map((c) => [`  ${c.label}`, tk(c.totalMinor)]),
    ['Total expenses', tk(r.expenseMinor)],
    [],
    ['NET PROFIT', tk(income - r.expenseMinor)],
  ];
  return new Response(toCsv(rows), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="income-expense-${from}-to-${to}.csv"` },
  });
};
