import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Money is always stored as integer poisha (1 BDT = 100 minor units).

const timestamp = (name: string) =>
  text(name)
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);


export const students = sqliteTable(
  'students',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull().default(''),
    phone: text('phone'),
    googleSub: text('google_sub').unique(),
    legacyWpUserId: integer('legacy_wp_user_id').unique(),
    /**
     * PBKDF2 hash for signing in with a mobile number (or email) and a
     * password the office gives out. Null: this account signs in with Google only.
     */
    passwordHash: text('password_hash'),
    createdAt: timestamp('created_at'),
    lastLoginAt: text('last_login_at'),
  },
  (t) => [uniqueIndex('students_email_idx').on(sql`lower(${t.email})`), index('students_created_idx').on(t.createdAt)],
);

// ---- Donations ------------------------------------------------------------------

/**
 * A fund people give to (general, zakat, land purchase...). goal_minor, when
 * set, shows a progress bar; the raised amount always comes from paid donations.
 */
export const funds = sqliteTable('funds', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  /** What the admin typed (simple Markdown) for the fund's page. */
  storyText: text('story_text').notNull().default(''),
  coverKey: text('cover_key'),
  goalMinor: integer('goal_minor'),
  /** For member funds: how many members are wanted (e.g. 200 land donors). */
  memberGoal: integer('member_goal'),
  /** Quick amounts on the form in taka, comma separated ("500,1000,2000"). */
  presetAmounts: text('preset_amounts').notNull().default('500,1000,2000,5000,10000'),
  status: text('status', { enum: ['active', 'hidden'] }).notNull().default('active'),
  position: integer('position').notNull().default(0),
  legacyWpId: integer('legacy_wp_id').unique(),
  createdAt: timestamp('created_at'),
});

/**
 * One gift. Online gifts count only after SSLCommerz's validation API confirms
 * them (status paid). Gifts handed to the office (cash, bank) are recorded by
 * staff with gateway 'manual' and count at once. Never deleted: a wrong manual
 * entry is voided with a reason.
 */
export const donations = sqliteTable(
  'donations',
  {
    id: text('id').primaryKey(),
    /** SSLCommerz tran_id ("DN-..."), the old plugin's "DMP..." or "MN-..." for manual. */
    reference: text('reference').notNull().unique(),
    /** Serial receipt number (RCP-000001), given once when the gift first counts as paid. */
    receiptNo: integer('receipt_no'),
    fundId: text('fund_id')
      .notNull()
      .references(() => funds.id),
    amountMinor: integer('amount_minor').notNull(),
    donorName: text('donor_name').notNull(),
    donorPhone: text('donor_phone').notNull().default(''),
    donorEmail: text('donor_email').notNull().default(''),
    /** "On behalf of": a parent, someone who passed away... */
    onBehalf: text('on_behalf').notNull().default(''),
    /** Hide the name in public lists. */
    anonymous: integer('anonymous', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: ['pending', 'paid', 'failed', 'cancelled', 'review'] })
      .notNull()
      .default('pending'),
    gateway: text('gateway', { enum: ['sslcommerz', 'manual'] }).notNull().default('sslcommerz'),
    /** For manual gifts: cash, bank, bkash... For online: the card or wallet SSLCommerz reports. */
    method: text('method').notNull().default(''),
    valId: text('val_id'),
    bankTranId: text('bank_tran_id'),
    reviewReason: text('review_reason'),
    /** Where the donor came from (ads): utm_source and utm_campaign of the landing URL. */
    utmSource: text('utm_source').notNull().default(''),
    utmCampaign: text('utm_campaign').notNull().default(''),
    note: text('note').notNull().default(''),
    recordedBy: text('recorded_by'),
    nonce: text('nonce'),
    voidedAt: text('voided_at'),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
    paidAt: text('paid_at'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [
    index('donations_fund_idx').on(t.fundId, t.status, t.paidAt),
    index('donations_status_idx').on(t.status, t.createdAt),
    index('donations_phone_idx').on(t.donorPhone),
    index('donations_paid_idx').on(t.paidAt),
    uniqueIndex('donations_nonce_idx').on(t.nonce),
    check('donations_amount_check', sql`${t.amountMinor} > 0`),
  ],
);

/** What the payment gateway told us about a donation, kept for disputes. */
export const donationEvents = sqliteTable(
  'donation_events',
  {
    id: text('id').primaryKey(),
    donationId: text('donation_id').references(() => donations.id),
    kind: text('kind').notNull(),
    detailJson: text('detail_json').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('donation_events_donation_idx').on(t.donationId, t.createdAt)],
);

/** The story of a fund told over time: "land registered", "first wall up"... */
export const fundUpdates = sqliteTable(
  'fund_updates',
  {
    id: text('id').primaryKey(),
    fundId: text('fund_id')
      .notNull()
      .references(() => funds.id),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    imageKey: text('image_key'),
    happenedOn: text('happened_on').notNull(),
    status: text('status', { enum: ['published', 'hidden'] }).notNull().default('published'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('fund_updates_fund_idx').on(t.fundId, t.status, t.happenedOn)],
);



/**
 * One time sign-in codes sent by email. Only a keyed hash of the code is
 * stored; a row is deleted once used.
 */
export const loginCodes = sqliteTable(
  'login_codes',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: text('expires_at').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('login_codes_email_idx').on(t.email, t.createdAt)],
);


/** People besides the owners (ADMIN_EMAILS) who may use /admin. */
export const staff = sqliteTable('staff', {
  email: text('email').primaryKey(),
  addedBy: text('added_by').notNull(),
  /** Which part of the admin they may use: online courses, offline courses, or both. */
  scope: text('scope', { enum: ['all', 'online', 'offline'] }).notNull().default('all'),
  /** "module:level,..." (see MODULES and LEVELS in server/staff.ts). Empty: worked out from scope. */
  modules: text('modules').notNull().default(''),
  name: text('name').notNull().default(''),
  /** The ready made role picked on the team page (admin, manager, accountant, office, content, teacher, viewer, custom). */
  role: text('role').notNull().default('custom'),
  /** online, offline or both: the part the role was given for. */
  area: text('area').notNull().default('both'),
  createdAt: timestamp('created_at'),
});

/** Every change made in the admin: who, what, to which record. */
export const adminEvents = sqliteTable(
  'admin_events',
  {
    id: text('id').primaryKey(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detailJson: text('detail_json').notNull().default('{}'),
    /** The address the change came from (CF-Connecting-IP), when known. */
    ip: text('ip').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('admin_events_actor_idx').on(t.actor, t.createdAt), index('admin_events_target_idx').on(t.target, t.createdAt), index('admin_events_created_idx').on(t.createdAt)],
);


/**
 * Blog articles written in the admin. body_html is always sanitized on save
 * (src/lib/blog-html.ts); covers and inline images live under uploads/blog/.
 */
export const blogPosts = sqliteTable(
  'blog_posts',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    excerpt: text('excerpt').notNull().default(''),
    bodyHtml: text('body_html').notNull().default(''),
    coverKey: text('cover_key'),
    category: text('category').notNull().default(''),
    status: text('status', { enum: ['draft', 'published'] })
      .notNull()
      .default('draft'),
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
    authorName: text('author_name').notNull().default(''),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    legacyWpId: integer('legacy_wp_id').unique(),
    publishedAt: text('published_at'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [index('blog_posts_status_idx').on(t.status, t.publishedAt)],
);


// ---- Offline courses (taught in person; the ledger kept on paper before) ----

/** A course taught in person. Nothing about it is shown on the public site. */
export const offlineCourses = sqliteTable('offline_courses', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  feeMinor: integer('fee_minor').notNull(),
  admissionFeeMinor: integer('admission_fee_minor').notNull().default(0),
  /** Length in months (1 = one month, 12 = one year). */
  durationMonths: integer('duration_months').notNull(),
  note: text('note').notNull().default(''),
  status: text('status', { enum: ['active', 'archived'] }).notNull().default('active'),
  /** The accounts project this department's fees count under (0004). */
  projectId: text('project_id'),
  createdAt: timestamp('created_at'),
});

/** A teacher or staff member who teaches offline batches. */
export const teachers = sqliteTable('teachers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  /** Gmail for signing in to the teacher panel later. */
  email: text('email').notNull().default(''),
  subject: text('subject').notNull().default(''),
  /** Monthly basic pay in poisha. */
  basicPayMinor: integer('basic_pay_minor').notNull().default(0),
  joinedOn: text('joined_on').notNull().default(''),
  /** teacher: teaches batches. staff: office staff, on the payroll but without classes. */
  role: text('role', { enum: ['teacher', 'staff'] }).notNull().default('teacher'),
  status: text('status', { enum: ['active', 'inactive'] }).notNull().default('active'),
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at'),
});

/**
 * A group of students of one offline course who meet at the same time.
 * days: comma separated weekday numbers, 0 = Sunday ... 6 = Saturday.
 * Times are "HH:MM" in Dhaka time.
 */
export const offlineBatches = sqliteTable(
  'offline_batches',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => offlineCourses.id),
    name: text('name').notNull(),
    kind: text('kind').notNull().default(''),
    days: text('days').notNull().default(''),
    startTime: text('start_time').notNull().default(''),
    endTime: text('end_time').notNull().default(''),
    teacherId: text('teacher_id').references(() => teachers.id),
    room: text('room').notNull().default(''),
    startDate: text('start_date').notNull().default(''),
    status: text('status', { enum: ['active', 'archived'] }).notNull().default('active'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('offline_batches_course_idx').on(t.courseId), index('offline_batches_teacher_idx').on(t.teacherId)],
);

