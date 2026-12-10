import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { createOfflineStudent, enrollOffline } from '../src/server/offline';
import { parseBatchForm, saveBatch } from '../src/server/office';
import { configureAssessment, publishAssessment, saveExamMarks } from '../src/server/assessment';
import { saveSabakDay, saveSabakWeek } from '../src/server/sabak';
import { divisionOf, groupTerms, hifzYearPage, hifzYears, pickYear, saveHifzYearNote, yearPeriods } from '../src/server/hifz-results';
import { DEFAULTS, parseSettingsForm } from '../src/server/settings';

const db = env.DB;
const ACTOR = 'owner@example.org';
const today = '2026-12-10';
const L = DEFAULTS;

beforeEach(async () => {
  await db.batch(
    ['hifz_months', 'hifz_weeks', 'hifz_lessons', 'assessment_marks', 'assessment_examinees', 'assessment_policies', 'offline_exams', 'offline_enrollments', 'offline_batches', 'offline_students', 'academic_sessions', 'admin_events'].map((t) =>
      db.prepare(`DELETE FROM ${t}`),
    ),
  );
});

const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};

describe('divisions', () => {
  it('follow the percent of the total, exactly on a limit counting for it', () => {
    expect(divisionOf(240, 300, L)).toBe('mumtaz'); // 80%
    expect(divisionOf(239, 300, L)).toBe('jayyidJiddan');
    expect(divisionOf(195, 300, L)).toBe('jayyidJiddan'); // 65%
    expect(divisionOf(150, 300, L)).toBe('jayyid'); // 50%
    expect(divisionOf(105, 300, L)).toBe('maqbul'); // 35%
    expect(divisionOf(104, 300, L)).toBe('rasib');
    expect(divisionOf(0, 0, L)).toBe('rasib');
  });

  it('take the office limits only when they step down', () => {
    expect(parseSettingsForm(form({ hifzMumtaz: '৮৫', hifzJayyidJiddan: '75', hifzJayyid: '60', hifzMaqbul: '45' }))).toMatchObject({ hifzMumtaz: 85, hifzJayyidJiddan: 75, hifzJayyid: 60, hifzMaqbul: 45 });
    expect(parseSettingsForm(form({ hifzMumtaz: '50', hifzJayyidJiddan: '75', hifzJayyid: '60', hifzMaqbul: '45' }))).toMatchObject({ hifzMumtaz: 80, hifzMaqbul: 35 });
  });
});

describe('terms', () => {
  const row = (title: string, subject: string, obtained: number | null, examDate: string) => ({
    examId: `${title}${subject}`, title, subject, obtained, attendance: obtained === null ? ('absent' as const) : ('present' as const), maxMarks: 100, passMarks: 50, examDate, batchName: 'হিফজ ক', roll: '3',
  });
  it('group subjects of one exam name, in the form order, absent counting as zero', () => {
    const terms = groupTerms(
      [row('বার্ষিক', 'হিফজ', 90, '2026-11-20'), row('১ম সাময়িক', 'মাসায়েল', 40, '2026-04-02'), row('১ম সাময়িক', 'হিফজ', 95, '2026-04-01'), row('১ম সাময়িক ', 'তাজবীদ', null, '2026-04-01')],
      L,
    );
    expect(terms.map((t) => t.title)).toEqual(['১ম সাময়িক', 'বার্ষিক']);
    expect(terms[0]).toMatchObject({ obtained: 135, maxMarks: 300, percent: 45, division: 'maqbul', firstDate: '2026-04-01', lastDate: '2026-04-02', roll: '3' });
    expect(terms[0]!.subjects.map((s) => s.subject)).toEqual(['হিফজ', 'তাজবীদ', 'মাসায়েল']);
    expect(terms[1]).toMatchObject({ obtained: 90, maxMarks: 100, division: 'mumtaz' });
  });

  it('split the year at each term, with a last row only for days after it', () => {
    const base = { status: 'read' as const, note: '', sabakPara: 5, sabakFrom: 1, sabakTo: 2, satPara: null, satFrom: null, satTo: null, satAmount: null, satMistakes: null, amukhtaPara: 3, amukhtaFrom: null, amukhtaTo: null, amukhtaAmount: 10, amukhtaMistakes: null, tilawatFrom: null, tilawatTo: null };
    const lessons = [{ ...base, day: '2026-02-01' }, { ...base, day: '2026-04-02', sabakPara: 6 }, { ...base, day: '2026-06-01', sabakPara: 7 }];
    const p = yearPeriods(lessons, [{ title: '১ম সাময়িক', lastDate: '2026-04-02' }], '2026-01-01', '2026-12-31');
    expect(p).toEqual([
      { label: '১ম সাময়িক পর্যন্ত', from: '2026-01-01', to: '2026-04-02', sabakPages: 4, sabakParas: [5, 6], amukhtaPages: 20, amukhtaParas: [3] },
      { label: 'শেষ পরীক্ষার পরে', from: '2026-04-03', to: '2026-12-31', sabakPages: 2, sabakParas: [7], amukhtaPages: 10, amukhtaParas: [3] },
    ]);
    expect(yearPeriods([], [], '2026-01-01', '2026-12-31').map((x) => x.label)).toEqual(['পুরো বছর']);
  });
});

