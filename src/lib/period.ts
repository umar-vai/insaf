/**
 * The one place that decides what a reporting period is.
 *
 * A period is two Dhaka calendar days, both included ("2026-11-01" to
 * "2026-11-30"). Every admin page reads its period through `parsePeriod`, so
 * presets, limits, legacy links and the "previous period" are the same
 * everywhere. Nothing here depends on the server's own timezone: days are
 * plain "YYYY-MM-DD" strings and the arithmetic is done in UTC.
 */

export const MAX_PERIOD_DAYS = 1100;

/** A real calendar day: "2026-02-30" is refused, which a plain Date.parse would let through. */
export const isDay = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

export const shiftDay = (day: string, amount: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + amount * 86_400_000).toISOString().slice(0, 10);

/** "2026-11" moved by whole months. */
export function shiftMonth(month: string, amount: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + amount;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Last calendar day of "2026-02" (28 or 29). */
export const lastDayOf = (month: string): string => shiftDay(`${shiftMonth(month, 1)}-01`, -1);

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The week starts on Saturday, as in Bangladesh. */
export const weekStart = (day: string): string => shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 1) % 7));

export type Preset = { key: string; label: string; from: string; to: string };

export function datePresets(today: string): Preset[] {
  const month = today.slice(0, 7);
  const prev = shiftMonth(month, -1);
  const ws = weekStart(today);
  const y = Number(today.slice(0, 4));
  const last = (n: number): Preset => ({ key: `last_${n}`, label: `গত ${bn(n)} দিন`, from: shiftDay(today, 1 - n), to: today });
  return [
    { key: 'today', label: 'আজ', from: today, to: today },
    { key: 'yesterday', label: 'গতকাল', from: shiftDay(today, -1), to: shiftDay(today, -1) },
    { key: 'today_yesterday', label: 'আজ ও গতকাল', from: shiftDay(today, -1), to: today },
    last(7),
    last(14),
    last(28),
    last(30),
    last(90),
    last(365),
    last(730),
    { key: 'this_week', label: 'এই সপ্তাহ', from: ws, to: today },
    { key: 'last_week', label: 'গত সপ্তাহ', from: shiftDay(ws, -7), to: shiftDay(ws, -1) },
    { key: 'this_month', label: 'এই মাস', from: `${month}-01`, to: today },
    { key: 'last_month', label: 'গত মাস', from: `${prev}-01`, to: lastDayOf(prev) },
    { key: 'this_year', label: 'এই বছর', from: `${y}-01-01`, to: today },
    { key: 'last_year', label: 'গত বছর', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

const bn = (n: number) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!);

/** Links made before the shared picker: ?p=month|last|quarter|year|lastyear. */
const LEGACY: Record<string, string> = { month: 'this_month', last: 'last_month', year: 'this_year', lastyear: 'last_year' };

export type PeriodOptions = {
  /** A preset key used when the URL names no dates. `null` means "all time" (no range). */
  fallback?: string | null;
  maxDays?: number;
  /** Reports that look forward (plans, due dates) may pass true. */
  allowFuture?: boolean;
};

export type Period = {
  from: string;
  to: string;
  days: number;
  /** Key of the matching quick range, or '' for a custom one. */
  preset: string;
  label: string;
  compare: boolean;
  /** The immediately preceding period of the same length. */
  prev: { from: string; to: string };
  /** What the server changed: reversed, future, too long. */
  notices: ('swapped' | 'future' | 'trimmed')[];
};

/** All-time view: used only by lists that have always shown everything. */
export type OpenPeriod = { open: true; compare: false; preset: ''; label: string; notices: [] };

export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const days = daysBetween(from, to);
  return { from: shiftDay(from, -days), to: shiftDay(from, -1) };
}

/** `p` keys: new preset keys, the older short ones, and `quarter` (last three months). */
function presetFor(key: string, today: string): Preset | undefined {
  const all = datePresets(today);
  const k = LEGACY[key] ?? key;
  if (k === 'quarter') return { key: 'quarter', label: 'শেষ ৩ মাস', from: `${shiftMonth(today.slice(0, 7), -2)}-01`, to: today };
  return all.find((p) => p.key === k);
}

export function parsePeriod(params: URLSearchParams, today: string, opts: PeriodOptions & { fallback: null }): Period | OpenPeriod;
export function parsePeriod(params: URLSearchParams, today: string, opts?: PeriodOptions): Period;
export function parsePeriod(params: URLSearchParams, today: string, opts: PeriodOptions = {}): Period | OpenPeriod {
  const maxDays = opts.maxDays ?? MAX_PERIOD_DAYS;
  const fallback = opts.fallback === undefined ? 'this_month' : opts.fallback;
  const notices: Period['notices'] = [];
  const f = params.get('from') ?? '';
  const t = params.get('to') ?? '';
  const m = params.get('m') ?? '';
  const named = params.get('p') ?? '';
  let from = '';
  let to = '';

  if (isDay(f) || isDay(t)) {
    to = isDay(t) ? t : today;
    from = isDay(f) ? f : shiftDay(to, 1 - maxDays);
  } else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) {
    from = `${m}-01`;
    to = lastDayOf(m);
  } else if (presetFor(named, today)) {
    const p = presetFor(named, today)!;
    from = p.from;
    to = p.to;
  } else if (fallback === null) {
    return { open: true, compare: false, preset: '', label: 'সব সময়', notices: [] };
  } else {
    const p = presetFor(fallback, today) ?? presetFor('this_month', today)!;
    from = p.from;
    to = p.to;
  }

  if (from > to) {
    [from, to] = [to, from];
    notices.push('swapped');
  }
  if (!opts.allowFuture && to > today) {
    to = today;
    notices.push('future');
    if (from > to) from = to;
  }
  if (daysBetween(from, to) > maxDays) {
    from = shiftDay(to, 1 - maxDays);
    notices.push('trimmed');
  }
  const match = datePresets(today).find((p) => p.from === from && p.to === to) ?? presetFor(named, today);
  const preset = match && match.from === from && match.to === to ? match.key : '';
  return {
    from,
    to,
    days: daysBetween(from, to),
    preset,
    label: match && preset ? match.label : '',
    compare: params.get('compare') === '1',
    prev: previousPeriod(from, to),
    notices,
  };
}