/** A person enrolled in an offline course. Separate from website students: no email or login. */
export const offlineStudents = sqliteTable(
  'offline_students',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    guardianPhone: text('guardian_phone').notNull().default(''),
    address: text('address').notNull().default(''),
    note: text('note').notNull().default(''),
    /** Gmail for signing in to the student panel later. Empty until given. */
    email: text('email').notNull().default(''),
    /** Running ID number shown as MI-0001, for searching and the ID card. */
    studentNo: integer('student_no'),
    /** blocked: cannot open the student panel; the office keeps the record. */
    status: text('status', { enum: ['active', 'blocked'] }).notNull().default('active'),
    blockedReason: text('blocked_reason').notNull().default(''),
    /** Private R2 key of the photo from the admission form (shown on the ID card). */
    photoKey: text('photo_key').notNull().default(''),
    /** The admission application this student came from, if any. */
    applicationId: text('application_id'),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('offline_students_phone_idx').on(t.phone), uniqueIndex('offline_students_no_idx').on(t.studentNo)],
);

/**
 * One student in one offline course. Fees are copied from the course when
 * enrolling, so later fee changes do not rewrite what was agreed.
 * planMonths: 0 = pay everything at once, else one installment every N months.
 */
export const offlineEnrollments = sqliteTable(
  'offline_enrollments',
  {
    id: text('id').primaryKey(),
    studentId: text('student_id')
      .notNull()
      .references(() => offlineStudents.id),
    courseId: text('course_id')
      .notNull()
      .references(() => offlineCourses.id),
    /** Free text from before batches existed; new enrollments use batchId. */
    batch: text('batch').notNull().default(''),
    batchId: text('batch_id').references(() => offlineBatches.id),
    roll: text('roll').notNull().default(''),
    startDate: text('start_date').notNull(),
    feeMinor: integer('fee_minor').notNull(),
    admissionFeeMinor: integer('admission_fee_minor').notNull().default(0),
    discountMinor: integer('discount_minor').notNull().default(0),
    durationMonths: integer('duration_months').notNull(),
    planMonths: integer('plan_months').notNull(),
    status: text('status', { enum: ['active', 'completed', 'dropped'] }).notNull().default('active'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    index('offline_enrollments_student_idx').on(t.studentId),
    index('offline_enrollments_course_idx').on(t.courseId),
    index('offline_enrollments_batch_idx').on(t.batchId),
  ],
);

/** Money received. Never deleted: a mistaken entry is voided with a reason. */
export const offlinePayments = sqliteTable(
  'offline_payments',
  {
    id: text('id').primaryKey(),
    receiptNo: integer('receipt_no').notNull(),
    enrollmentId: text('enrollment_id')
      .notNull()
      .references(() => offlineEnrollments.id),
    allocationKey: text('allocation_key').notNull().default(''),
    allocationLabel: text('allocation_label').notNull().default(''),
    postedAccountId: text('posted_account_id'),
    postedProjectId: text('posted_project_id'),
    amountMinor: integer('amount_minor').notNull(),
    paidOn: text('paid_on').notNull(),
    method: text('method', { enum: ['cash', 'bkash', 'nagad', 'rocket', 'bank', 'other', 'online'] }).notNull(),
    reference: text('reference').notNull().default(''),
    note: text('note').notNull().default(''),
    recordedBy: text('recorded_by').notNull(),
    /** Random value from the form, so a double click or resend saves only once. */
    nonce: text('nonce'),
    voidedAt: text('voided_at'),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    uniqueIndex('offline_payments_receipt_idx').on(t.receiptNo),
    uniqueIndex('offline_payments_nonce_idx').on(t.nonce),
    index('offline_payments_enrollment_idx').on(t.enrollmentId),
    index('offline_payments_paid_idx').on(t.paidOn),
    index('offline_payments_created_idx').on(t.createdAt),
  ],
);

export const offlinePaymentAllocations = sqliteTable('offline_payment_allocations', {
  paymentId: text('payment_id').notNull().references(() => offlinePayments.id, { onDelete: 'cascade' }),
  allocationKey: text('allocation_key').notNull(),
  label: text('label').notNull(),
  amountMinor: integer('amount_minor').notNull(),
}, (t) => [
  primaryKey({ columns: [t.paymentId, t.allocationKey] }),
  check('offline_payment_allocations_positive', sql`${t.amountMinor} > 0`),
]);

/** One student's attendance in one batch on one day. Saving again replaces it. */
export const offlineAttendance = sqliteTable(
  'offline_attendance',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => offlineBatches.id),
    enrollmentId: text('enrollment_id')
      .notNull()
      .references(() => offlineEnrollments.id),
    day: text('day').notNull(),
    status: text('status', { enum: ['present', 'absent', 'late', 'leave'] }).notNull(),
    markedBy: text('marked_by').notNull(),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [uniqueIndex('offline_attendance_one_idx').on(t.enrollmentId, t.day), index('offline_attendance_batch_idx').on(t.batchId, t.day)],
);

