-- Hifz sabak book (সবক আদায়): the madrasa's printed weekly form, kept online.
-- One row per hifz student per day, written by the class teacher (or the
-- office): sabak, sat sabak, amukhta, daily tilawat. A second table keeps
-- what the teacher writes once a week (the shabina paras). Weekly totals are
-- added up from the daily rows, never stored. Additive only.

CREATE TABLE hifz_lessons (
  id TEXT PRIMARY KEY NOT NULL,
  student_id TEXT NOT NULL REFERENCES offline_students(id),
  enrollment_id TEXT NOT NULL REFERENCES offline_enrollments(id),
  batch_id TEXT NOT NULL REFERENCES offline_batches(id),
  day TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('read', 'absent', 'sick', 'leave')),
  sabak_para INTEGER CHECK (sabak_para BETWEEN 1 AND 30),
  sabak_from INTEGER CHECK (sabak_from BETWEEN 1 AND 40),
  sabak_to INTEGER CHECK (sabak_to BETWEEN 1 AND 40),
  sat_para INTEGER CHECK (sat_para BETWEEN 1 AND 30),
  sat_from INTEGER CHECK (sat_from BETWEEN 1 AND 40),
  sat_to INTEGER CHECK (sat_to BETWEEN 1 AND 40),
  sat_amount INTEGER CHECK (sat_amount BETWEEN 0 AND 999),
  sat_mistakes INTEGER CHECK (sat_mistakes BETWEEN 0 AND 999),
  amukhta_para INTEGER CHECK (amukhta_para BETWEEN 1 AND 30),
  amukhta_from INTEGER CHECK (amukhta_from BETWEEN 1 AND 40),
  amukhta_to INTEGER CHECK (amukhta_to BETWEEN 1 AND 40),
  amukhta_amount INTEGER CHECK (amukhta_amount BETWEEN 0 AND 999),
  amukhta_mistakes INTEGER CHECK (amukhta_mistakes BETWEEN 0 AND 999),
  tilawat_from INTEGER CHECK (tilawat_from BETWEEN 1 AND 30),
  tilawat_to INTEGER CHECK (tilawat_to BETWEEN 1 AND 30),
  note TEXT NOT NULL DEFAULT '',
  marked_by TEXT NOT NULL,
  marked_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX hifz_lessons_one_idx ON hifz_lessons(student_id, day);
CREATE INDEX hifz_lessons_batch_idx ON hifz_lessons(batch_id, day);

CREATE TABLE hifz_weeks (
  student_id TEXT NOT NULL REFERENCES offline_students(id),
  week_start TEXT NOT NULL,
  shabina TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (student_id, week_start)
);

-- The class teacher's monthly assessment (মাসিক রিপোর্ট). The month's totals are added up from the days.
CREATE TABLE hifz_months (
  student_id TEXT NOT NULL REFERENCES offline_students(id),
  month TEXT NOT NULL,
  assessment TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (student_id, month)
);
