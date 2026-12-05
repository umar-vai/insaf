/**
 * The madrasa's performance inside a date range: admissions, fees received,
 * spending and attendance. Each figure uses the day its own event happened
 * (application received, student added, fee received, expense spent, class
 * held), in Dhaka time, both ends included. Live state (active students, what
 * is owed now) is kept apart in `offlineOverview` and is never filtered by range.
 */
const DAY = (col: string) => `substr(datetime(${col}, '+6 hours'), 1, 10)`;

export type PeriodOverview = {
  applications: number;
  accepted: number;
  rejected: number;
  newStudents: number;
  feesMinor: number;
  payments: number;
  expenseMinor: number;
  present: number;
  late: number;
  absent: number;
  leave: number;
  /** Present or late, out of days where the student was expected (leave is not counted). Null when no class was marked. */
  attendanceRate: number | null;
  feesByDay: Map<string, number>;
  byCourse: { label: string; minor: number; count: number }[];
};

export async function periodOverview(db: D1Database, from: string, to: string): Promise<PeriodOverview> {
  const [apps, students, fees, byDay, byCourse, spent, att] = await db.batch([
    db.prepare(
      `SELECT count(CASE WHEN ${DAY('created_at')} BETWEEN ?1 AND ?2 THEN 1 END) AS received,
              count(CASE WHEN status = 'accepted' AND decided_at IS NOT NULL AND ${DAY('decided_at')} BETWEEN ?1 AND ?2 THEN 1 END) AS accepted,
              count(CASE WHEN status = 'rejected' AND decided_at IS NOT NULL AND ${DAY('decided_at')} BETWEEN ?1 AND ?2 THEN 1 END) AS rejected
       FROM admission_applications`,
    ).bind(from, to),
    db.prepare(`SELECT count(*) AS n FROM offline_students WHERE ${DAY('created_at')} BETWEEN ?1 AND ?2`).bind(from, to),
    db.prepare(`SELECT coalesce(sum(amount_minor), 0) AS v, count(*) AS n FROM offline_payments WHERE voided_at IS NULL AND paid_on BETWEEN ?1 AND ?2`).bind(from, to),
    db.prepare(`SELECT paid_on AS day, sum(amount_minor) AS v FROM offline_payments WHERE voided_at IS NULL AND paid_on BETWEEN ?1 AND ?2 GROUP BY paid_on`).bind(from, to),
    db
      .prepare(
        `SELECT c.title AS label, sum(p.amount_minor) AS minor, count(*) AS count FROM offline_payments p
         JOIN offline_enrollments e ON e.id = p.enrollment_id JOIN offline_courses c ON c.id = e.course_id
         WHERE p.voided_at IS NULL AND p.paid_on BETWEEN ?1 AND ?2 GROUP BY c.id ORDER BY minor DESC`,
      )
      .bind(from, to),
    db.prepare(`SELECT coalesce(sum(amount_minor), 0) AS v FROM expenses WHERE voided_at IS NULL AND status = 'approved' AND spent_on BETWEEN ?1 AND ?2`).bind(from, to),
    db.prepare(
      `SELECT count(CASE WHEN status = 'present' THEN 1 END) AS present, count(CASE WHEN status = 'late' THEN 1 END) AS late,
              count(CASE WHEN status = 'absent' THEN 1 END) AS absent, count(CASE WHEN status = 'leave' THEN 1 END) AS leave
       FROM offline_attendance WHERE day BETWEEN ?1 AND ?2`,
    ).bind(from, to),
  ]);
  const a = apps!.results[0] as { received: number; accepted: number; rejected: number };
  const f = fees!.results[0] as { v: number; n: number };
  const t = att!.results[0] as { present: number; late: number; absent: number; leave: number };
  const expected = t.present + t.late + t.absent;
  return {
    applications: a.received,
    accepted: a.accepted,
    rejected: a.rejected,
    newStudents: (students!.results[0] as { n: number }).n,
    feesMinor: f.v,
    payments: f.n,
    expenseMinor: (spent!.results[0] as { v: number }).v,
    ...t,
    attendanceRate: expected ? Math.round(((t.present + t.late) / expected) * 1000) / 10 : null,
    feesByDay: new Map((byDay!.results as { day: string; v: number }[]).map((r) => [r.day, r.v])),
    byCourse: byCourse!.results as { label: string; minor: number; count: number }[],
  };
}
