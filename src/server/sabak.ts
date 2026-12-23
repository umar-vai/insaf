import { log } from './admin';
import { roster, teaches } from './office';
import { EFFECTIVE_BATCH, marks, newId, wholeNumber, type Result } from './ops-util';
import { addDays, isYmd, weekday, type AttendanceStatus } from '../lib/offline';

// Hifz sabak book (সবক আদায়), the madrasa's printed weekly form kept online.
// Every day the class teacher writes, for each hifz student: sabak (para and
// pages), sat sabak and amukhta (para, pages, amount, mistakes), the daily
// tilawat (paras), or that the student was absent, sick or on leave. Weeks run
// Saturday to Friday, as on the paper. Weekly totals are added up from the
// days; only the shabina paras are written by the teacher once a week.
// Guardians see the same book, read only, in the portal.

/** The departments that keep a sabak book: hifz and hifz revision (migration 0007). */
export const HIFZ_COURSE_IDS = ['dept_hifz', 'dept_revision'] as const;
const HIFZ_IN = HIFZ_COURSE_IDS.map((id) => `'${id}'`).join(',');

export const SABAK_STATUS = ['read', 'absent', 'sick', 'leave'] as const;
export type SabakStatus = (typeof SABAK_STATUS)[number];
export const SABAK_STATUS_BN: Record<SabakStatus, string> = { read: 'পড়েছে', absent: 'অনুপস্থিত', sick: 'অসুস্থ', leave: 'ছুটি' };

/** The numbers on one day's line, in the order of the paper form, with their allowed range. */
export const SABAK_NUMBERS = {
  sabakPara: [1, 30],
  sabakFrom: [1, 40],
  sabakTo: [1, 40],
  satPara: [1, 30],
  satFrom: [1, 40],
  satTo: [1, 40],
  satAmount: [0, 999],
  satMistakes: [0, 999],
  amukhtaPara: [1, 30],
  amukhtaFrom: [1, 40],
  amukhtaTo: [1, 40],
  amukhtaAmount: [0, 999],
  amukhtaMistakes: [0, 999],
  tilawatFrom: [1, 30],
  tilawatTo: [1, 30],
} as const satisfies Record<string, readonly [number, number]>;
export type SabakNumber = keyof typeof SABAK_NUMBERS;
const NUMBER_KEYS = Object.keys(SABAK_NUMBERS) as SabakNumber[];
const COLUMN: Record<SabakNumber, string> = {
  sabakPara: 'sabak_para',
  sabakFrom: 'sabak_from',
  sabakTo: 'sabak_to',
  satPara: 'sat_para',
  satFrom: 'sat_from',
  satTo: 'sat_to',
  satAmount: 'sat_amount',
  satMistakes: 'sat_mistakes',
  amukhtaPara: 'amukhta_para',
  amukhtaFrom: 'amukhta_from',
  amukhtaTo: 'amukhta_to',
  amukhtaAmount: 'amukhta_amount',
  amukhtaMistakes: 'amukhta_mistakes',
  tilawatFrom: 'tilawat_from',
  tilawatTo: 'tilawat_to',
};

export type SabakEntry = { status: SabakStatus; note: string } & Record<SabakNumber, number | null>;
export type SabakLesson = SabakEntry & { studentId: string; enrollmentId: string; batchId: string; day: string; markedByName: string; updatedAt: string };

const LESSON_SELECT = `SELECT l.student_id AS studentId, l.enrollment_id AS enrollmentId, l.batch_id AS batchId, l.day, l.status, l.note,
  ${NUMBER_KEYS.map((k) => `l.${COLUMN[k]} AS ${k}`).join(', ')}, l.marked_by_name AS markedByName, l.updated_at AS updatedAt FROM hifz_lessons l`;

/** Pages (or paras) from a to b, both included; a single page when b is empty. */
export const span = (from: number | null, to: number | null) => (from ? Math.max((to ?? from) - from + 1, 0) : 0);

/**
 * Reads one student's line of the day's sheet. Nothing written gives null
 * (the line is left empty, or cleared if it was saved before). Numbers may be
 * typed in Bangla. Not read (absent, sick, leave) keeps only the note.
 */