/** Money spent by the institute. Never deleted: a wrong entry is voided with a reason. */
export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    spentOn: text('spent_on').notNull(),
    category: text('category').notNull(),
    postedAccountId: text('posted_account_id'),
    studentId: text('student_id').references(() => offlineStudents.id),
    amountMinor: integer('amount_minor').notNull(),
    description: text('description').notNull().default(''),
    method: text('method').notNull().default('cash'),
    /** Voucher photo in R2 under private/vouchers/, shown only in the admin. */
    voucherKey: text('voucher_key'),
    recordedBy: text('recorded_by').notNull(),
    /** Large expenses wait for the owner; only approved ones count in the accounts. */
    status: text('status', { enum: ['approved', 'pending', 'rejected'] }).notNull().default('approved'),
    decidedBy: text('decided_by'),
    decidedAt: text('decided_at'),
    nonce: text('nonce'),
    voidedAt: text('voided_at'),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
    /** Debit voucher number shown as DV-0001 (0004). Payroll expenses have none. */
    voucherNo: integer('voucher_no'),
    projectId: text('project_id'),
    fundId: text('fund_id'),
    /** Who was paid. */
    party: text('party').notNull().default(''),
    /** First approval step of a large expense (accounts full); the owner gives the second. */
    checkedBy: text('checked_by'),
    checkedAt: text('checked_at'),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('expenses_spent_idx').on(t.spentOn), index('expenses_status_idx').on(t.status), uniqueIndex('expenses_nonce_idx').on(t.nonce), check('expenses_amount_check', sql`${t.amountMinor} > 0`)],
);

/**
 * A notice. audience says who sees it:
 *  online: every website student; course: students of one online course (targetId)
 *  offline: everyone offline; offline_students; offline_teachers; batch: one offline batch (targetId)
 */
export const notices = sqliteTable(
  'notices',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    audience: text('audience', { enum: ['online', 'course', 'offline', 'offline_students', 'offline_teachers', 'batch', 'offline_student', 'teacher'] }).notNull(),
    targetId: text('target_id').notNull().default(''),
    pinned: integer('pinned').notNull().default(0),
    /** An attached file (PDF or picture) in R2 under private/notices/. */
    fileKey: text('file_key'),
    fileName: text('file_name'),
    contentType: text('content_type'),
    status: text('status', { enum: ['published', 'hidden'] }).notNull().default('published'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('notices_audience_idx').on(t.audience, t.status, t.createdAt)],
);

// ---- Office rules, leave, payroll, materials, online fee payments (0013) ----

/** Rules the owner can change on the settings page (paid leave, salary basis...). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at'),
});

/**
 * A teacher's leave. Days are counted when payroll is made: approved days
 * up to the monthly paid allowance are paid, the rest unpaid. An owner can
 * approve a leave as unpaid from the start (kind = 'unpaid').
 */
export const leaveRequests = sqliteTable(
  'leave_requests',
  {
    id: text('id').primaryKey(),
    teacherId: text('teacher_id')
      .notNull()
      .references(() => teachers.id),
    fromDay: text('from_day').notNull(),
    toDay: text('to_day').notNull(),
    reason: text('reason').notNull().default(''),
    kind: text('kind', { enum: ['normal', 'unpaid'] }).notNull().default('normal'),
    status: text('status', { enum: ['pending', 'approved', 'rejected', 'cancelled'] }).notNull().default('pending'),
    decidedBy: text('decided_by'),
    decidedAt: text('decided_at'),
    decisionNote: text('decision_note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('leave_teacher_idx').on(t.teacherId, t.fromDay), index('leave_status_idx').on(t.status)],
);

/** One teacher's salary for one month ("YYYY-MM"). draft -> approved -> paid. */
export const payroll = sqliteTable(
  'payroll',
  {
    id: text('id').primaryKey(),
    teacherId: text('teacher_id')
      .notNull()
      .references(() => teachers.id),
    month: text('month').notNull(),
    basicMinor: integer('basic_minor').notNull(),
    /** The days the deduction is divided by (class days, 30 or days in the month). */
    workDays: integer('work_days').notNull(),
    leaveDays: integer('leave_days').notNull().default(0),
    paidLeaveDays: integer('paid_leave_days').notNull().default(0),
    unpaidDays: integer('unpaid_days').notNull().default(0),
    deductionMinor: integer('deduction_minor').notNull().default(0),
    bonusMinor: integer('bonus_minor').notNull().default(0),
    otherDeductionMinor: integer('other_deduction_minor').notNull().default(0),
    netMinor: integer('net_minor').notNull(),
    basis: text('basis').notNull(),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['draft', 'approved', 'paid'] }).notNull().default('draft'),
    approvedBy: text('approved_by'),
    approvedAt: text('approved_at'),
    paidOn: text('paid_on'),
    paidMethod: text('paid_method'),
    expenseId: text('expense_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [uniqueIndex('payroll_one_idx').on(t.teacherId, t.month), index('payroll_month_idx').on(t.month)],
);

/** Notes, files and links a teacher or the office shares with one batch. */
export const batchMaterials = sqliteTable(
  'batch_materials',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => offlineBatches.id),
    title: text('title').notNull(),
    /** A web link (Google Drive, YouTube) or a file in R2 under private/materials/. */
    url: text('url'),
    fileKey: text('file_key'),
    fileName: text('file_name'),
    contentType: text('content_type'),
    sizeBytes: integer('size_bytes'),
    createdBy: text('created_by').notNull(),
    hidden: integer('hidden').notNull().default(0),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('batch_materials_batch_idx').on(t.batchId, t.createdAt)],
);

/**
 * An offline student paying fees online through SSLCommerz. The amount comes
 * from the server; the money counts only after SSLCommerz's validation API
 * confirms it, and then becomes an ordinary offline payment (receipt).
 */
export const offlineOnlinePayments = sqliteTable(
  'offline_online_payments',
  {
    id: text('id').primaryKey(),
    /** SSLCommerz tran_id, starting "TF-". */
    reference: text('reference').notNull().unique(),
    enrollmentId: text('enrollment_id')
      .notNull()
      .references(() => offlineEnrollments.id),
    studentId: text('student_id')
      .notNull()
      .references(() => students.id),
    allocationKey: text('allocation_key').notNull().default(''),
    resolutionKind: text('resolution_kind').notNull().default(''),
    resolutionReference: text('resolution_reference').notNull().default(''),
    amountMinor: integer('amount_minor').notNull(),
    status: text('status', { enum: ['pending', 'paid', 'failed', 'cancelled', 'review', 'resolved'] }).notNull().default('pending'),
    valId: text('val_id'),
    bankTranId: text('bank_tran_id'),
    cardType: text('card_type'),
    paymentId: text('payment_id'),
    reviewReason: text('review_reason'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [index('ofop_enrollment_idx').on(t.enrollmentId), index('ofop_status_idx').on(t.status), check('ofop_amount_check', sql`${t.amountMinor} > 0`)],
);

/**
 * A student's monthly rating of a teacher (1 to 5 on each question). Only
 * the office sees ratings; teachers never see who gave what.
 */
export const teacherRatings = sqliteTable(
  'teacher_ratings',
  {
    id: text('id').primaryKey(),
    offlineStudentId: text('offline_student_id')
      .notNull()
      .references(() => offlineStudents.id),
    teacherId: text('teacher_id')
      .notNull()
      .references(() => teachers.id),
    batchId: text('batch_id')
      .notNull()
      .references(() => offlineBatches.id),
    month: text('month').notNull(),
    teaching: integer('teaching').notNull(),
    punctuality: integer('punctuality').notNull(),
    behaviour: integer('behaviour').notNull(),
    overall: integer('overall').notNull(),
    comment: text('comment').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    uniqueIndex('teacher_ratings_once_idx').on(t.offlineStudentId, t.teacherId, t.month),
    index('teacher_ratings_teacher_idx').on(t.teacherId, t.month),
    check('teacher_ratings_range', sql`${t.teaching} BETWEEN 1 AND 5 AND ${t.punctuality} BETWEEN 1 AND 5 AND ${t.behaviour} BETWEEN 1 AND 5 AND ${t.overall} BETWEEN 1 AND 5`),
  ],
);

// ---- Exams, extra charges, subject teachers, tickets (0016) ----

/** A second (or third) teacher of a batch, for one subject. The batch's own teacher stays its main teacher. */
export const batchTeachers = sqliteTable(
  'batch_teachers',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => offlineBatches.id),
    teacherId: text('teacher_id')
      .notNull()
      .references(() => teachers.id),
    subject: text('subject').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [uniqueIndex('batch_teachers_one_idx').on(t.batchId, t.teacherId), index('batch_teachers_teacher_idx').on(t.teacherId)],
);

/** An exam of one batch. A fee, if any, becomes a charge on each active student of the batch. */
export const offlineExams = sqliteTable(
  'offline_exams',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => offlineBatches.id),
    title: text('title').notNull(),
    subject: text('subject').notNull().default(''),
    examDate: text('exam_date').notNull(),
    startTime: text('start_time').notNull().default(''),
    feeMinor: integer('fee_minor').notNull().default(0),
    note: text('note').notNull().default(''),
    assessorId: text('assessor_id').references(() => teachers.id),
    rosterFrozen: integer('roster_frozen').notNull().default(0),
    status: text('status', { enum: ['scheduled', 'cancelled'] }).notNull().default('scheduled'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('offline_exams_batch_idx').on(t.batchId, t.examDate), index('offline_exams_date_idx').on(t.examDate)],
);

