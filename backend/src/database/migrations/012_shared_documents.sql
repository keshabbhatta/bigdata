-- A doctor sends a document (for example a photo or PDF of a lab report) to the patient's
-- own account. Patients only ever see documents that were sent to them.
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS sent_to_patient_at TIMESTAMPTZ;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS sent_to_patient_by TEXT;
CREATE INDEX IF NOT EXISTS attachments_record_idx ON attachments (record_id);