export function parseSabakEntry(get: (key: string) => unknown): Result<SabakEntry | null> {
  const rawStatus = String(get('status') ?? '').trim();
  const note = String(get('note') ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const nums = {} as Record<SabakNumber, number | null>;
  for (const k of NUMBER_KEYS) {
    const raw = String(get(k) ?? '').trim();
    if (!raw) {
      nums[k] = null;
      continue;
    }
    const n = wholeNumber(raw);
    const [min, max] = SABAK_NUMBERS[k];
    if (n === null || n < min || n > max) return { ok: false, error: k };
    nums[k] = n;
  }
  const anyNumber = NUMBER_KEYS.some((k) => nums[k] !== null);
  if (rawStatus && !(SABAK_STATUS as readonly string[]).includes(rawStatus)) return { ok: false, error: 'status' };
  if (!rawStatus && !anyNumber && !note) return { ok: true, value: null };
  const status = (rawStatus || 'read') as SabakStatus;
  if (status !== 'read') {
    for (const k of NUMBER_KEYS) nums[k] = null;
    return { ok: true, value: { status, note, ...nums } };
  }
  for (const part of ['sabak', 'sat', 'amukhta'] as const) {
    const from = nums[`${part}From`];
    const to = nums[`${part}To`];
    if (to !== null && from === null) return { ok: false, error: `${part}From` };
    if (from !== null && to !== null && to < from) return { ok: false, error: `${part}To` };
    // Pages without the para mean nothing on the paper either.
    if (from !== null && nums[`${part}Para`] === null) return { ok: false, error: `${part}Para` };
  }
  if (nums.tilawatTo !== null && nums.tilawatFrom === null) return { ok: false, error: 'tilawatFrom' };
  if (nums.tilawatFrom !== null && nums.tilawatTo !== null && nums.tilawatTo < nums.tilawatFrom) return { ok: false, error: 'tilawatTo' };
  // The amount is the pages heard unless the teacher wrote another number.
  if (nums.satAmount === null && nums.satFrom !== null) nums.satAmount = span(nums.satFrom, nums.satTo);
  if (nums.amukhtaAmount === null && nums.amukhtaFrom !== null) nums.amukhtaAmount = span(nums.amukhtaFrom, nums.amukhtaTo);
  return { ok: true, value: { status, note, ...nums } };
}

/** The Saturday that starts the week of this day (weeks run Saturday to Friday). */
export const weekStartOf = (ymd: string) => addDays(ymd, -((weekday(ymd) + 1) % 7));

/** The Saturdays of the weeks that touch this month ("2026-11"), as the paper's 1st to 5th week. */
export function monthWeekStarts(month: string): string[] {
  const first = `${month}-01`;
  const last = addDays(addDays(`${month}-28`, 4).slice(0, 7) + '-01', -1);
  const out: string[] = [];
  for (let s = weekStartOf(first); s <= last; s = addDays(s, 7)) out.push(s);
  return out;
}

export type WeekSummary = {
  readDays: number;
  absent: number;
  sick: number;
  leave: number;
  sabakPages: number;
  satAmount: number;
  satMistakes: number;
  amukhtaAmount: number;
  amukhtaMistakes: number;
  /** Mistakes (লোকমা) in sat sabak and amukhta together. */
  lokma: number;
  /** The paras heard in sabak, sat sabak and amukhta, in order. */
  paras: number[];
  /** The paras of the new sabak, and of amukhta, in order. */
  sabakParas: number[];
  amukhtaParas: number[];
  tilawatParas: number;
};

/** Adds up a week (or any set of days) from the daily lines. */
export function summarize(lessons: readonly SabakEntry[]): WeekSummary {
  const s: WeekSummary = { readDays: 0, absent: 0, sick: 0, leave: 0, sabakPages: 0, satAmount: 0, satMistakes: 0, amukhtaAmount: 0, amukhtaMistakes: 0, lokma: 0, paras: [], sabakParas: [], amukhtaParas: [], tilawatParas: 0 };
  const paras = new Set<number>();
  const sabakParas = new Set<number>();
  const amukhtaParas = new Set<number>();
  for (const l of lessons) {
    if (l.status === 'read') s.readDays++;
    else s[l.status]++;
    s.sabakPages += span(l.sabakFrom, l.sabakTo);
    s.satAmount += l.satAmount ?? 0;
    s.satMistakes += l.satMistakes ?? 0;
    s.amukhtaAmount += l.amukhtaAmount ?? 0;
    s.amukhtaMistakes += l.amukhtaMistakes ?? 0;
    s.tilawatParas += span(l.tilawatFrom, l.tilawatTo);
    for (const p of [l.sabakPara, l.satPara, l.amukhtaPara]) if (p) paras.add(p);
    if (l.sabakPara) sabakParas.add(l.sabakPara);
    if (l.amukhtaPara) amukhtaParas.add(l.amukhtaPara);
  }
  s.lokma = s.satMistakes + s.amukhtaMistakes;
  const sorted = (x: Set<number>) => [...x].sort((a, b) => a - b);
  s.paras = sorted(paras);
  s.sabakParas = sorted(sabakParas);
  s.amukhtaParas = sorted(amukhtaParas);
  return s;
}

// ---- Who keeps which book ---------------------------------------------------------

export type HifzBatch = { id: string; name: string; courseTitle: string; students: number; written: number };

/** Active hifz classes (all, or one teacher's), with how many lines are written for the day. */
export async function hifzBatches(db: D1Database, day: string, teacherId?: string): Promise<HifzBatch[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name, c.title AS courseTitle,
         (SELECT count(*) FROM offline_enrollments e JOIN offline_students s ON s.id = e.student_id
           WHERE ${EFFECTIVE_BATCH} = b.id AND e.status = 'active' AND s.status = 'active') AS students,
         (SELECT count(*) FROM hifz_lessons l WHERE l.batch_id = b.id AND l.day = ?1) AS written
       FROM offline_batches b JOIN offline_courses c ON c.id = b.course_id
       WHERE b.status = 'active' AND b.course_id IN (${HIFZ_IN}) ${teacherId ? `AND ${teaches('?2')}` : ''}
       ORDER BY c.sort_order, b.name`,
    )
    .bind(...(teacherId ? [day, teacherId] : [day]))
    .all<HifzBatch>();
  return results;
}

export async function isHifzBatch(db: D1Database, batchId: string): Promise<boolean> {
  return Boolean(await db.prepare(`SELECT 1 AS ok FROM offline_batches WHERE id = ? AND course_id IN (${HIFZ_IN})`).bind(batchId).first());
}

export type HifzPlace = { studentId: string; name: string; studentNo: number | null; address: string; enrollmentId: string; batchId: string; batchName: string; courseTitle: string };

/** Where a student keeps the sabak book now: the active hifz enrollment and its class. */
export async function hifzPlace(db: D1Database, studentId: string): Promise<HifzPlace | null> {
  return db
    .prepare(
      `SELECT s.id AS studentId, s.name, s.student_no AS studentNo, s.address, e.id AS enrollmentId, b.id AS batchId, b.name AS batchName, c.title AS courseTitle
       FROM offline_enrollments e JOIN offline_students s ON s.id = e.student_id
       JOIN offline_batches b ON b.id = ${EFFECTIVE_BATCH} JOIN offline_courses c ON c.id = b.course_id
       WHERE e.student_id = ? AND e.status = 'active' AND b.course_id IN (${HIFZ_IN})
       ORDER BY e.start_date DESC LIMIT 1`,
    )
    .bind(studentId)
    .first<HifzPlace>();
}

/** The student's hifz place, only if this teacher teaches that class now. */
export async function hifzPlaceForTeacher(db: D1Database, teacherId: string, studentId: string): Promise<HifzPlace | null> {
  const p = await hifzPlace(db, studentId);
  if (!p) return null;
  const ok = await db.prepare(`SELECT 1 AS ok FROM offline_batches b WHERE b.id = ?1 AND b.status = 'active' AND ${teaches('?2')}`).bind(p.batchId, teacherId).first();
  return ok ? p : null;
}

/** Which of these students keep a sabak book (for the portal menu). */
export async function hifzStudentIds(db: D1Database, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { results } = await db
    .prepare(
      `SELECT DISTINCT e.student_id AS id FROM offline_enrollments e JOIN offline_batches b ON b.id = ${EFFECTIVE_BATCH}
       WHERE e.student_id IN (${marks(ids.length)}) AND e.status = 'active' AND b.course_id IN (${HIFZ_IN})`,
    )
    .bind(...ids)
    .all<{ id: string }>();
  const found = new Set(results.map((r) => r.id));
  return ids.filter((id) => found.has(id));
}

// ---- The day's sheet ---------------------------------------------------------------

export type SabakRow = { enrollmentId: string; studentId: string; studentNo: number | null; name: string; roll: string; lesson: SabakLesson | null; last: SabakLesson | null; /** The class attendance of that day, when it is marked. */ attendance: AttendanceStatus | null };

/** The class list for a day with each student's line, and their last line before it (to help the teacher). */
export async function sabakSheet(db: D1Database, batchId: string, day: string): Promise<SabakRow[]> {
  const rows = await roster(db, batchId, day);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.studentId);
  const [today, before] = await db.batch<SabakLesson>([
    db.prepare(`${LESSON_SELECT} WHERE l.day = ? AND l.student_id IN (${marks(ids.length)})`).bind(day, ...ids),
    db
      .prepare(
        `${LESSON_SELECT} WHERE l.status = 'read' AND l.student_id IN (${marks(ids.length)}) AND l.day = (
           SELECT max(x.day) FROM hifz_lessons x WHERE x.student_id = l.student_id AND x.day < ? AND x.status = 'read')`,
      )
      .bind(...ids, day),
  ]);
  const on = new Map((today?.results ?? []).map((l) => [l.studentId, l]));
  const last = new Map((before?.results ?? []).map((l) => [l.studentId, l]));
  return rows.map((r) => ({ enrollmentId: r.enrollmentId, studentId: r.studentId, studentNo: r.studentNo, name: r.name, roll: r.roll, lesson: on.get(r.studentId) ?? null, last: last.get(r.studentId) ?? null, attendance: r.status }));
}

export type SabakSaveError = { studentName: string; field: string };

/** What a sabak line says about the day's attendance. */
const ATTENDANCE_OF: Record<SabakStatus, AttendanceStatus> = { read: 'present', absent: 'absent', sick: 'leave', leave: 'leave' };

/**
 * Saves the day's sheet for a class. Fields are named "<enrollmentId>:<key>".
 * If any line is wrong nothing is saved, so the teacher can fix it and send again.
 */
export async function saveSabakDay(
  db: D1Database,
  actor: { email: string; name: string },
  batchId: string,
  day: string,
  today: string,
  form: FormData,
): Promise<Result<{ saved: number; cleared: number }> & { bad?: SabakSaveError }> {
  if (!isYmd(day) || day > today) return { ok: false, error: 'day' };
  if (!(await isHifzBatch(db, batchId))) return { ok: false, error: 'batch' };
  const rows = await sabakSheet(db, batchId, day);
  const writes: D1PreparedStatement[] = [];
  let saved = 0;
  let cleared = 0;
  for (const r of rows) {
    const keys = ['status', 'note', ...NUMBER_KEYS];
    // A line that was not on the page (another teacher's student added later) is left alone.
    if (!keys.some((k) => form.has(`${r.enrollmentId}:${k}`))) continue;
    const parsed = parseSabakEntry((k) => form.get(`${r.enrollmentId}:${k}`));
    if (!parsed.ok) return { ok: false, error: 'entry', bad: { studentName: r.name, field: parsed.error } };
    const v = parsed.value;
    if (!v) {
      if (r.lesson) {
        writes.push(db.prepare('DELETE FROM hifz_lessons WHERE student_id = ? AND day = ?').bind(r.studentId, day));
        cleared++;
      }
      continue;
    }
    const cols = NUMBER_KEYS.map((k) => COLUMN[k]);
    writes.push(
      db
        .prepare(
          `INSERT INTO hifz_lessons (id, student_id, enrollment_id, batch_id, day, status, note, ${cols.join(', ')}, marked_by, marked_by_name)
           VALUES (${marks(7 + cols.length + 2)})
           ON CONFLICT (student_id, day) DO UPDATE SET enrollment_id = excluded.enrollment_id, batch_id = excluded.batch_id, status = excluded.status,
             note = excluded.note, ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, marked_by = excluded.marked_by, marked_by_name = excluded.marked_by_name,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
        )
        .bind(newId('hfz'), r.studentId, r.enrollmentId, batchId, day, v.status, v.note, ...NUMBER_KEYS.map((k) => v[k]), actor.email, actor.name.slice(0, 80)),
    );
    // The same page is the class roll: attendance not marked yet is filled in,
    // and a mark that came from this line follows its correction. Any other
    // mark (late, an approved leave, one the office changed) stays.
    writes.push(
      db
        .prepare(
          `INSERT INTO offline_attendance (id, batch_id, enrollment_id, day, status, marked_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
           ON CONFLICT (enrollment_id, day) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
           WHERE offline_attendance.status = ?7 AND offline_attendance.status != excluded.status`,
        )
        .bind(newId('att'), batchId, r.enrollmentId, day, ATTENDANCE_OF[v.status], actor.email, r.lesson ? ATTENDANCE_OF[r.lesson.status] : ''),
    );
    saved++;
  }
  if (!writes.length) return { ok: true, value: { saved: 0, cleared: 0 } };
  await db.batch(writes);
  await log(db, actor.email, 'sabak.save', `batch:${batchId}`, { day, saved, cleared });
  return { ok: true, value: { saved, cleared } };
}