/**
 * Money owed on top of the course fee: an exam fee, a late fee, or anything
 * else the office adds. Never deleted: a wrong one is voided (waived) with a
 * reason. source_key keeps the automatic ones from being added twice
 * ("exam:<id>", "late:<installment number>").
 */
export const offlineCharges = sqliteTable(
  'offline_charges',
  {
    id: text('id').primaryKey(),
    enrollmentId: text('enrollment_id')
      .notNull()
      .references(() => offlineEnrollments.id),
    kind: text('kind', { enum: ['exam', 'late', 'other'] }).notNull(),
    label: text('label').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    dueDate: text('due_date').notNull(),
    sourceKey: text('source_key').notNull(),
    createdBy: text('created_by').notNull(),
    voidedAt: text('voided_at'),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    uniqueIndex('offline_charges_source_idx').on(t.enrollmentId, t.sourceKey),
    index('offline_charges_due_idx').on(t.dueDate),
    check('offline_charges_amount_check', sql`${t.amountMinor} > 0`),
  ],
);

/** A question or problem from an offline student or a teacher, answered by the office. */
export const tickets = sqliteTable(
  'tickets',
  {
    id: text('id').primaryKey(),
    /** Running number shown as #12. */
    ticketNo: integer('ticket_no').notNull(),
    fromKind: text('from_kind', { enum: ['student', 'teacher'] }).notNull(),
    offlineStudentId: text('offline_student_id').references(() => offlineStudents.id),
    teacherId: text('teacher_id').references(() => teachers.id),
    subject: text('subject').notNull(),
    category: text('category').notNull().default('other'),
    /** open: waiting for the office. answered: the office replied. closed: done. */
    status: text('status', { enum: ['open', 'answered', 'closed'] }).notNull().default('open'),
    closedBy: text('closed_by'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [
    uniqueIndex('tickets_no_idx').on(t.ticketNo),
    index('tickets_status_idx').on(t.status, t.updatedAt),
    index('tickets_student_idx').on(t.offlineStudentId),
    index('tickets_teacher_idx').on(t.teacherId),
  ],
);

export const ticketMessages = sqliteTable(
  'ticket_messages',
  {
    id: text('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id),
    authorKind: text('author_kind', { enum: ['student', 'teacher', 'staff'] }).notNull(),
    author: text('author').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('ticket_messages_ticket_idx').on(t.ticketId, t.createdAt)],
);

/**
 * What happened on the site, one row per page view or student action
 * (/admin/visits). day is the Dhaka date. visitor is a hash of the day, the
 * address and the browser, so a visitor counts once a day and no address is
 * stored. Rows older than 15 days are deleted every night.
 */
export const siteActivity = sqliteTable(
  'site_activity',
  {
    id: text('id').primaryKey(),
    day: text('day').notNull(),
    visitor: text('visitor').notNull(),
    studentId: text('student_id'),
    kind: text('kind').notNull(),
    path: text('path').notNull().default(''),
    courseId: text('course_id'),
    lessonId: text('lesson_id'),
    detail: text('detail').notNull().default(''),
    device: text('device').notNull().default(''),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('site_activity_day_idx').on(t.day, t.studentId)],
);


// ---- Academic sessions, promotions and verified guardian access (2026-11) ----
export const academicSessions = sqliteTable('academic_sessions', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  startsOn: text('starts_on').notNull(),
  endsOn: text('ends_on').notNull(),
  status: text('status', { enum: ['planned','active','archived'] }).notNull().default('planned'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [uniqueIndex('academic_sessions_single_active_idx').on(t.status).where(sql`${t.status} = 'active'`)]);
export const academicBatchSessions = sqliteTable('academic_batch_sessions', {
  batchId: text('batch_id').primaryKey().references(() => offlineBatches.id, { onDelete: 'cascade' }),
  sessionId: text('session_id').notNull().references(() => academicSessions.id),
  addedBy: text('added_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [index('academic_batch_sessions_session_idx').on(t.sessionId)]);
export const academicPromotions = sqliteTable('academic_promotions', {
  id: text('id').primaryKey(),
  enrollmentId: text('enrollment_id').notNull().references(() => offlineEnrollments.id),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  fromBatchId: text('from_batch_id').references(() => offlineBatches.id),
  toBatchId: text('to_batch_id').notNull().references(() => offlineBatches.id),
  toSessionId: text('to_session_id').notNull().references(() => academicSessions.id),
  qualifyingExamId: text('qualifying_exam_id').references(() => offlineExams.id),
  reviewedApplication: integer('reviewed_application').notNull().default(0),
  nextRoll: text('next_roll').notNull().default(''),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [
  uniqueIndex('academic_promotions_enrollment_session_unique').on(t.enrollmentId,t.toSessionId),
  index('academic_promotions_student_idx').on(t.studentId,t.toSessionId),
  index('academic_promotions_batch_idx').on(t.toBatchId,t.toSessionId),
]);
export const academicGuardianLinks = sqliteTable('academic_guardian_links', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id, { onDelete: 'cascade' }),
  guardianEmail: text('guardian_email').notNull(),
  guardianName: text('guardian_name').notNull(),
  relation: text('relation', { enum: ['father','mother','guardian','other'] }).notNull(),
  status: text('status', { enum: ['active','revoked'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
  revokedBy: text('revoked_by'),
  revokedAt: text('revoked_at'),
}, (t) => [
  uniqueIndex('academic_guardian_student_email_idx').on(t.studentId,sql`lower(${t.guardianEmail})`),
  index('academic_guardian_email_status_idx').on(sql`lower(${t.guardianEmail})`,t.status),
]);

// Phase 3: exam grading and classroom assignments (all financial rows remain independent).
export const assessmentPolicies = sqliteTable('assessment_policies', {
  examId: text('exam_id').primaryKey().references(() => offlineExams.id),
  maxMarks: integer('max_marks').notNull(),
  passMarks: integer('pass_marks').notNull(),
  status: text('status', { enum: ['draft','published'] }).notNull().default('draft'),
  publishedBy: text('published_by'),
  publishedAt: text('published_at'),
  submittedAt: text('submitted_at'),
  submittedBy: text('submitted_by'),
  reviewedAt: text('reviewed_at'),
  reviewedBy: text('reviewed_by'),
  reviewNote: text('review_note').notNull().default(''),
  updatedBy: text('updated_by').notNull(),
  createdAt: timestamp('created_at'),
}, t=>[check('assessment_max_positive',sql`${t.maxMarks} BETWEEN 1 AND 1000`),
check('assessment_pass_range',sql`${t.passMarks} >= 0 AND ${t.passMarks} <= ${t.maxMarks}`)]);
export const assessmentExaminees = sqliteTable('assessment_examinees', {
  examId: text('exam_id').notNull().references(()=>offlineExams.id),
  enrollmentId: text('enrollment_id').notNull().references(()=>offlineEnrollments.id),
  capturedBy: text('captured_by').notNull(),
  capturedAt: timestamp('captured_at'),
},t=>[primaryKey({columns:[t.examId,t.enrollmentId]}),index('assessment_examinees_enrollment_idx').on(t.enrollmentId)]);
export const assessmentMarks = sqliteTable('assessment_marks',{
  examId:text('exam_id').notNull(),
  enrollmentId:text('enrollment_id').notNull(),
  obtained:integer('obtained'),
  attendance:text('attendance',{enum:['present','absent']}).notNull(),
  comment:text('comment').notNull().default(''),
  markedBy:text('marked_by').notNull(),
  updatedAt:timestamp('updated_at'),
},t=>[
  primaryKey({columns:[t.examId,t.enrollmentId]}),
  check('assessment_marks_attendance_valid',sql`(${t.attendance} = 'absent' AND ${t.obtained} IS NULL) OR (${t.attendance} = 'present' AND ${t.obtained} IS NOT NULL AND ${t.obtained} >= 0)`)
]);
export const assessmentMarkRevisions = sqliteTable('assessment_mark_revisions', {
  id: text('id').primaryKey(),
  examId: text('exam_id').notNull(),
  enrollmentId: text('enrollment_id').notNull(),
  beforeMark: integer('before_mark'),
  afterMark: integer('after_mark'),
  beforeComment: text('before_comment').notNull(),
  afterComment: text('after_comment').notNull(),
  reason: text('reason').notNull(),
  revisedBy: text('revised_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [
  foreignKey({ columns: [t.examId, t.enrollmentId], foreignColumns: [assessmentExaminees.examId, assessmentExaminees.enrollmentId] }),
  index('assessment_mark_revisions_exam_idx').on(t.examId, t.createdAt),
]);

export const homeworkAssignments=sqliteTable('homework_assignments',{
  id:text('id').primaryKey(),
  batchId:text('batch_id').notNull().references(()=>offlineBatches.id),
  title:text('title').notNull(),
  details:text('details').notNull().default(''),
  kind:text('kind',{enum:['homework','lesson']}).notNull(),
  dueOn:text('due_on').notNull(),
  status:text('status',{enum:['draft','published','closed']}).notNull().default('draft'),
  createdBy:text('created_by').notNull(),
  publishedAt:text('published_at'),
  createdAt:timestamp('created_at'),
},t=>[index('homework_assignments_batch_idx').on(t.batchId,t.status,t.dueOn)]);
export const homeworkSubmissions=sqliteTable('homework_submissions',{
  assignmentId:text('assignment_id').notNull().references(()=>homeworkAssignments.id),
  enrollmentId:text('enrollment_id').notNull().references(()=>offlineEnrollments.id),
  body:text('body').notNull(),
  state:text('state',{enum:['submitted','reviewed']}).notNull().default('submitted'),
  feedback:text('feedback').notNull().default(''),
  score:integer('score'),
  submittedBy:text('submitted_by').notNull(),
  submittedAt:timestamp('submitted_at'),
  reviewedBy:text('reviewed_by'),
  reviewedAt:text('reviewed_at'),
},t=>[primaryKey({columns:[t.assignmentId,t.enrollmentId]}),index('homework_submissions_enrollment_idx').on(t.enrollmentId,t.state)]);

// ---- Phase 4: school operations (0003). Fee bills become offline_charges rows. ----
export const feeBillRuns = sqliteTable('fee_bill_runs', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  dueDate: text('due_date').notNull(),
  feeHead: text('fee_head').notNull().default('other'),
  billingPeriod: text('billing_period').notNull().default(''),
  titleKey: text('title_key').notNull().default(''),
  targetKind: text('target_kind', { enum: ['all', 'course', 'batch'] }).notNull(),
  targetId: text('target_id').notNull().default(''),
  useConcessions: integer('use_concessions').notNull().default(1),
  createdCount: integer('created_count').notNull().default(0),
  skippedCount: integer('skipped_count').notNull().default(0),
  totalMinor: integer('total_minor').notNull().default(0),
  status: text('status', { enum: ['posted', 'cancelled'] }).notNull().default('posted'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
  cancelledBy: text('cancelled_by'),
  cancelledAt: text('cancelled_at'),
  cancelReason: text('cancel_reason'),
}, (t) => [index('fee_bill_runs_created_idx').on(t.createdAt), check('fee_bill_runs_amount_check', sql`${t.amountMinor} > 0`)]);

export const feeConcessions = sqliteTable('fee_concessions', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  percent: integer('percent').notNull(),
  reason: text('reason').notNull(),
  status: text('status', { enum: ['active', 'ended'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
  endedBy: text('ended_by'),
  endedAt: text('ended_at'),
}, (t) => [uniqueIndex('fee_concessions_one_active_idx').on(t.studentId).where(sql`${t.status} = 'active'`), check('fee_concessions_percent_check', sql`${t.percent} BETWEEN 1 AND 100`)]);

export const libraryBooks = sqliteTable('library_books', {
  id: text('id').primaryKey(),
  accessionNo: integer('accession_no').notNull().unique(),
  title: text('title').notNull(),
  author: text('author').notNull().default(''),
  category: text('category').notNull().default(''),
  shelf: text('shelf').notNull().default(''),
  isbn: text('isbn').notNull().default(''),
  copies: integer('copies').notNull().default(1),
  status: text('status', { enum: ['active', 'removed'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [index('library_books_title_idx').on(sql`lower(${t.title})`), check('library_books_copies_check', sql`${t.copies} BETWEEN 0 AND 10000`)]);

export const libraryLoans = sqliteTable('library_loans', {
  id: text('id').primaryKey(),
  bookId: text('book_id').notNull().references(() => libraryBooks.id),
  borrowerKind: text('borrower_kind', { enum: ['student', 'teacher'] }).notNull(),
  studentId: text('student_id').references(() => offlineStudents.id),
  teacherId: text('teacher_id').references(() => teachers.id),
  issuedOn: text('issued_on').notNull(),
  dueOn: text('due_on').notNull(),
  returnedOn: text('returned_on'),
  fineMinor: integer('fine_minor').notNull().default(0),
  fineChargeId: text('fine_charge_id'),
  issuedBy: text('issued_by').notNull(),
  returnedBy: text('returned_by'),
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at'),
}, (t) => [
  index('library_loans_open_idx').on(t.bookId, t.returnedOn),
  index('library_loans_student_idx').on(t.studentId, t.returnedOn),
  index('library_loans_teacher_idx').on(t.teacherId, t.returnedOn),
  index('library_loans_due_idx').on(t.returnedOn, t.dueOn),
]);

export const certificates = sqliteTable('certificates', {
  id: text('id').primaryKey(),
  serialNo: integer('serial_no').notNull().unique(),
  code: text('code').notNull().unique(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  kind: text('kind', { enum: ['transfer', 'character', 'study', 'completion', 'other'] }).notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  issuedOn: text('issued_on').notNull(),
  issuedBy: text('issued_by').notNull(),
  clearanceJson: text('clearance_json'),
  status: text('status', { enum: ['issued', 'revoked'] }).notNull().default('issued'),
  revokedBy: text('revoked_by'),
  revokedAt: text('revoked_at'),
  revokeReason: text('revoke_reason'),
  createdAt: timestamp('created_at'),
}, (t) => [index('certificates_student_idx').on(t.studentId, t.createdAt)]);

export const staffAttendance = sqliteTable('staff_attendance', {
  id: text('id').primaryKey(),
  teacherId: text('teacher_id').notNull().references(() => teachers.id),
  day: text('day').notNull(),
  status: text('status', { enum: ['present', 'late', 'absent', 'leave'] }).notNull(),
  inTime: text('in_time').notNull().default(''),
  outTime: text('out_time').notNull().default(''),
  note: text('note').notNull().default(''),
  source: text('source', { enum: ['office', 'self'] }).notNull().default('office'),
  markedBy: text('marked_by').notNull(),
  updatedAt: timestamp('updated_at'),
}, (t) => [uniqueIndex('staff_attendance_one_idx').on(t.teacherId, t.day), index('staff_attendance_day_idx').on(t.day)]);

export const studentLeaveRequests = sqliteTable('student_leave_requests', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  fromDay: text('from_day').notNull(),
  toDay: text('to_day').notNull(),
  reason: text('reason').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'cancelled'] }).notNull().default('pending'),
  requestedBy: text('requested_by').notNull(),
  decidedBy: text('decided_by'),
  decidedAt: text('decided_at'),
  decisionNote: text('decision_note').notNull().default(''),
  createdAt: timestamp('created_at'),
}, (t) => [index('student_leave_student_idx').on(t.studentId, t.fromDay), index('student_leave_status_idx').on(t.status, t.createdAt)]);

export const admissionInquiries = sqliteTable('admission_inquiries', {
  id: text('id').primaryKey(),
  studentName: text('student_name').notNull(),
  guardianName: text('guardian_name').notNull().default(''),
  phone: text('phone').notNull(),
  desiredClass: text('desired_class').notNull().default(''),
  message: text('message').notNull().default(''),
  status: text('status', { enum: ['new', 'contacted', 'admitted', 'closed'] }).notNull().default('new'),
  staffNote: text('staff_note').notNull().default(''),
  studentId: text('student_id').references(() => offlineStudents.id),
  handledBy: text('handled_by'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
}, (t) => [index('admission_inquiries_status_idx').on(t.status, t.createdAt),
  uniqueIndex('admission_inquiries_student_idx').on(t.studentId).where(sql`${t.studentId} IS NOT NULL`)]);

/** The full online admission form with both signed pledges. A student record exists only after the office accepts it. */
export const admissionApplications = sqliteTable('admission_applications', {
  id: text('id').primaryKey(),
  appNo: integer('app_no').notNull(),
  submitKey: text('submit_key'),
  status: text('status', { enum: ['pending', 'accepted', 'rejected'] }).notNull().default('pending'),
  studentName: text('student_name').notNull(),
  birthDate: text('birth_date').notNull().default(''),
  fatherName: text('father_name').notNull().default(''),
  fatherOccupation: text('father_occupation').notNull().default(''),
  permVillage: text('perm_village').notNull().default(''),
  permPost: text('perm_post').notNull().default(''),
  permThana: text('perm_thana').notNull().default(''),
  permDistrict: text('perm_district').notNull().default(''),
  curVillage: text('cur_village').notNull().default(''),
  curPost: text('cur_post').notNull().default(''),
  curThana: text('cur_thana').notNull().default(''),
  curDistrict: text('cur_district').notNull().default(''),
  prevClass: text('prev_class').notNull().default(''),
  department: text('department').notNull().default(''),
  desiredClass: text('desired_class').notNull().default(''),
  prevInstitute: text('prev_institute').notNull().default(''),
  bloodGroup: text('blood_group').notNull().default(''),
  residence: text('residence', { enum: ['resident', 'non_resident', 'day_care'] }).notNull().default('non_resident'),
  pickupName: text('pickup_name').notNull().default(''),
  pickupAddress: text('pickup_address').notNull().default(''),
  pickupPhone: text('pickup_phone').notNull().default(''),
  guardianName: text('guardian_name').notNull(),
  guardianOccupation: text('guardian_occupation').notNull().default(''),
  guardianNid: text('guardian_nid').notNull().default(''),
  phone: text('phone').notNull(),
  photoKey: text('photo_key').notNull().default(''),
  pledgeVersion: integer('pledge_version').notNull().default(1),
  studentSignName: text('student_sign_name').notNull().default(''),
  studentSignedAt: text('student_signed_at'),
  guardianSignName: text('guardian_sign_name').notNull().default(''),
  guardianSignedAt: text('guardian_signed_at'),
  examMarks: text('exam_marks').notNull().default(''),
  examinerName: text('examiner_name').notNull().default(''),
  feeMinor: integer('fee_minor').notNull().default(0),
  officeNote: text('office_note').notNull().default(''),
  decisionNote: text('decision_note').notNull().default(''),
  decidedBy: text('decided_by'),
  decidedAt: text('decided_at'),
  studentId: text('student_id').references(() => offlineStudents.id),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
}, (t) => [uniqueIndex('admission_applications_no_idx').on(t.appNo), uniqueIndex('admission_submission_once_idx').on(t.submitKey).where(sql`${t.submitKey} IS NOT NULL`),
  index('admission_duplicate_review_idx').on(t.phone, t.birthDate, t.studentName),
  index('admission_applications_status_idx').on(t.status, t.createdAt), index('admission_applications_phone_idx').on(t.phone)]);

export const portalNotifications = sqliteTable('portal_notifications', {
  id: text('id').primaryKey(),
  recipientKind: text('recipient_kind', { enum: ['student', 'teacher'] }).notNull(),
  offlineStudentId: text('offline_student_id').references(() => offlineStudents.id),
  teacherId: text('teacher_id').references(() => teachers.id),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  link: text('link').notNull().default(''),
  sourceKey: text('source_key').notNull(),
  createdBy: text('created_by').notNull(),
  readAt: text('read_at'),
  createdAt: timestamp('created_at'),
}, (t) => [
  uniqueIndex('portal_notifications_student_source_idx').on(t.offlineStudentId, t.sourceKey).where(sql`${t.offlineStudentId} IS NOT NULL`),
  uniqueIndex('portal_notifications_teacher_source_idx').on(t.teacherId, t.sourceKey).where(sql`${t.teacherId} IS NOT NULL`),
  index('portal_notifications_student_idx').on(t.offlineStudentId, t.readAt, t.createdAt),
  index('portal_notifications_teacher_idx').on(t.teacherId, t.readAt, t.createdAt),
]);

// ---- Donor CRM and accounting controls (0009) ----

export const donorProfiles = sqliteTable('donor_profiles', {
  donorKey: text('donor_key').primaryKey(),
  note: text('note').notNull().default(''),
  preferredChannel: text('preferred_channel', { enum: ['call', 'sms', 'whatsapp', 'email', 'visit', 'letter'] }).notNull().default('whatsapp'),
  doNotContact: integer('do_not_contact').notNull().default(0),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at'),
});

export const donorTags = sqliteTable('donor_tags', {
  donorKey: text('donor_key').notNull(),
  tag: text('tag').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [primaryKey({ columns: [t.donorKey, t.tag] }), index('donor_tags_tag_idx').on(t.tag)]);

export const donorFollowups = sqliteTable('donor_followups', {
  id: text('id').primaryKey(),
  donorKey: text('donor_key').notNull(),
  title: text('title').notNull(),
  dueOn: text('due_on').notNull(),
  assignedTo: text('assigned_to').notNull().default(''),
  status: text('status', { enum: ['open', 'done', 'cancelled'] }).notNull().default('open'),
  outcome: text('outcome').notNull().default(''),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
  doneBy: text('done_by'),
  doneAt: text('done_at'),
}, (t) => [index('donor_followups_due_idx').on(t.status, t.dueOn), index('donor_followups_donor_idx').on(t.donorKey)]);

export const donorContacts = sqliteTable('donor_contacts', {
  id: text('id').primaryKey(),
  donorKey: text('donor_key').notNull(),
  channel: text('channel', { enum: ['call', 'sms', 'whatsapp', 'email', 'visit', 'letter'] }).notNull(),
  direction: text('direction', { enum: ['out', 'in'] }).notNull().default('out'),
  summary: text('summary').notNull(),
  donationRef: text('donation_ref'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [
  index('donor_contacts_donor_idx').on(t.donorKey, t.createdAt),
  index('donor_contacts_created_idx').on(t.createdAt),
  uniqueIndex('donor_contacts_receipt_idx').on(t.donationRef).where(sql`${t.donationRef} IS NOT NULL`),
]);

export const donorTickets = sqliteTable('donor_tickets', {
  id: text('id').primaryKey(),
  ticketNo: integer('ticket_no').notNull(),
  donorKey: text('donor_key').notNull(),
  subject: text('subject').notNull(),
  category: text('category', { enum: ['receipt', 'payment', 'information', 'complaint', 'other'] }).notNull().default('other'),
  status: text('status', { enum: ['open', 'closed'] }).notNull().default('open'),
  assignedTo: text('assigned_to').notNull().default(''),
  createdBy: text('created_by').notNull(),
  closedBy: text('closed_by'),
  closedAt: text('closed_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
}, (t) => [uniqueIndex('donor_tickets_no_idx').on(t.ticketNo), index('donor_tickets_status_idx').on(t.status, t.updatedAt), index('donor_tickets_donor_idx').on(t.donorKey)]);

export const donorTicketMessages = sqliteTable('donor_ticket_messages', {
  id: text('id').primaryKey(),
  ticketId: text('ticket_id').notNull().references(() => donorTickets.id),
  author: text('author').notNull(),
  body: text('body').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [index('donor_ticket_messages_idx').on(t.ticketId, t.createdAt)]);

export const donorTemplates = sqliteTable('donor_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  purpose: text('purpose', { enum: ['general', 'receipt'] }).notNull().default('general'),
  body: text('body').notNull(),
  status: text('status', { enum: ['active', 'archived'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  updatedAt: timestamp('updated_at'),
});

export const accPeriodCloses = sqliteTable('acc_period_closes', {
  id: text('id').primaryKey(),
  throughDay: text('through_day').notNull(),
  note: text('note').notNull().default(''),
  closedBy: text('closed_by').notNull(),
  closedAt: timestamp('closed_at'),
  reopenedBy: text('reopened_by'),
  reopenedAt: text('reopened_at'),
  reopenReason: text('reopen_reason'),
}, (t) => [index('acc_period_closes_open_idx').on(t.reopenedAt, t.throughDay)]);

export const accClearedItems = sqliteTable('acc_cleared_items', {
  accountId: text('account_id').notNull().references(() => accAccounts.id),
  source: text('source', { enum: ['fee', 'income', 'expense', 'transfer'] }).notNull(),
  txnId: text('txn_id').notNull(),
  clearedOn: text('cleared_on').notNull(),
  statementReference: text('statement_reference').notNull().default(''),
  statementAmountMinor: integer('statement_amount_minor'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [
  primaryKey({ columns: [t.accountId, t.source, t.txnId] }),
  uniqueIndex('acc_cleared_statement_idx').on(t.accountId, t.clearedOn, t.statementReference, t.statementAmountMinor).where(sql`${t.statementReference} <> ''`),
]);

// ---- Accounts and student CRM (0004) ----

export const accProjects = sqliteTable('acc_projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  note: text('note').notNull().default(''),
  status: text('status', { enum: ['active', 'closed'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
});

export const accFunds = sqliteTable('acc_funds', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  kind: text('kind', { enum: ['general', 'zakat', 'lillah', 'grant', 'other'] }).notNull().default('general'),
  restricted: integer('restricted').notNull().default(0),
  note: text('note').notNull().default(''),
  status: text('status', { enum: ['active', 'closed'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
});

export const accAccounts = sqliteTable('acc_accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  kind: text('kind', { enum: ['cash', 'bank', 'mobile', 'gateway'] }).notNull(),
  methods: text('methods').notNull().default(''),
  numberHint: text('number_hint').notNull().default(''),
  openingMinor: integer('opening_minor').notNull().default(0),
  openingOn: text('opening_on').notNull().default(''),
  status: text('status', { enum: ['active', 'closed'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
});

export const accEntries = sqliteTable('acc_entries', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['income', 'transfer'] }).notNull(),
  voucherNo: integer('voucher_no').notNull(),
  day: text('day').notNull(),
  donationId: text('donation_id').references(() => donations.id),
  amountMinor: integer('amount_minor').notNull(),
  accountId: text('account_id').notNull().references(() => accAccounts.id),
  fromAccountId: text('from_account_id').references(() => accAccounts.id),
  projectId: text('project_id').references(() => accProjects.id),
  fundId: text('fund_id').references(() => accFunds.id),
  category: text('category').notNull().default(''),
  party: text('party').notNull().default(''),
  description: text('description').notNull().default(''),
  reference: text('reference').notNull().default(''),
  recordedBy: text('recorded_by').notNull(),
  nonce: text('nonce'),
  voidedAt: text('voided_at'),
  voidedBy: text('voided_by'),
  voidReason: text('void_reason'),
  createdAt: timestamp('created_at'),
}, (t) => [uniqueIndex('acc_entries_voucher_idx').on(t.kind, t.voucherNo), uniqueIndex('acc_entries_nonce_idx').on(t.nonce), index('acc_entries_day_idx').on(t.day)]);

export const accBudgets = sqliteTable('acc_budgets', {
  id: text('id').primaryKey(),
  year: text('year').notNull(),
  projectId: text('project_id').notNull().default(''),
  category: text('category').notNull().default(''),
  amountMinor: integer('amount_minor').notNull(),
  note: text('note').notNull().default(''),
  createdBy: text('created_by').notNull(),
  updatedAt: timestamp('updated_at'),
}, (t) => [uniqueIndex('acc_budgets_one_idx').on(t.year, t.projectId, t.category)]);

export const accReconciliations = sqliteTable('acc_reconciliations', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull().references(() => accAccounts.id),
  asOf: text('as_of').notNull(),
  statementMinor: integer('statement_minor').notNull(),
  bookMinor: integer('book_minor').notNull(),
  note: text('note').notNull().default(''),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [index('acc_reconciliations_account_idx').on(t.accountId, t.asOf)]);

export const crmTags = sqliteTable('crm_tags', {
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  tag: text('tag').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [primaryKey({ columns: [t.studentId, t.tag] }), index('crm_tags_tag_idx').on(t.tag)]);

export const crmFollowups = sqliteTable('crm_followups', {
  id: text('id').primaryKey(),
  studentId: text('student_id').references(() => offlineStudents.id),
  inquiryId: text('inquiry_id').references(() => admissionInquiries.id),
  title: text('title').notNull(),
  dueOn: text('due_on').notNull(),
  assignedTo: text('assigned_to').notNull().default(''),
  status: text('status', { enum: ['open', 'done', 'cancelled'] }).notNull().default('open'),
  outcome: text('outcome').notNull().default(''),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
  doneBy: text('done_by'),
  doneAt: text('done_at'),
}, (t) => [index('crm_followups_due_idx').on(t.status, t.dueOn), index('crm_followups_student_idx').on(t.studentId)]);

export const crmContacts = sqliteTable('crm_contacts', {
  id: text('id').primaryKey(),
  studentId: text('student_id').references(() => offlineStudents.id),
  inquiryId: text('inquiry_id').references(() => admissionInquiries.id),
  channel: text('channel', { enum: ['call', 'sms', 'whatsapp', 'visit', 'portal', 'email', 'letter'] }).notNull(),
  direction: text('direction', { enum: ['out', 'in'] }).notNull().default('out'),
  summary: text('summary').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at'),
}, (t) => [index('crm_contacts_student_idx').on(t.studentId, t.createdAt), index('crm_contacts_created_idx').on(t.createdAt)]);

export const crmTemplates = sqliteTable('crm_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  channel: text('channel', { enum: ['any', 'sms', 'whatsapp', 'portal'] }).notNull().default('any'),
  body: text('body').notNull(),
  status: text('status', { enum: ['active', 'archived'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  updatedAt: timestamp('updated_at'),
});

export const enrollmentAssistance = sqliteTable('enrollment_assistance', {
  id: text('id').primaryKey(),
  enrollmentId: text('enrollment_id').notNull().references(() => offlineEnrollments.id),
  kind: text('kind', { enum: ['sibling', 'zakat'] }).notNull(),
  siblingId: text('sibling_id').references(() => offlineStudents.id),
  fundId: text('fund_id').references(() => accFunds.id),
  originalAdmissionMinor: integer('original_admission_minor').notNull(),
  originalDiscountMinor: integer('original_discount_minor').notNull(),
  admissionWaiverMinor: integer('admission_waiver_minor').notNull(),
  tuitionWaiverMinor: integer('tuition_waiver_minor').notNull(),
  reason: text('reason').notNull(),
  approvedBy: text('approved_by').notNull(),
  approvedAt: timestamp('approved_at'),
  revokedAt: text('revoked_at'),
  revokedBy: text('revoked_by'),
  revokeReason: text('revoke_reason').notNull().default(''),
}, (t) => [uniqueIndex('enrollment_assistance_enrollment_idx').on(t.enrollmentId).where(sql`${t.revokedAt} IS NULL`)]);

export const residentialRooms = sqliteTable('residential_rooms', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  capacity: integer('capacity').notNull(),
  createdBy: text('created_by').notNull(),
});

export const residentialStays = sqliteTable('residential_stays', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  roomId: text('room_id').notNull().references(() => residentialRooms.id),
  startsOn: text('starts_on').notNull(),
  endsOn: text('ends_on'),
  placedBy: text('placed_by').notNull(),
  releasedBy: text('released_by'),
}, (t) => [
  uniqueIndex('residential_stays_current_student_idx').on(t.studentId).where(sql`${t.endsOn} IS NULL`),
  index('residential_stays_room_idx').on(t.roomId, t.endsOn),
]);

export const admissionDrafts = sqliteTable('admission_drafts', {
  id: text('id').primaryKey(),
  fields: text('fields').notNull(),
  expiresAt: integer('expires_at').notNull(),
}, (t) => [index('admission_drafts_expiry_idx').on(t.expiresAt)]);

export const sharedExpenseAllocations = sqliteTable('shared_expense_allocations', {
  expenseId: text('expense_id').primaryKey().references(() => expenses.id),
  batchId: text('batch_id').notNull().references(() => offlineBatches.id),
  amountMinor: integer('amount_minor').notNull(),
  reason: text('reason').notNull(),
  postedBy: text('posted_by').notNull(),
  createdAt: timestamp('created_at'),
});

export const sharedExpenseShares = sqliteTable('shared_expense_shares', {
  expenseId: text('expense_id').notNull().references(() => sharedExpenseAllocations.expenseId),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  amountMinor: integer('amount_minor').notNull(),
}, (t) => [primaryKey({ columns: [t.expenseId, t.studentId] }), index('shared_expense_student_idx').on(t.studentId)]);

export const bankStatementDeliveries = sqliteTable('bank_statement_deliveries', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull().references(() => accAccounts.id),
  csv: text('csv').notNull(),
  receivedAt: timestamp('received_at'),
  reviewedAt: text('reviewed_at'),
  reviewedBy: text('reviewed_by'),
}, (t) => [index('bank_statement_review_idx').on(t.reviewedAt, t.receivedAt)]);

/** One hifz student's sabak for one day (migration 0013). Saving again replaces it. */
export const hifzLessons = sqliteTable('hifz_lessons', {
  id: text('id').primaryKey(),
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  enrollmentId: text('enrollment_id').notNull().references(() => offlineEnrollments.id),
  batchId: text('batch_id').notNull().references(() => offlineBatches.id),
  day: text('day').notNull(),
  status: text('status', { enum: ['read', 'absent', 'sick', 'leave'] }).notNull(),
  sabakPara: integer('sabak_para'),
  sabakFrom: integer('sabak_from'),
  sabakTo: integer('sabak_to'),
  satPara: integer('sat_para'),
  satFrom: integer('sat_from'),
  satTo: integer('sat_to'),
  satAmount: integer('sat_amount'),
  satMistakes: integer('sat_mistakes'),
  amukhtaPara: integer('amukhta_para'),
  amukhtaFrom: integer('amukhta_from'),
  amukhtaTo: integer('amukhta_to'),
  amukhtaAmount: integer('amukhta_amount'),
  amukhtaMistakes: integer('amukhta_mistakes'),
  tilawatFrom: integer('tilawat_from'),
  tilawatTo: integer('tilawat_to'),
  note: text('note').notNull().default(''),
  markedBy: text('marked_by').notNull(),
  markedByName: text('marked_by_name').notNull().default(''),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
}, (t) => [uniqueIndex('hifz_lessons_one_idx').on(t.studentId, t.day), index('hifz_lessons_batch_idx').on(t.batchId, t.day)]);

/** What the teacher writes once a week for a hifz student: the shabina paras. */
export const hifzWeeks = sqliteTable('hifz_weeks', {
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  weekStart: text('week_start').notNull(),
  shabina: text('shabina').notNull().default(''),
  note: text('note').notNull().default(''),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at'),
}, (t) => [primaryKey({ columns: [t.studentId, t.weekStart] })]);

/** The class teacher's monthly assessment of a hifz student (মাসিক রিপোর্ট). */
export const hifzMonths = sqliteTable('hifz_months', {
  studentId: text('student_id').notNull().references(() => offlineStudents.id),
  month: text('month').notNull(),
  assessment: text('assessment').notNull().default(''),
  updatedBy: text('updated_by').notNull(),
  updatedByName: text('updated_by_name').notNull().default(''),
  updatedAt: timestamp('updated_at'),
}, (t) => [primaryKey({ columns: [t.studentId, t.month] })]);
