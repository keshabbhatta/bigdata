// Replace all health records with the small realistic demo (seed.js).
//   node src/database/reset-demo.js          -> asks nothing, prints what it removed
// Removes: every patient record, examination, report, lab result, review, alert, message,
// sync history and analytics; the old demo health workers (maya, kamala).
// Keeps: every real account people created themselves (patients are unlinked, since
// their old record is gone; staff link them again).
import { fileURLToPath } from 'node:url';
import { withTransaction } from './pool.js';
import { seedDemoData } from './seed.js';

const OLD_DEMO_USERS = ['maya', 'kamala'];

export async function resetDemo() {
  const removed = {};
  await withTransaction(async (client) => {
    const tables = (await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
        AND (table_name IN ('conflicts','sync_events','outbox','notifications','doctor_alerts','attachments','devices','password_resets','followup_reminders','patient_link_codes','link_attempts','lab_reports','stored_objects')
             OR left(table_name, 3) = 'an_')`,
    )).rows.map((r) => r.table_name);
    for (const t of tables) removed[t] = (await client.query(`DELETE FROM ${t}`)).rowCount;
    removed.records = (await client.query('DELETE FROM records')).rowCount;
    const old = (await client.query('SELECT id FROM users WHERE username = ANY($1)', [OLD_DEMO_USERS])).rows.map((r) => r.id);
    if (old.length) {
      await client.query('UPDATE audit_log SET user_id = NULL WHERE user_id = ANY($1)', [old]);
      removed.oldDemoUsers = (await client.query('DELETE FROM users WHERE id = ANY($1)', [old])).rowCount;
    }
    // New edition of the data: phones holding the old records clear them on their next sync.
    await client.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('data_epoch', to_jsonb($1::text), now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [crypto.randomUUID()],
    );
    // The demo patient account is re-linked to the new demo patient by the seed.
    await client.query("DELETE FROM users WHERE username = 'mother'");
    removed.unlinkedPatientAccounts = (await client.query(
      "UPDATE users SET patient_id = NULL, approved = FALSE WHERE role = 'patient' AND patient_id IS NOT NULL",
    )).rowCount;
  });
  const seeded = await seedDemoData({ force: true });
  return { removed, ...seeded };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { migrate } = await import('./migrate.js');
  await migrate();
  console.log(await resetDemo());
  process.exit(0);
}
