// Small helpers shared by the Phase 4 school operations modules
// (fee bills, library, certificates, staff attendance, student leave,
// admission inquiries, portal notifications).

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export const text = (form: FormData, k: string, max = 200) => String(form.get(k) ?? '').trim().slice(0, max);
export const longText = (form: FormData, k: string, max = 2000) => String(form.get(k) ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
/** Bangla digits to English, spaces and dashes removed. */
export const cleanPhone = (s: string) => s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[\s-]/g, '');
export const PHONE = /^\+?[0-9]{6,15}$/;
/** Whole number from Bangla or English digits, or null. */
export function wholeNumber(raw: unknown): number | null {
  const s = String(raw ?? '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[,\s]/g, '');
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}
/** Days from a to b ("YYYY-MM-DD"), b minus a. */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** "?, ?, ?" for an IN list. */
export const marks = (n: number) => Array.from({ length: n }, () => '?').join(',');

/**
 * The promotion that decides where an enrollment sits now: the one into the
 * active academic session, else the latest one before it. A student who was not
 * promoted when a new session began stays in the class they were in, not in
 * the class they were first admitted to. Planned sessions never count.
 * Use with an enrollment aliased as e.
 */
export const PLACEMENT_ID = `(SELECT pl.id FROM academic_promotions pl JOIN academic_sessions ps ON ps.id = pl.to_session_id AND ps.status IN ('active','archived')
  WHERE pl.enrollment_id = e.id ORDER BY ps.status = 'active' DESC, ps.starts_on DESC, pl.created_at DESC, pl.id DESC LIMIT 1)`;

/** The batch an enrollment (aliased e) sits in now: its placement above, else the enrollment's own batch. */
export const EFFECTIVE_BATCH = `coalesce((SELECT pb.to_batch_id FROM academic_promotions pb WHERE pb.id = ${PLACEMENT_ID}), e.batch_id)`;

/** Runs prepared statements in groups D1 accepts, returning the rows changed. */
export async function runBatches(db: D1Database, statements: D1PreparedStatement[], size = 50): Promise<number> {
  let changed = 0;
  for (let i = 0; i < statements.length; i += size) {
    const out = await db.batch(statements.slice(i, i + size));
    changed += out.reduce((a, o) => a + (o.meta.changes ?? 0), 0);
  }
  return changed;
}
