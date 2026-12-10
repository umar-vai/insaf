import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { createOfflineCourse, createOfflineStudent, enrollOffline } from '../src/server/offline';
import { parseBatchForm, saveBatch, saveTeacher } from '../src/server/office';
import {
  currentSabakPara,
  hifzBatches,
  hifzPlace,
  hifzPlaceForTeacher,
  hifzStudentIds,
  monthWeekStarts,
  parseSabakEntry,
  sabakMonth,
  sabakMonthReport,
  saveSabakMonth,
  sabakSheet,
  saveSabakDay,
  saveSabakWeek,
  summarize,
  weekStartOf,
  type SabakEntry,
} from '../src/server/sabak';

const db = env.DB;
const ACTOR = 'owner@example.org';
const today = '2026-12-01';

beforeEach(async () => {
  await db.batch(
    ['hifz_months', 'hifz_weeks', 'hifz_lessons', 'offline_attendance', 'offline_enrollments', 'batch_teachers', 'offline_batches', 'teachers', 'offline_students', 'admin_events'].map((t) =>
      db.prepare(`DELETE FROM ${t}`),
    ),
  );
});

const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};
const entry = (o: Record<string, string>) => parseSabakEntry((k) => o[k]);

async function hifzClass() {
  const teacherId = (await saveTeacher(db, ACTOR, null, {
    name: 'Hafez Saheb', phone: '01811111111', email: 'hafez@gmail.com', subject: 'হিফজ', basicPayMinor: 0, joinedOn: '', status: 'active', note: '',
  }))!;
  const other = (await saveTeacher(db, ACTOR, null, {
    name: 'Other', phone: '01822222222', email: 'other@gmail.com', subject: '', basicPayMinor: 0, joinedOn: '', status: 'active', note: '',
  }))!;
  // dept_hifz comes from migration 0007.
  const b = parseBatchForm(form({ courseId: 'dept_hifz', name: 'হিফজ ক', days: ['0', '1', '2', '3', '4', '6'], startTime: '06:00', endTime: '11:00', teacherId }));
  if (!b.ok) throw new Error(b.error);
  const batchId = (await saveBatch(db, ACTOR, null, b.value))!;
  const sid = await createOfflineStudent(db, ACTOR, { name: 'Sajidul', phone: '01711111111', guardianPhone: '', email: '', address: '', note: '' });
  const eid = (await enrollOffline(db, ACTOR, sid, { courseId: 'dept_hifz', batchId, roll: '1', startDate: '2026-09-01', discountTaka: 0, planMonths: 1, note: '' }))!;
  // A nazera student and class: no sabak book.
  const nazera = await createOfflineCourse(db, ACTOR, { title: 'Nazera', feeTaka: 0, admissionTaka: 0, durationMonths: 12, note: '', status: 'active' });
  const nb = parseBatchForm(form({ courseId: nazera, name: 'নাজেরা', days: ['0'], startTime: '15:00', endTime: '16:00', teacherId }));
  if (!nb.ok) throw new Error(nb.error);
  const nazeraBatch = (await saveBatch(db, ACTOR, null, nb.value))!;
  const sid2 = await createOfflineStudent(db, ACTOR, { name: 'Nazera Student', phone: '01722222222', guardianPhone: '', email: '', address: '', note: '' });
  await enrollOffline(db, ACTOR, sid2, { courseId: nazera, batchId: nazeraBatch, roll: '1', startDate: '2026-09-01', discountTaka: 0, planMonths: 1, note: '' });
  return { teacherId, other, batchId, sid, eid, nazeraBatch, sid2 };
}

describe('reading a line of the sheet', () => {
  it('takes Bangla digits and fills the amount from the pages', () => {
    const r = entry({ satPara: '২২', satFrom: '২', satTo: '১০', satMistakes: '৩', tilawatFrom: '১৮', tilawatTo: '২০' });
    expect(r).toMatchObject({ ok: true, value: { status: 'read', satPara: 22, satFrom: 2, satTo: 10, satAmount: 9, satMistakes: 3, tilawatFrom: 18, tilawatTo: 20 } });
    // A number the teacher wrote is kept.
    expect(entry({ amukhtaPara: '26', amukhtaFrom: '2', amukhtaTo: '20', amukhtaAmount: '20' })).toMatchObject({ ok: true, value: { amukhtaAmount: 20 } });
  });

  it('leaves an empty line alone and keeps only the note when absent', () => {
    expect(entry({})).toEqual({ ok: true, value: null });
    const sick = entry({ status: 'sick', satPara: '22', note: 'জ্বর' });
    expect(sick).toMatchObject({ ok: true, value: { status: 'sick', satPara: null, note: 'জ্বর' } });
  });

  it('refuses numbers outside the book and pages without a para', () => {
    expect(entry({ sabakPara: '31' })).toEqual({ ok: false, error: 'sabakPara' });
    expect(entry({ sabakPara: '5', sabakFrom: '41' })).toEqual({ ok: false, error: 'sabakFrom' });
    expect(entry({ satPara: '5', satFrom: '10', satTo: '2' })).toEqual({ ok: false, error: 'satTo' });
    expect(entry({ amukhtaFrom: '3' })).toEqual({ ok: false, error: 'amukhtaPara' });
    expect(entry({ satPara: 'x' })).toEqual({ ok: false, error: 'satPara' });
    expect(entry({ status: 'hack' })).toEqual({ ok: false, error: 'status' });
  });
});

