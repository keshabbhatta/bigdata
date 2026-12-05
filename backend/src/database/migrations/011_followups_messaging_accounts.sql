-- Follow-up visits, WhatsApp/SMS message delivery tracking, and patients linking their
-- own account to the record a health worker created.

-- 1. Follow-up visits are synced records like visits and reports.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'records'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%entity%'
  LOOP
    EXECUTE format('ALTER TABLE records DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE records ADD CONSTRAINT records_entity_kinds
  CHECK (entity IN ('patient', 'pregnancy', 'visit', 'report', 'labresult', 'followup'));
CREATE INDEX IF NOT EXISTS records_followup_date_idx ON records ((data->>'date')) WHERE entity = 'followup';

-- 2. Messages: every step of delivery is stored, never assumed.
--    not_configured = prepared but no provider is set up (nothing left the server)
--    queued         = the provider accepted it; not yet confirmed as sent
--    sent / delivered / read / failed = reported back by the provider
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE notifications ADD CONSTRAINT notifications_status_kinds
  CHECK (status IN ('pending', 'not_configured', 'queued', 'sent', 'delivered', 'read', 'failed', 'skipped'));
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'message';  -- message | reminder | account_code
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS followup_id UUID;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS provider_message_id TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS status_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_provider_msg_idx ON notifications (provider, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_followup_idx ON notifications (followup_id) WHERE followup_id IS NOT NULL;

-- One reminder of each kind per follow-up date, whichever server instance gets there
-- first. A follow-up moved to another date is reminded again for the new date.
CREATE TABLE IF NOT EXISTS followup_reminders (
  followup_id     UUID NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('scheduled', 'upcoming')),
  for_date        TEXT NOT NULL,
  notification_id UUID,
  status          TEXT NOT NULL,
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (followup_id, kind, for_date)
);

-- 3. Account codes: a health worker or doctor who knows the patient gives (or texts) a
--    one-time code; the patient enters it to link their own account to their record.
--    Only a hash of the code is stored.
CREATE TABLE IF NOT EXISTS patient_link_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  UUID NOT NULL,
  ward        TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  used_by     INT REFERENCES users(id),
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS patient_link_codes_patient_idx ON patient_link_codes (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS patient_link_codes_hash_idx ON patient_link_codes (code_hash) WHERE used_at IS NULL AND revoked_at IS NULL;

-- Failed code attempts, to stop guessing.
CREATE TABLE IF NOT EXISTS link_attempts (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok      BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS link_attempts_user_idx ON link_attempts (user_id, at DESC);

CREATE INDEX IF NOT EXISTS users_patient_idx ON users (patient_id) WHERE patient_id IS NOT NULL;