// ---- One student's book --------------------------------------------------------------

export type SabakWeek = { start: string; days: { day: string; lesson: SabakLesson | null }[]; summary: WeekSummary; shabina: string; note: string };

/** A student's book for a month: each Saturday to Friday week with its days, totals and shabina. */
export async function sabakMonth(db: D1Database, studentId: string, month: string): Promise<SabakWeek[]> {
  const starts = monthWeekStarts(month);
  const from = starts[0]!;
  const to = addDays(starts[starts.length - 1]!, 6);
  const [lessons, weeks] = await db.batch([
    db.prepare(`${LESSON_SELECT} WHERE l.student_id = ? AND l.day BETWEEN ? AND ? ORDER BY l.day`).bind(studentId, from, to),
    db.prepare('SELECT week_start AS start, shabina, note FROM hifz_weeks WHERE student_id = ? AND week_start BETWEEN ? AND ?').bind(studentId, from, to),
  ]);
  const byDay = new Map(((lessons?.results ?? []) as SabakLesson[]).map((l) => [l.day, l]));
  const notes = new Map(((weeks?.results ?? []) as { start: string; shabina: string; note: string }[]).map((w) => [w.start, w]));
  return starts.map((start) => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      return { day, lesson: byDay.get(day) ?? null };
    });
    return {
      start,
      days,
      summary: summarize(days.flatMap((d) => (d.lesson ? [d.lesson] : []))),
      shabina: notes.get(start)?.shabina ?? '',
      note: notes.get(start)?.note ?? '',
    };
  });
}