describe('weeks', () => {
  it('run Saturday to Friday, like the paper form', () => {
    expect(weekStartOf('2026-11-28')).toBe('2026-11-28'); // Saturday
    expect(weekStartOf('2026-12-04')).toBe('2026-11-28'); // Friday
    expect(weekStartOf('2026-11-29')).toBe('2026-11-28'); // Sunday
    expect(monthWeekStarts('2026-11')).toEqual(['2026-10-31', '2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28']);
    expect(monthWeekStarts('2027-02')[0]).toBe('2027-01-30');
  });

  it('adds up the days', () => {
    const base = Object.fromEntries(
      ['sabakPara', 'sabakFrom', 'sabakTo', 'satPara', 'satFrom', 'satTo', 'satAmount', 'satMistakes', 'amukhtaPara', 'amukhtaFrom', 'amukhtaTo', 'amukhtaAmount', 'amukhtaMistakes', 'tilawatFrom', 'tilawatTo'].map((k) => [k, null]),
    ) as unknown as SabakEntry;
    const s = summarize([
      { ...base, status: 'read', note: '', sabakPara: 5, sabakFrom: 3, sabakTo: 4, satPara: 22, satAmount: 9, satMistakes: 2, amukhtaPara: 26, amukhtaAmount: 20, amukhtaMistakes: 1, tilawatFrom: 3, tilawatTo: 6 },
      { ...base, status: 'read', note: '', satPara: 22, satAmount: 10, satMistakes: 0, amukhtaPara: 28, amukhtaAmount: 20 },
      { ...base, status: 'sick', note: '' },
      { ...base, status: 'absent', note: '' },
    ]);
    expect(s).toEqual({
      readDays: 2, absent: 1, sick: 1, leave: 0, sabakPages: 2, satAmount: 19, satMistakes: 2, amukhtaAmount: 40, amukhtaMistakes: 1, lokma: 3, paras: [5, 22, 26, 28], sabakParas: [5], amukhtaParas: [26, 28], tilawatParas: 4,
    });
  });
});

