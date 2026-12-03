-- Allow doctor reports as records (next to patients, pregnancies and visits).
-- The old check's name differs between databases, so it is found and replaced by its definition.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'records'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%entity%'
  LOOP
    EXECUTE format('ALTER TABLE records DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE records ADD CONSTRAINT records_entity_kinds CHECK (entity IN ('patient', 'pregnancy', 'visit', 'report'));