describe('the yearly page', () => {
  it('uses calendar years without academic sessions, and sessions when there are', async () => {
    expect((await hifzYears(db, today)).map((y) => y.key)).toEqual(['2026', '2025', '2024']);
    await db.prepare(`INSERT INTO academic_sessions (id, name, starts_on, ends_on, status, created_by) VALUES ('ses1', '২০২৬ শিক্ষাবর্ষ', '2026-01-01', '2026-12-31', 'active', 'a')`).run();
    const years = await hifzYears(db, today);
    expect(pickYear(years, null, today)?.key).toBe('ses1');
  });

  it('reads published hifz marks, the year totals and the teacher note', async () => {
    const b = parseBatchForm(form({ courseId: 'dept_hifz', name: 'হিফজ ক', days: ['0', '1', '2', '3', '4', '6'], startTime: '06:00', endTime: '11:00' }));
    if (!b.ok) throw new Error(b.error);
    const batchId = (await saveBatch(db, ACTOR, null, b.value))!;
    const sid = await createOfflineStudent(db, ACTOR, { name: 'Sajidul', phone: '01711111111', guardianPhone: '', email: '', address: '', note: '' });
    const eid = (await enrollOffline(db, ACTOR, sid, { courseId: 'dept_hifz', batchId, roll: '7', startDate: '2026-01-01', discountTaka: 0, planMonths: 1, note: '' }))!;
    const exams = [['x1', 'হিফজ', '95'], ['x2', 'তাজবীদ', '80'], ['x3', 'মাসায়েল', '70'], ['x4', 'হিফজ', '60']] as const;
    for (const [id, subject, mark] of exams) {
      const title = id === 'x4' ? '২য় সাময়িক পরীক্ষা' : '১ম সাময়িক পরীক্ষা';
      await db.prepare(`INSERT INTO offline_exams (id, batch_id, title, subject, exam_date, created_by) VALUES (?, ?, ?, ?, ?, 'a')`).bind(id, batchId, title, subject, id === 'x4' ? '2026-08-10' : '2026-04-01').run();
      expect((await configureAssessment(db, ACTOR, id, '100', '50', true)).ok).toBe(true);
      expect((await saveExamMarks(db, ACTOR, id, [{ enrollmentId: eid, obtained: mark, absent: false, comment: '' }])).ok).toBe(true);
      // The 2nd term is not published yet: it must not show.
      if (id !== 'x4') expect((await publishAssessment(db, ACTOR, id)).ok).toBe(true);
    }
    const who = { email: 'hafez@gmail.com', name: 'Hafez' };
    await saveSabakDay(db, who, batchId, '2026-03-01', today, form({ [`${eid}:sabakPara`]: '3', [`${eid}:sabakFrom`]: '1', [`${eid}:sabakTo`]: '5', [`${eid}:satMistakes`]: '2', [`${eid}:satPara`]: '2' }));
    await saveSabakDay(db, who, batchId, '2026-05-02', today, form({ [`${eid}:status`]: 'absent' }));
    await saveSabakWeek(db, who.email, sid, '2026-02-28', '১ থেকে ৫', '');

    const page = (await hifzYearPage(db, sid, '2026', today, L))!;
    expect(page.terms).toHaveLength(1);
    expect(page.terms[0]).toMatchObject({ title: '১ম সাময়িক পরীক্ষা', obtained: 245, maxMarks: 300, division: 'mumtaz', roll: '7' });
    expect(page.report.periods.map((p) => [p.label, p.sabakPages])).toEqual([['১ম সাময়িক পরীক্ষা পর্যন্ত', 5], ['শেষ পরীক্ষার পরে', 0]]);
    expect(page.report.total).toMatchObject({ readDays: 1, absent: 1, lokma: 2 });
    expect(page.report.shabina).toEqual(['১ থেকে ৫']);

    expect(await saveHifzYearNote(db, who, sid, page.year, 'আলহামদুলিল্লাহ')).toBe(true);
    expect((await hifzYearPage(db, sid, '2026', today, L))!.report.assessment).toBe('আলহামদুলিল্লাহ');
    // Another year has its own note.
    expect((await hifzYearPage(db, sid, '2025', today, L))!.report.assessment).toBe('');
  });
});