describe('the sabak book', () => {
  it('knows which classes and students keep one', async () => {
    const { teacherId, other, batchId, sid, sid2 } = await hifzClass();
    expect((await hifzBatches(db, today, teacherId)).map((b) => b.id)).toEqual([batchId]);
    expect(await hifzBatches(db, today, other)).toEqual([]);
    expect(await hifzStudentIds(db, [sid2, sid])).toEqual([sid]);
    expect(await hifzPlace(db, sid2)).toBeNull();
    expect((await hifzPlaceForTeacher(db, teacherId, sid))?.batchId).toBe(batchId);
    expect(await hifzPlaceForTeacher(db, other, sid)).toBeNull();
  });

  it('saves the day, replaces it on a second save, and clears an emptied line', async () => {
    const { batchId, sid, eid } = await hifzClass();
    const who = { email: 'hafez@gmail.com', name: 'Hafez Saheb' };
    const day = '2026-11-28';
    const r = await saveSabakDay(db, who, batchId, day, today, form({ day, [`${eid}:sabakPara`]: '৫', [`${eid}:sabakFrom`]: '৩', [`${eid}:satPara`]: '২২', [`${eid}:satFrom`]: '২', [`${eid}:satTo`]: '১০' }));
    expect(r).toEqual({ ok: true, value: { saved: 1, cleared: 0 } });
    let sheet = await sabakSheet(db, batchId, day);
    expect(sheet[0]!.lesson).toMatchObject({ status: 'read', sabakPara: 5, sabakFrom: 3, satAmount: 9, markedByName: 'Hafez Saheb' });

    await saveSabakDay(db, who, batchId, day, today, form({ [`${eid}:status`]: 'absent' }));
    sheet = await sabakSheet(db, batchId, day);
    expect(sheet[0]!.lesson).toMatchObject({ status: 'absent', sabakPara: null });
    expect((await db.prepare('SELECT count(*) AS n FROM hifz_lessons').first<{ n: number }>())!.n).toBe(1);

    // The next day shows the last line read as a hint.
    await saveSabakDay(db, who, batchId, '2026-11-27', today, form({ [`${eid}:sabakPara`]: '4' }));
    expect((await sabakSheet(db, batchId, '2026-11-29'))[0]!.last?.day).toBe('2026-11-27');

    expect(await saveSabakDay(db, who, batchId, day, today, form({ [`${eid}:status`]: '' }))).toEqual({ ok: true, value: { saved: 0, cleared: 1 } });
    expect((await sabakSheet(db, batchId, day))[0]!.lesson).toBeNull();
    expect(await currentSabakPara(db, sid)).toEqual({ para: 4, day: '2026-11-27' });
  });

  it('saves nothing when one line is wrong, nor future days or other classes', async () => {
    const { batchId, nazeraBatch, eid } = await hifzClass();
    const who = { email: 'hafez@gmail.com', name: 'Hafez' };
    const bad = await saveSabakDay(db, who, batchId, today, today, form({ [`${eid}:satFrom`]: '2' }));
    expect(bad).toMatchObject({ ok: false, bad: { studentName: 'Sajidul', field: 'satPara' } });
    expect(await saveSabakDay(db, who, batchId, '2026-12-02', today, form({ [`${eid}:sabakPara`]: '5' }))).toMatchObject({ ok: false, error: 'day' });
    expect(await saveSabakDay(db, who, nazeraBatch, today, today, form({}))).toMatchObject({ ok: false, error: 'batch' });
    expect((await db.prepare('SELECT count(*) AS n FROM hifz_lessons').first<{ n: number }>())!.n).toBe(0);
  });

  it('shows the month week by week with totals and the shabina', async () => {
    const { batchId, sid, eid } = await hifzClass();
    const who = { email: 'hafez@gmail.com', name: 'Hafez' };
    await saveSabakDay(db, who, batchId, '2026-11-28', today, form({ [`${eid}:satPara`]: '22', [`${eid}:satMistakes`]: '2', [`${eid}:amukhtaPara`]: '22', [`${eid}:amukhtaFrom`]: '2', [`${eid}:amukhtaTo`]: '10' }));
    await saveSabakDay(db, who, batchId, '2026-11-30', today, form({ [`${eid}:amukhtaPara`]: '26', [`${eid}:amukhtaMistakes`]: '1' }));
    expect(await saveSabakWeek(db, who.email, sid, '2026-11-28', '২১ থেকে ২৫', '')).toBe(true);
    // Only a Saturday starts a week.
    expect(await saveSabakWeek(db, who.email, sid, '2026-11-29', 'x', '')).toBe(false);
    const weeks = await sabakMonth(db, sid, '2026-11');
    expect(weeks.map((w) => w.start)).toEqual(['2026-10-31', '2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28']);
    const last = weeks[4]!;
    expect(last.days).toHaveLength(7);
    expect(last.shabina).toBe('২১ থেকে ২৫');
    expect(last.summary).toMatchObject({ readDays: 2, amukhtaAmount: 9, lokma: 3, paras: [22, 26] });
    // The monthly report counts only November's own days; 30 Nov is in, the week's December days are not.
    await saveSabakDay(db, who, batchId, '2026-12-01', today, form({ [`${eid}:amukhtaPara`]: '27', [`${eid}:amukhtaMistakes`]: '5' }));
    const report = await sabakMonthReport(db, sid, '2026-11', await sabakMonth(db, sid, '2026-11'));
    expect(report.summary).toMatchObject({ readDays: 2, lokma: 3, amukhtaParas: [22, 26] });
    expect(report.shabina).toEqual([{ start: '2026-11-28', text: '২১ থেকে ২৫' }]);
    expect(report.assessment).toBe('');
    expect(await saveSabakMonth(db, who, sid, '2026-11', ' মাশাআল্লাহ ভালো ')).toBe(true);
    expect(await saveSabakMonth(db, who, sid, '2026-13', 'x')).toBe(false);
    expect((await sabakMonthReport(db, sid, '2026-11', weeks))).toMatchObject({ assessment: 'মাশাআল্লাহ ভালো', assessedBy: 'Hafez' });
    const audit = await db.prepare(`SELECT action FROM admin_events WHERE action LIKE 'sabak.%' ORDER BY action`).all<{ action: string }>();
    expect(new Set(audit.results.map((a) => a.action))).toEqual(new Set(['sabak.save', 'sabak.week', 'sabak.month']));
  });
});