/** The para the student's latest sabak is in (how far the hifz has come). */
export async function currentSabakPara(db: D1Database, studentId: string): Promise<{ para: number; day: string } | null> {
  return db
    .prepare('SELECT sabak_para AS para, day FROM hifz_lessons WHERE student_id = ? AND sabak_para IS NOT NULL ORDER BY day DESC LIMIT 1')
    .bind(studentId)
    .first<{ para: number; day: string }>();
}

/** The teacher's weekly line: the shabina paras and a short remark. Empty both clears it. */
export async function saveSabakWeek(db: D1Database, actor: string, studentId: string, weekStart: string, shabina: string, note: string): Promise<boolean> {
  if (!isYmd(weekStart) || weekStartOf(weekStart) !== weekStart) return false;
  const s = shabina.replace(/\s+/g, ' ').trim().slice(0, 120);
  const n = note.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!s && !n) await db.prepare('DELETE FROM hifz_weeks WHERE student_id = ? AND week_start = ?').bind(studentId, weekStart).run();
  else
    await db
      .prepare(
        `INSERT INTO hifz_weeks (student_id, week_start, shabina, note, updated_by) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (student_id, week_start) DO UPDATE SET shabina = excluded.shabina, note = excluded.note, updated_by = excluded.updated_by,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .bind(studentId, weekStart, s, n, actor)
      .run();
  await log(db, actor, 'sabak.week', `offline_student:${studentId}`, { week: weekStart, shabina: s });
  return true;
}

/** Bangla names of the line's parts, for error messages. */
export const SABAK_FIELD_BN: Record<string, string> = {
  status: 'অবস্থা',
  sabakPara: 'সবকের পারা',
  sabakFrom: 'সবকের শুরুর পৃষ্ঠা',
  sabakTo: 'সবকের শেষ পৃষ্ঠা',
  satPara: 'সাত সবকের পারা',
  satFrom: 'সাত সবকের শুরুর পৃষ্ঠা',
  satTo: 'সাত সবকের শেষ পৃষ্ঠা',
  satAmount: 'সাত সবকের পরিমাণ',
  satMistakes: 'সাত সবকের ভুল',
  amukhtaPara: 'আমুখতার পারা',
  amukhtaFrom: 'আমুখতার শুরুর পৃষ্ঠা',
  amukhtaTo: 'আমুখতার শেষ পৃষ্ঠা',
  amukhtaAmount: 'আমুখতার পরিমাণ',
  amukhtaMistakes: 'আমুখতার ভুল',
  tilawatFrom: 'তিলাওয়াতের শুরুর পারা',
  tilawatTo: 'তিলাওয়াতের শেষ পারা',
};

// ---- The monthly report (মাসিক রিপোর্ট) ------------------------------------------------

export type SabakMonthReport = { summary: WeekSummary; shabina: { start: string; text: string }[]; assessment: string; assessedBy: string; assessedAt: string | null };

/** The month's totals from its own days only (the weeks may reach into the next or last month), with the teacher's assessment. */
export async function sabakMonthReport(db: D1Database, studentId: string, month: string, weeks: readonly SabakWeek[]): Promise<SabakMonthReport> {
  const days = weeks.flatMap((w) => w.days).filter((d) => d.day.startsWith(month) && d.lesson);
  const note = await db
    .prepare('SELECT assessment, updated_by_name AS assessedBy, updated_at AS assessedAt FROM hifz_months WHERE student_id = ? AND month = ?')
    .bind(studentId, month)
    .first<{ assessment: string; assessedBy: string; assessedAt: string }>();
  return {
    summary: summarize(days.map((d) => d.lesson!)),
    // A week counts for the month it starts in, as on the paper.
    shabina: weeks.filter((w) => w.shabina && w.start.startsWith(month)).map((w) => ({ start: w.start, text: w.shabina })),
    assessment: note?.assessment ?? '',
    assessedBy: note?.assessedBy ?? '',
    assessedAt: note?.assessedAt ?? null,
  };
}

/** The class teacher's monthly assessment. Empty clears it. */
export async function saveSabakMonth(db: D1Database, actor: { email: string; name: string }, studentId: string, month: string, assessment: string): Promise<boolean> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return false;
  const a = assessment.replace(/\r\n/g, '\n').trim().slice(0, 2000);
  if (!a) await db.prepare('DELETE FROM hifz_months WHERE student_id = ? AND month = ?').bind(studentId, month).run();
  else
    await db
      .prepare(
        `INSERT INTO hifz_months (student_id, month, assessment, updated_by, updated_by_name) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (student_id, month) DO UPDATE SET assessment = excluded.assessment, updated_by = excluded.updated_by,
           updated_by_name = excluded.updated_by_name, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .bind(studentId, month, a, actor.email, actor.name.slice(0, 80))
      .run();
  await log(db, actor.email, 'sabak.month', `offline_student:${studentId}`, { month, length: a.length });
  return true;
}
