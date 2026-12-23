import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACTION_BN } from '../src/server/audit';
import { certificateTemplate, studentFacts } from '../src/server/certificates';
import { depositVouchers, recordManualDonation, voidDonation } from '../src/server/donations';
import { recordEntry, voidEntry } from '../src/server/accounts';
import { issueBook, returnBook, saveBook } from '../src/server/library';
import { workCounts } from '../src/server/nav-badges';
import { roster, saveAttendance } from '../src/server/office';
import { addOtherCharge, applyLateFees, endEnrollments, getOfflineStudent, recordPayment, voidPayment } from '../src/server/offline';
import { ratingTargets } from '../src/server/ratings';
import { billResidence, placeResident, releaseResident, waitingForRoom } from '../src/server/residence';
import { activateAcademicSession } from '../src/server/school-academic';
import { sabakSheet, saveSabakDay } from '../src/server/sabak';
import { closeTicket, openTicket, replyTicket } from '../src/server/tickets';
import { transferClearance } from '../src/server/transfer-clearance';

// Work that moves from one table to the next: what one desk writes must reach
// the other desks (and the family) without being typed twice.
const db = env.DB;
const actor = 'owner@example.org';
const today = '2026-12-01';
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const bell = async (studentId: string) =>
  (await db.prepare('SELECT title, link, source_key AS key FROM portal_notifications WHERE offline_student_id = ? ORDER BY created_at, source_key').bind(studentId).all<{ title: string; link: string; key: string }>()).results;
const attendance = async (enrollmentId: string) =>
  (await db.prepare('SELECT status FROM offline_attendance WHERE enrollment_id = ? AND day = ?').bind(enrollmentId, today).first<{ status: string }>())?.status ?? null;

