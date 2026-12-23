import { log } from './admin';
import { HIFZ_COURSE_IDS, summarize, type WeekSummary } from './sabak';
import type { Settings } from './settings';
import { isYmd } from '../lib/offline';

// Hifz results (হিফজের ফলাফল) and the yearly report (বাৎসরিক রিপোর্ট), from
// the madrasa's printed hifz report book. Nothing new is entered for results:
// the office keeps using the exams it already has, one exam per subject
// (হিফজ, তাজবীদ, মাসায়েল) under one name such as "১ম সাময়িক পরীক্ষা". Exams
// with the same name in a hifz class make one term. Only published marks count.
// The division (তাকদীর) comes from the percent of the term's total marks,
// with the limits set in the office rules.

const HIFZ_IN = HIFZ_COURSE_IDS.map((id) => `'${id}'`).join(',');

export const DIVISIONS = ['mumtaz', 'jayyidJiddan', 'jayyid', 'maqbul', 'rasib'] as const;
export type Division = (typeof DIVISIONS)[number];
export const DIVISION_BN: Record<Division, { name: string; arabic: string; plain: string }> = {
  mumtaz: { name: 'মুমতাজ', arabic: 'ممتاز', plain: 'স্টার মার্ক' },
  jayyidJiddan: { name: 'জায়্যিদ জিদ্দান', arabic: 'جيد جدا', plain: '১ম বিভাগ' },
  jayyid: { name: 'জায়্যিদ', arabic: 'جيد', plain: '২য় বিভাগ' },
  maqbul: { name: 'মাকবুল', arabic: 'مقبول', plain: 'পাশ' },
  rasib: { name: 'রাসিব', arabic: 'راسب', plain: 'অকৃতকার্য' },
};

export type DivisionLimits = Pick<Settings, 'hifzMumtaz' | 'hifzJayyidJiddan' | 'hifzJayyid' | 'hifzMaqbul'>;

/** The division for marks out of a total. Exactly on a limit counts for that division. */
export function divisionOf(obtained: number, max: number, l: DivisionLimits): Division {
  if (max <= 0) return 'rasib';
  // Compare in whole numbers: obtained / max >= limit / 100.
  const at = (limit: number) => obtained * 100 >= limit * max;
  if (at(l.hifzMumtaz)) return 'mumtaz';
  if (at(l.hifzJayyidJiddan)) return 'jayyidJiddan';
  if (at(l.hifzJayyid)) return 'jayyid';
  if (at(l.hifzMaqbul)) return 'maqbul';
  return 'rasib';
}

/** Subjects in the order of the paper form; others follow by name. */
const SUBJECT_ORDER = ['হিফজ', 'তাজবীদ', 'মাসায়েল'];
const subjectRank = (s: string) => {
  const i = SUBJECT_ORDER.findIndex((x) => s.includes(x));
  return i === -1 ? SUBJECT_ORDER.length : i;
};

export type TermSubject = { examId: string; subject: string; maxMarks: number; passMarks: number; obtained: number | null; attendance: 'present' | 'absent'; examDate: string };
export type TermResult = {
  title: string;
  batchName: string;
  roll: string;
  firstDate: string;
  lastDate: string;
  subjects: TermSubject[];
  obtained: number;
  maxMarks: number;
  /** Whole percent, rounded down, for showing only. */
  percent: number;
  division: Division;
};

type MarkRow = TermSubject & { title: string; batchName: string; roll: string };

/** Pure: groups a student's published subject marks into terms. Absent counts as 0 in the total. */
export function groupTerms(rows: readonly MarkRow[], limits: DivisionLimits): TermResult[] {
  const by = new Map<string, MarkRow[]>();
  for (const r of rows) {
    const key = `${r.batchName}\u0000${r.title.trim()}`;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.values()]
    .map((list) => {
      const subjects = [...list].sort((a, b) => subjectRank(a.subject) - subjectRank(b.subject) || a.subject.localeCompare(b.subject));
      const obtained = subjects.reduce((a, s) => a + (s.obtained ?? 0), 0);
      const maxMarks = subjects.reduce((a, s) => a + s.maxMarks, 0);
      const dates = subjects.map((s) => s.examDate).sort();
      return {
        title: list[0]!.title.trim(),
        batchName: list[0]!.batchName,
        roll: list[0]!.roll,
        firstDate: dates[0]!,
        lastDate: dates[dates.length - 1]!,
        subjects: subjects.map(({ examId, subject, maxMarks: m, passMarks, obtained: o, attendance, examDate }) => ({ examId, subject, maxMarks: m, passMarks, obtained: o, attendance, examDate })),
        obtained,
        maxMarks,
        percent: maxMarks ? Math.floor((obtained * 100) / maxMarks) : 0,
        division: divisionOf(obtained, maxMarks, limits),
      };
    })
    .sort((a, b) => a.lastDate.localeCompare(b.lastDate) || a.title.localeCompare(b.title));
}

