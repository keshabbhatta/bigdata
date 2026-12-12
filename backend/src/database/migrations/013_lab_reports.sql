-- Lab reports: a health worker collects a sample, the laboratory returns a report (PDF or
-- photo), the doctor uploads it with its details and sends it to the patient's own account.
--
--   uploaded   -> saved, only staff can see it
--   sent       -> the doctor sent it; the patient sees it in their account
--   viewed     -> the patient opened it
--   downloaded -> the patient saved the file
-- The status only moves forward; each step keeps the time it first happened.
--
-- The file itself is in object storage (MinIO, the database or local disk; see
-- storageService.js). This table keeps the metadata and the storage key only.
-- patient_id is the patient record's id. records is partitioned by (ward, id), so a foreign
-- key on id alone is not possible (same as attachments and patient_link_codes); the API
-- checks the patient exists and is in the doctor's area before a report is written.
CREATE TABLE IF NOT EXISTS lab_reports (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id             UUID NOT NULL,
  ward                   TEXT NOT NULL,
  doctor_id              INT NOT NULL REFERENCES users(id),
  health_worker_id       INT REFERENCES users(id) ON DELETE SET NULL,
  report_title           TEXT NOT NULL CHECK (length(btrim(report_title)) BETWEEN 1 AND 200),
  test_type              TEXT CHECK (length(test_type) <= 200),
  laboratory_name        TEXT CHECK (length(laboratory_name) <= 200),
  sample_collection_date DATE,
  report_date            DATE,
  storage                TEXT NOT NULL,
  storage_key            TEXT NOT NULL,
  file_name              TEXT NOT NULL,
  file_type              TEXT NOT NULL CHECK (file_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  file_size              INT NOT NULL CHECK (file_size > 0),
  file_sha256            TEXT NOT NULL,
  doctor_remarks         TEXT CHECK (length(doctor_remarks) <= 2000),
  status                 TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'sent', 'viewed', 'downloaded')),
  uploaded_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at                TIMESTAMPTZ,
  sent_by                INT REFERENCES users(id),
  viewed_at              TIMESTAMPTZ,
  downloaded_at          TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lab_reports_dates CHECK (sample_collection_date IS NULL OR report_date IS NULL OR sample_collection_date <= report_date),
  -- A report the patient can see always has a send time and sender.
  CONSTRAINT lab_reports_sent CHECK ((status = 'uploaded') = (sent_at IS NULL) AND (sent_at IS NULL) = (sent_by IS NULL))
);
CREATE INDEX IF NOT EXISTS lab_reports_patient_idx ON lab_reports (patient_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS lab_reports_ward_idx ON lab_reports (ward, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS lab_reports_doctor_idx ON lab_reports (doctor_id);
CREATE INDEX IF NOT EXISTS lab_reports_status_idx ON lab_reports (status);

-- Patients are told in the app when a doctor sends them a lab report. The per-user alerts
-- table (doctor_alerts, used for doctors and health workers) gets one more kind.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'doctor_alerts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE doctor_alerts DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE doctor_alerts ADD CONSTRAINT doctor_alerts_kinds
  CHECK (kind IN ('assigned', 'review', 'urgent', 'lab', 'conflict', 'duplicate', 'resolved', 'lab_report'));

-- Files kept in the database itself (STORAGE_BACKEND=database). For servers whose own disk is
-- wiped on every restart or deploy (e.g. Render's free plan) and that have no MinIO.
CREATE TABLE IF NOT EXISTS stored_objects (
  bucket       TEXT NOT NULL,
  key          TEXT NOT NULL,
  content_type TEXT,
  size_bytes   INT NOT NULL,
  data         BYTEA NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, key)
);