export const isOpen = (p: Period | OpenPeriod): p is OpenPeriod => 'open' in p;

/** Params the picker owns. Everything else in the URL belongs to the page's own filters. */
export const PERIOD_PARAMS = ['from', 'to', 'compare', 'p', 'm', 'before', 'page'] as const;

/** The query string of the current period, for links to detail pages, exports and back. */
export function periodQuery(p: Period | OpenPeriod): string {
  if (isOpen(p)) return '';
  return `from=${p.from}&to=${p.to}${p.compare ? '&compare=1' : ''}`;
}

// ---- Comparing two periods ------------------------------------------------------------------

export type Change = {
  /** new: nothing before, something now. na: no earlier figure to compare with. */
  kind: 'up' | 'down' | 'flat' | 'new' | 'na';
  /** Whole percent to one decimal, null when it would mean dividing by zero. */
  pct: number | null;
  /** current minus previous: poisha, a count, or percentage points. */
  diff: number;
  /** Whether the move is good, taking "lower is better" into account. */
  tone: 'good' | 'bad' | 'neutral';
};

export function compareValues(current: number, previous: number | null | undefined, opts: { lowerIsBetter?: boolean } = {}): Change {
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return { kind: 'na', pct: null, diff: 0, tone: 'neutral' };
  const diff = current - previous;
  if (diff === 0) return { kind: 'flat', pct: 0, diff: 0, tone: 'neutral' };
  const up = diff > 0;
  const good = opts.lowerIsBetter ? !up : up;
  if (previous === 0) return { kind: 'new', pct: null, diff, tone: good ? 'good' : 'bad' };
  return { kind: up ? 'up' : 'down', pct: Math.round((diff / Math.abs(previous)) * 1000) / 10, diff, tone: good ? 'good' : 'bad' };
}

// ---- Chart steps ------------------------------------------------------------------------------

export type Granularity = 'day' | 'week' | 'month';

export const autoGranularity = (days: number): Granularity => (days <= 31 ? 'day' : days <= 180 ? 'week' : 'month');

export type Bucket = { from: string; to: string };

/** Whole days, Saturday to Friday weeks, or calendar months, cut off at the period's own ends. */
export function bucketsFor(from: string, to: string, g: Granularity): Bucket[] {
  const out: Bucket[] = [];
  let start = from;
  while (start <= to) {
    let end: string;
    if (g === 'day') end = start;
    else if (g === 'week') end = shiftDay(weekStart(start), 6);
    else end = lastDayOf(start.slice(0, 7));
    if (end > to) end = to;
    out.push({ from: start, to: end });
    start = shiftDay(end, 1);
  }
  return out;
}

/** The same buckets moved back by a whole period, so bucket i lines up with bucket i. */
export const shiftBuckets = (b: Bucket[], days: number): Bucket[] => b.map((x) => ({ from: shiftDay(x.from, -days), to: shiftDay(x.to, -days) }));

/** Adds up a day to amount map inside each bucket. */
export function sumBuckets(b: Bucket[], byDay: ReadonlyMap<string, number>): number[] {
  const days = [...byDay.entries()];
  return b.map((x) => days.reduce((a, [d, v]) => (d >= x.from && d <= x.to ? a + v : a), 0));
}

export function bucketLabel(b: Bucket, g: Granularity): string {
  const dm = (d: string) => `${bn(Number(d.slice(8)))}/${bn(Number(d.slice(5, 7)))}`;
  if (g === 'month') return `${bn(Number(b.from.slice(5, 7)))}/${bn(Number(b.from.slice(2, 4)))}`;
  return g === 'day' || b.from === b.to ? dm(b.from) : `${dm(b.from)}`;
}

export type Trend = { granularity: Granularity; labels: string[]; current: number[]; previous: number[] | null; buckets: Bucket[] };

/** One series for a chart: the period's buckets, and (when comparing) the matching buckets one period earlier. */
export function trend(p: Period, byDay: ReadonlyMap<string, number>, wanted: Granularity | null = null): Trend {
  const granularity = wanted ?? autoGranularity(p.days);
  const buckets = bucketsFor(p.from, p.to, granularity);
  return {
    granularity,
    labels: buckets.map((b) => bucketLabel(b, granularity)),
    current: sumBuckets(buckets, byDay),
    previous: p.compare ? sumBuckets(shiftBuckets(buckets, p.days), byDay) : null,
    buckets,
  };
}

export const parseGranularity = (v: string | null): Granularity | null => (v === 'day' || v === 'week' || v === 'month' ? v : null);