/** A student's published hifz terms with exams between two days. */
export async function hifzTerms(db: D1Database, studentId: string, from: string, to: string, limits: DivisionLimits): Promise<TermResult[]> {
  const { results } = await db
    .prepare(
      `SELECT x.id AS examId, x.title, x.subject, x.exam_date AS examDate, b.name AS batchName, e.roll,
          m.obtained, m.attendance, p.max_marks AS maxMarks, p.pass_marks AS passMarks
        FROM assessment_marks m
        JOIN assessment_policies p ON p.exam_id = m.exam_id AND p.status = 'published'
        JOIN offline_exams x ON x.id = p.exam_id AND x.status = 'scheduled'
        JOIN offline_batches b ON b.id = x.batch_id AND b.course_id IN (${HIFZ_IN})
        JOIN offline_enrollments e ON e.id = m.enrollment_id
        WHERE e.student_id = ? AND x.exam_date BETWEEN ? AND ?
        ORDER BY x.exam_date, x.title LIMIT 300`,
    )
    .bind(studentId, from, to)
    .all<MarkRow>();
  return groupTerms(results, limits);
}

// ---- The year ------------------------------------------------------------------

export type HifzYear = { key: string; label: string; from: string; to: string };

/** The years to choose from: the academic sessions, or calendar years when there are none. */
export async function hifzYears(db: D1Database, today: string): Promise<HifzYear[]> {
  const { results } = await db
    .prepare(`SELECT id, name, starts_on AS startsOn, ends_on AS endsOn FROM academic_sessions WHERE status <> 'planned' OR starts_on <= ? ORDER BY starts_on DESC LIMIT 20`)
    .bind(today)
    .all<{ id: string; name: string; startsOn: string; endsOn: string }>();
  if (results.length) return results.map((s) => ({ key: s.id, label: s.name, from: s.startsOn, to: s.endsOn }));
  const y = Number(today.slice(0, 4));
  return [y, y - 1, y - 2].map((n) => ({ key: String(n), label: `${n}`, from: `${n}-01-01`, to: `${n}-12-31` }));
}

/** The chosen year, else the one that holds today, else the latest. */
export function pickYear(years: readonly HifzYear[], key: string | null, today: string): HifzYear | null {
  return years.find((y) => y.key === key) ?? years.find((y) => y.from <= today && today <= y.to) ?? years[0] ?? null;
}

export type YearPeriod = { label: string; from: string; to: string; sabakPages: number; sabakParas: number[]; amukhtaPages: number; amukhtaParas: number[] };
export type YearReport = {
  periods: YearPeriod[];
  total: WeekSummary;
  shabina: string[];
  assessment: string;
  assessedBy: string;
  assessedAt: string | null;
};

type LessonRow = Parameters<typeof summarize>[0][number] & { day: string };

/**
 * Pure: splits the year's days at each term's last exam day, as the paper's
 * "after the 1st term exam, after the 2nd, after the annual" rows. Days after
 * the last exam make a last row only when there are any.
 */
