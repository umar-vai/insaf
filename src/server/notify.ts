import { bnDigits, taka } from '../lib/format';
import { dayBn } from '../lib/offline';
import { newId, runBatches } from './ops-util';

// Writing one portal notification per person. Kept apart from
// notifications.ts (groups, SMS, the inbox) so that the fee ledger, tickets
// and the library can use it without importing the messaging modules.

type NoticeInput = { title: string; body?: string; link?: string; sourceKey: string };

const clean = (n: NoticeInput) => ({
  title: n.title.trim().slice(0, 160),
  body: (n.body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1000),
  // Only links inside this site, so a message cannot send someone elsewhere.
  link: n.link && /^\/[a-z0-9/_?=&.%-]*$/i.test(n.link) && !n.link.startsWith('//') ? n.link.slice(0, 300) : '',
  sourceKey: n.sourceKey.slice(0, 120),
});

/** Adds a notification for each student once (per source key). Returns how many were new. */
export async function notifyStudents(db: D1Database, actor: string, studentIds: readonly string[], n: NoticeInput): Promise<number> {
  const ids = [...new Set(studentIds.filter(Boolean))];
  if (!ids.length || !n.title.trim()) return 0;
  const v = clean(n);
  return runBatches(
    db,
    ids.map((sid) =>
      db
        .prepare(
          `INSERT INTO portal_notifications (id, recipient_kind, offline_student_id, title, body, link, source_key, created_by)
           VALUES (?, 'student', ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .bind(newId('ntf'), sid, v.title, v.body, v.link, v.sourceKey, actor),
    ),
  );
}

export async function notifyTeachers(db: D1Database, actor: string, teacherIds: readonly string[], n: NoticeInput): Promise<number> {
  const ids = [...new Set(teacherIds.filter(Boolean))];
  if (!ids.length || !n.title.trim()) return 0;
  const v = clean(n);
  return runBatches(
    db,
    ids.map((tid) =>
      db
        .prepare(
          `INSERT INTO portal_notifications (id, recipient_kind, teacher_id, title, body, link, source_key, created_by)
           VALUES (?, 'teacher', ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .bind(newId('ntf'), tid, v.title, v.body, v.link, v.sourceKey, actor),
    ),
  );
}

/** Tells the student (and guardian) that something was added to their fees. */
export const notifyCharge = (db: D1Database, actor: string, studentId: string, c: { id: string; label: string; amountMinor: number; dueDate: string }) =>
  notifyStudents(db, actor, [studentId], {
    title: `ফি যোগ হয়েছে: ${c.label}`,
    body: `${taka(c.amountMinor)}, জমা দেওয়ার শেষ দিন ${dayBn(c.dueDate)}।`,
    link: '/account/offline/fees',
    sourceKey: `charge:${c.id}`,
  });

/** Tells them a receipt they were given no longer counts. */
export const notifyVoidedReceipt = (db: D1Database, actor: string, studentId: string, p: { id: string; receiptNo: number; amountMinor: number }) =>
  notifyStudents(db, actor, [studentId], {
    title: `রসিদ নং ${bnDigits(p.receiptNo)} বাতিল হয়েছে`,
    body: `${taka(p.amountMinor)} জমার এই রসিদ আর হিসাবে ধরা হবে না। কিছু জানার থাকলে অফিসে যোগাযোগ করুন।`,
    link: '/account/offline/fees',
    sourceKey: `receipt-void:${p.id}`,
  });
