-- Messages a doctor sends to a patient (SMS). Every message is kept with its status,
-- so the record shows what was sent, when, by whom, and whether it was delivered.
CREATE TABLE IF NOT EXISTS notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  UUID NOT NULL,
  ward        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  message     TEXT NOT NULL,
  severity    TEXT,
  channel     TEXT NOT NULL DEFAULT 'sms',
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'not_configured')),
  provider    TEXT,
  error       TEXT,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notifications_patient_idx ON notifications (patient_id, created_at DESC);