export function yearPeriods(lessons: readonly LessonRow[], terms: readonly { title: string; lastDate: string }[], from: string, to: string): YearPeriod[] {
  const cuts = [...new Set(terms.map((t) => t.lastDate))].filter((d) => d >= from && d <= to).sort();
  const bounds: { label: string; from: string; to: string }[] = [];
  let start = from;
  for (const cut of cuts) {
    const title = terms.filter((t) => t.lastDate === cut).map((t) => t.title).join(', ');
    bounds.push({ label: `${title} পর্যন্ত`, from: start, to: cut });
    start = nextDay(cut);
  }
  const after = lessons.some((l) => l.day >= start && l.day <= to);
  if (start <= to && (after || !cuts.length)) bounds.push({ label: cuts.length ? 'শেষ পরীক্ষার পরে' : 'পুরো বছর', from: start, to });
  return bounds.map((b) => {
    const s = summarize(lessons.filter((l) => l.day >= b.from && l.day <= b.to));
    return { ...b, sabakPages: s.sabakPages, sabakParas: s.sabakParas, amukhtaPages: s.amukhtaAmount, amukhtaParas: s.amukhtaParas };
  });
}
const nextDay = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The year's note is kept with the monthly notes, under "year:<from>:<to>". */
const yearKey = (y: Pick<HifzYear, 'from' | 'to'>) => `year:${y.from}:${y.to}`;

export async function hifzYearReport(db: D1Database, studentId: string, year: HifzYear, terms: readonly TermResult[]): Promise<YearReport> {
  const [lessons, weeks, note] = await db.batch([
    db
      .prepare(
        `SELECT day, status, note, sabak_para AS sabakPara, sabak_from AS sabakFrom, sabak_to AS sabakTo, sat_para AS satPara, sat_from AS satFrom, sat_to AS satTo,
           sat_amount AS satAmount, sat_mistakes AS satMistakes, amukhta_para AS amukhtaPara, amukhta_from AS amukhtaFrom, amukhta_to AS amukhtaTo,
           amukhta_amount AS amukhtaAmount, amukhta_mistakes AS amukhtaMistakes, tilawat_from AS tilawatFrom, tilawat_to AS tilawatTo
         FROM hifz_lessons WHERE student_id = ? AND day BETWEEN ? AND ? ORDER BY day`,
      )
      .bind(studentId, year.from, year.to),
    db.prepare(`SELECT shabina FROM hifz_weeks WHERE student_id = ? AND week_start BETWEEN ? AND ? AND shabina <> '' ORDER BY week_start`).bind(studentId, year.from, year.to),
    db.prepare('SELECT assessment, updated_by_name AS assessedBy, updated_at AS assessedAt FROM hifz_months WHERE student_id = ? AND month = ?').bind(studentId, yearKey(year)),
  ]);
  const rows = (lessons?.results ?? []) as LessonRow[];
  const n = (note?.results?.[0] ?? null) as { assessment: string; assessedBy: string; assessedAt: string } | null;
  return {
    periods: yearPeriods(rows, terms, year.from, year.to),
    total: summarize(rows),
    shabina: ((weeks?.results ?? []) as { shabina: string }[]).map((w) => w.shabina),
    assessment: n?.assessment ?? '',
    assessedBy: n?.assessedBy ?? '',
    assessedAt: n?.assessedAt ?? null,
  };
}

/** The class teacher's yearly assessment. Empty clears it. */
export async function saveHifzYearNote(db: D1Database, actor: { email: string; name: string }, studentId: string, year: HifzYear, assessment: string): Promise<boolean> {
  if (!isYmd(year.from) || !isYmd(year.to)) return false;
  const a = assessment.replace(/\r\n/g, '\n').trim().slice(0, 2000);
  const key = yearKey(year);
  if (!a) await db.prepare('DELETE FROM hifz_months WHERE student_id = ? AND month = ?').bind(studentId, key).run();
  else
    await db
      .prepare(
        `INSERT INTO hifz_months (student_id, month, assessment, updated_by, updated_by_name) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (student_id, month) DO UPDATE SET assessment = excluded.assessment, updated_by = excluded.updated_by,
           updated_by_name = excluded.updated_by_name, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .bind(studentId, key, a, actor.email, actor.name.slice(0, 80))
      .run();
  await log(db, actor.email, 'sabak.year', `offline_student:${studentId}`, { year: key, length: a.length });
  return true;
}


/** Everything the results page needs for one student and year. */
export async function hifzYearPage(db: D1Database, studentId: string, yearKeyAsked: string | null, today: string, limits: DivisionLimits) {
  const years = await hifzYears(db, today);
  const year = pickYear(years, yearKeyAsked, today);
  if (!year) return null;
  const terms = await hifzTerms(db, studentId, year.from, year.to, limits);
  const report = await hifzYearReport(db, studentId, year, terms);
  return { years, year, terms, report };
}
