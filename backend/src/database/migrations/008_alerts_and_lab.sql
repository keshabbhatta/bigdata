-- Doctor alerts (new patient assigned, examination to review, urgent condition, lab result)
-- and lab results as records.
CREATE TABLE IF NOT EXISTS doctor_alerts (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('assigned', 'review', 'urgent', 'lab')),
  patient_id  UUID,
  ward        TEXT,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS doctor_alerts_user_idx ON doctor_alerts (user_id, id DESC);
CREATE INDEX IF NOT EXISTS doctor_alerts_unread_idx ON doctor_alerts (user_id) WHERE read_at IS NULL;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'records'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%entity%'
  LOOP
    EXECUTE format('ALTER TABLE records DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE records ADD CONSTRAINT records_entity_kinds CHECK (entity IN ('patient', 'pregnancy', 'visit', 'report', 'labresult'));
