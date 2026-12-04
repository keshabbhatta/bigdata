-- Conflict workflow: alerts that point to one exact conflict, can never be duplicated,
-- and also reach health workers (when a doctor resolves a conflict they took part in).

ALTER TABLE doctor_alerts ADD COLUMN IF NOT EXISTS conflict_id UUID;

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
  CHECK (kind IN ('assigned', 'review', 'urgent', 'lab', 'conflict', 'duplicate', 'resolved'));

-- One alert per person, kind and conflict. A repeated or retried sync updates that
-- alert instead of adding another one.
CREATE UNIQUE INDEX IF NOT EXISTS doctor_alerts_one_per_conflict
  ON doctor_alerts (user_id, kind, conflict_id) WHERE conflict_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS doctor_alerts_conflict_idx ON doctor_alerts (conflict_id) WHERE conflict_id IS NOT NULL;

-- Finding a patient's linked registrations ("same person as") quickly.
CREATE INDEX IF NOT EXISTS records_merged_into_idx ON records ((data->>'mergedInto')) WHERE entity = 'patient';