beforeEach(async () => {
  await db.batch([
    ...['portal_notifications', 'ticket_messages', 'tickets', 'hifz_lessons', 'offline_attendance', 'teacher_ratings', 'library_loans', 'library_books', 'academic_promotions', 'academic_batch_sessions',
      'residential_stays', 'residential_rooms', 'offline_payments', 'offline_charges', 'offline_enrollments', 'admission_applications', 'batch_teachers', 'offline_students', 'offline_batches', 'teachers', 'academic_sessions',
      'acc_entries', 'donations',
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
    db.prepare("INSERT INTO teachers(id,name,phone,email) VALUES('t1','Old Teacher','01800000001','t1@gmail.com'),('t2','New Teacher','01800000002','t2@gmail.com')"),
    db.prepare("INSERT INTO offline_batches(id,course_id,name,teacher_id) VALUES('b1','dept_hifz','Class One','t1'),('b2','dept_hifz','Class Two','t2')"),
    db.prepare("INSERT INTO offline_students(id,name,phone,guardian_phone,student_no) VALUES('s1','One','01700000001','01900000001',1),('s2','Two','01700000002','',2)"),
    db.prepare(`INSERT INTO offline_enrollments(id,student_id,course_id,batch_id,start_date,fee_minor,admission_fee_minor,duration_months,plan_months)
      VALUES('e1','s1','dept_hifz','b1','2026-09-01',600000,0,6,1),('e2','s2','dept_hifz','b1','2026-09-01',600000,0,6,1)`),
  ]);
});

describe('sabak and attendance are one roll', () => {
  const save = (o: Record<string, string>) => saveSabakDay(db, { email: actor, name: 'Office' }, 'b1', today, today, form(o));

  it('fills the attendance that is not marked, and follows a correction of the same line', async () => {
    expect((await save({ 'e1:status': 'absent', 'e2:status': 'sick' })).ok).toBe(true);
    expect([await attendance('e1'), await attendance('e2')]).toEqual(['absent', 'leave']);
    await save({ 'e1:status': 'read', 'e1:sabakPara': '3' });
    expect(await attendance('e1')).toBe('present');
  });

  it('never replaces a mark that says something else, and shows it on the sheet', async () => {
    await saveAttendance(db, actor, 'b1', today, { e1: 'late', e2: 'leave' }, today);
    const before = await sabakSheet(db, 'b1', today);
    expect(before.map((r) => [r.enrollmentId, r.attendance])).toEqual([['e1', 'late'], ['e2', 'leave']]);
    await save({ 'e1:status': 'read', 'e2:status': 'read' });
    expect([await attendance('e1'), await attendance('e2')]).toEqual(['late', 'leave']);
  });

  it('leaves the attendance alone when a line is cleared', async () => {
    await save({ 'e1:status': 'absent' });
    await save({ 'e1:status': '' });
    expect((await sabakSheet(db, 'b1', today))[0]).toMatchObject({ lesson: null, attendance: 'absent' });
  });
});

it('gives the attendance page the guardian to call', async () => {
  expect((await roster(db, 'b1', today)).map((r) => r.guardianPhone)).toEqual(['01900000001', '']);
});

it('rings the bell of whoever wrote the ticket when the office answers', async () => {
  const mine = await openTicket(db, 's1', { kind: 'student', offlineStudentId: 's1' }, { subject: 'Fee question', category: 'fee', body: 'Hello there' });
  await replyTicket(db, 's1', mine, 'student', 'More detail');
  expect(await bell('s1')).toEqual([]);
  await replyTicket(db, actor, mine, 'staff', 'Answer one');
  await replyTicket(db, actor, mine, 'staff', 'Answer two');
  const got = await bell('s1');
  expect(got).toHaveLength(2);
  expect(got[0]!.link).toBe(`/account/offline/tickets?t=${mine}`);
  await closeTicket(db, actor, mine);
  const theirs = await openTicket(db, 't1', { kind: 'teacher', teacherId: 't1' }, { subject: 'Room key', category: 'other', body: 'Hello there' });
  await replyTicket(db, actor, theirs, 'staff', 'Come to the office');
  expect((await db.prepare("SELECT link FROM portal_notifications WHERE teacher_id = 't1'").all<{ link: string }>()).results).toEqual([{ link: `/teacher/tickets?t=${theirs}` }]);
});

it('tells the family about every charge added by hand and every receipt voided', async () => {
  await addOtherCharge(db, actor, 'e1', { label: 'Book', amountTaka: 200, dueDate: today });
  const paid = await recordPayment(db, actor, 'e1', { amountTaka: 100, method: 'cash', paidOn: today, reference: '', note: '', nonce: null, allocationKey: '' }, today);
  if (!paid.ok) throw new Error(paid.error);
  expect(await voidPayment(db, actor, paid.id, 'Wrong student')).toBe(true);
  const keys = (await bell('s1')).map((n) => n.key.split(':')[0]).sort();
  expect(keys).toEqual(['charge', 'receipt', 'receipt-void']);
});

it('adds a late fee once and says so once', async () => {
  const added = await applyLateFees(db, today, 50, 5);
  expect(added).toBeGreaterThan(0);
  expect(await applyLateFees(db, today, 50, 5)).toBe(0);
  expect((await bell('s1')).length + (await bell('s2')).length).toBe(added);
});

it('shows a promoted student in the class they sit in now, and keeps the enrollment as it was written', async () => {
  await db.batch([
    db.prepare("INSERT INTO academic_sessions(id,name,starts_on,ends_on,status,created_by) VALUES('ses','2026','2026-10-01','2027-09-30','active','test')"),
    db.prepare("INSERT INTO academic_batch_sessions(batch_id,session_id,added_by) VALUES('b2','ses','test')"),
    db.prepare("INSERT INTO academic_promotions(id,enrollment_id,student_id,from_batch_id,to_batch_id,to_session_id,created_by) VALUES('p1','e1','s1','b1','b2','ses','test')"),
  ]);
  const e = (await getOfflineStudent(db, 's1', today))!.enrollments[0]!;
  expect(e).toMatchObject({ batch: 'Class Two', currentBatchId: 'b2', batchId: 'b1' });
  expect((await studentFacts(db, 's1'))!.batch).toBe('Class Two');
  expect((await ratingTargets(db, ['s1'], '2026-12')).map((t) => t.teacherId)).toEqual(['t2']);
});

it('keeps a student who was not promoted again in their last class when a new session starts, and tells the promoted ones', async () => {
  await db.batch([
    db.prepare("INSERT INTO academic_sessions(id,name,starts_on,ends_on,status,created_by) VALUES('y1','2026','2026-01-01','2026-12-31','active','test'),('y2','2027','2027-01-01','2027-12-31','planned','test')"),
    db.prepare("INSERT INTO offline_batches(id,course_id,name) VALUES('b3','dept_hifz','Class Three')"),
    db.prepare(`INSERT INTO academic_promotions(id,enrollment_id,student_id,from_batch_id,to_batch_id,to_session_id,next_roll,created_by) VALUES
      ('p1','e1','s1','b1','b2','y1','7','test'),('p2','e2','s2','b1','b2','y1','','test'),('p3','e2','s2','b2','b3','y2','','test')`),
  ]);
  const now = async (id: string) => (await getOfflineStudent(db, id, today))!.enrollments[0]!;
  expect([(await now('s1')).batch, (await now('s2')).batch]).toEqual(['Class Two', 'Class Two']);
  expect(await activateAcademicSession(db, actor, 'y2')).toBe(true);
  expect([(await now('s1')).batch, (await now('s1')).currentRoll, (await now('s2')).batch]).toEqual(['Class Two', '7', 'Class Three']);
  expect((await roster(db, 'b2', today)).map((r) => [r.studentId, r.roll])).toEqual([['s1', '7']]);
  expect((await bell('s2')).map((n) => n.title)).toEqual(['নতুন ক্লাস: Class Three']);
  expect(await bell('s1')).toEqual([]);
});

describe('coming to live in and leaving', () => {
  const apply = (residence: string) =>
    db.prepare(`INSERT INTO admission_applications(id,app_no,student_name,phone,guardian_name,birth_date,desired_class,residence,status,student_id) VALUES('a1',1,'One','01700000001','G','2015-01-01','Hifz',?,'accepted','s1')`).bind(residence).run();

  it('lists an accepted resident until a room is given, and not again after they leave it', async () => {
    await apply('resident');
    await db.prepare("INSERT INTO residential_rooms(id,name,capacity,created_by) VALUES('r1','Room 1',2,'test')").run();
    expect((await waitingForRoom(db)).map((s) => s.id)).toEqual(['s1']);
    expect((await workCounts(db, today)).waitingForRoom).toBe(1);
    const stay = await placeResident(db, actor, form({ roomId: 'r1', studentNo: 'MI-0001' }), today);
    if (!stay.ok) throw new Error(stay.error);
    expect(await waitingForRoom(db)).toEqual([]);
    expect(await billResidence(db, actor, form({ stayId: stay.value, enrollmentId: 'e1', period: '2026-12', amount: '500', dueDate: today, confirm: 'yes' }), today)).toMatchObject({ ok: true });
    expect((await bell('s1')).map((n) => n.link)).toEqual(['/account/offline/fees']);

    expect(await transferClearance(db, 's1', today)).toMatchObject({ stay: { id: stay.value, name: 'Room 1' }, activeEnrollments: 1 });
    await releaseResident(db, actor, stay.value, today);
    expect(await endEnrollments(db, actor, 's1', 'dropped')).toBe(1);
    expect(await transferClearance(db, 's1', today)).toMatchObject({ stay: null, activeEnrollments: 0 });
    expect(await waitingForRoom(db)).toEqual([]);
  });

  it('says that nothing is owed only when nothing is', () => {
    const facts = { name: 'One', code: '', course: '', batch: '', since: '' };
    expect(certificateTemplate('transfer', facts).body).toContain('পাওনা নেই');
    expect(certificateTemplate('transfer', facts, false).body).not.toContain('পাওনা');
  });

  it('does not ask for a room for a day student', async () => {
    await apply('non_resident');
    expect(await waitingForRoom(db)).toEqual([]);
  });

  it('keeps a library fine on the last enrollment of a student who left', async () => {
    const book = await saveBook(db, actor, null, { title: 'Kitab', author: '', category: '', shelf: '', copies: 1, accessionNo: null, isbn: '' });
    if (!book.ok) throw new Error(book.error);
    const loan = await issueBook(db, actor, { bookId: book.value, borrowerKind: 'student', borrowerId: 's1', dueOn: '2026-11-25', note: '' }, '2026-11-20');
    if (!loan.ok) throw new Error(loan.error);
    await endEnrollments(db, actor, 's1', 'completed');
    expect(await returnBook(db, actor, loan.value, today, 5, false)).toMatchObject({ ok: true, value: { charged: true } });
    expect(await db.prepare("SELECT count(*) AS n FROM offline_charges WHERE enrollment_id = 'e1' AND source_key LIKE 'library:%'").first()).toEqual({ n: 1 });
  });
});

it('links a gift to its accounts voucher, and frees it when the voucher is voided', async () => {
  const fund = { id: 'gift-fund' };
  await db.prepare("INSERT INTO funds(id,slug,title) VALUES('gift-fund','gift-fund','Test Fund') ON CONFLICT DO NOTHING").run();
  const account = (await db.prepare('SELECT id FROM acc_accounts LIMIT 1').first<{ id: string }>())!;
  const gift = await recordManualDonation(db, actor, { fundId: fund.id, amountTaka: 500, paidOn: today, method: 'cash', name: 'Test Giver', phone: '', onBehalf: '', note: '', anonymous: false, nonce: crypto.randomUUID() } as never);
  if (!gift.ok) throw new Error(gift.error);
  expect((await depositVouchers(db, [gift.reference])).size).toBe(0);
  const entry = await recordEntry(db, actor, { kind: 'income', amountMinor: 50000, day: today, accountId: account.id, fromAccountId: null, projectId: null, fundId: null, category: '', party: '', description: '', reference: 'BANK-1', nonce: null, donationReference: gift.reference } as never);
  if (!entry.ok) throw new Error(entry.error);
  expect((await depositVouchers(db, [gift.reference])).get(gift.reference)?.id).toBe(entry.value.id);
  expect(await voidDonation(db, actor, gift.reference, 'Written twice')).toBe(false);
  await voidEntry(db, actor, entry.value.id, 'Wrong entry');
  expect((await depositVouchers(db, [gift.reference])).size).toBe(0);
  expect(await voidDonation(db, actor, gift.reference, 'Written twice')).toBe(true);
});

it('has a Bangla name for every action the site writes to the audit log', () => {
  const files = import.meta.glob(['../src/**/*.ts', '../src/**/*.astro'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const missing = new Set<string>();
  for (const source of Object.values(files))
    for (const call of source.matchAll(/\blog\(\s*(?:db|env\.DB),\s*[^,]+,\s*(.{0,120})/g))
      for (const m of call[1]!.matchAll(/'([a-z_]+(?:\.[a-z_]+)+)'/g)) if (!ACTION_BN[m[1]!]) missing.add(m[1]!);
  expect(Object.keys(files).length).toBeGreaterThan(50);
  expect([...missing]).toEqual([]);
});
