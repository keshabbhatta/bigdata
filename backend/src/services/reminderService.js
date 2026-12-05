// Follow-up reminders. Runs on the leader instance every few minutes and works from the
// database alone, so follow-ups scheduled offline are reminded as soon as they sync,
// and a restart never loses or repeats a reminder:
//   scheduled  sent once when a new follow-up is saved (for a date today or later)
//   upcoming   sent once the day before (or on the day, if it was booked for today)
// Each (follow-up, kind) can be claimed only once (primary key), across all instances.
// Reminders need the patient's consent and a valid mobile number; otherwise the reason
// is stored and the doctor sees it. Messages hold only the date, time and place.
import { query } from '../database/pool.js';
import { sendPatientMessage, channels, normalizeNepalMobile } from './messageService.js';

const EVERY_MS = 5 * 60_000;
let timer = null;

/** Today's date in Nepal (YYYY-MM-DD), whatever the server's time zone. */
export function nepalDate(offsetDays = 0, now = new Date()) {
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function reminderText(kind, f) {
  const when = `${f.date}${f.time ? ` ${f.time}` : ''}`;
  if (kind === 'scheduled') {
    return `Sewika: your follow-up examination is scheduled for ${when}. Please visit the health center on that date.\n`
      + `सेविका: तपाईंको फलो-अप जाँच ${when} मा तय भएको छ। कृपया त्यस दिन स्वास्थ्य केन्द्रमा आउनुहोस्।`;
  }
  return `Sewika reminder: your follow-up examination is on ${when}. Please visit the health center.\n`
    + `सेविका सम्झना: तपाईंको फलो-अप जाँच ${when} मा छ। कृपया स्वास्थ्य केन्द्रमा आउनुहोस्।`;
}

async function claim(followupId, kind, date) {
  const r = await query(
    "INSERT INTO followup_reminders (followup_id, kind, for_date, status) VALUES ($1, $2, $3, 'claimed') ON CONFLICT DO NOTHING RETURNING followup_id",
    [followupId, kind, date],
  );
  return r.rowCount === 1;
}

async function remind(f, kind) {
  if (!(await claim(f.id, kind, f.data.date))) return null;
  const phone = normalizeNepalMobile(f.patient_phone);
  let status; let reason = null; let notificationId = null;
  if (f.patient_consent !== 'yes') { status = 'skipped'; reason = 'no_consent'; }
  else if (!phone) { status = 'skipped'; reason = 'no_phone'; }
  else {
    const r = await sendPatientMessage({
      patientId: f.patient_id, ward: f.ward, phone, message: reminderText(kind, f.data),
      kind: 'reminder', followupId: f.id, createdBy: null,
    });
    status = r.status; reason = r.error || null; notificationId = r.id;
  }
  await query('UPDATE followup_reminders SET status = $3, reason = $4, notification_id = $5 WHERE followup_id = $1 AND kind = $2 AND for_date = $6',
    [f.id, kind, status, reason, notificationId, f.data.date]);
  return status;
}

/** One pass: returns how many reminders were handled. */
export async function runReminders(now = new Date()) {
  const today = nepalDate(0, now);
  const tomorrow = nepalDate(1, now);
  const { rows } = await query(
    `SELECT f.id, f.ward, f.data, p.id AS patient_id, p.data->>'phone' AS patient_phone, p.data->>'smsConsent' AS patient_consent,
            EXISTS (SELECT 1 FROM followup_reminders r WHERE r.followup_id = f.id AND r.kind = 'scheduled' AND r.for_date = f.data->>'date') AS told,
            EXISTS (SELECT 1 FROM followup_reminders r WHERE r.followup_id = f.id AND r.kind = 'upcoming' AND r.for_date = f.data->>'date') AS reminded
       FROM records f
       JOIN records p ON p.entity = 'patient' AND p.id::text = COALESCE(
              (SELECT m.data->>'mergedInto' FROM records m WHERE m.id::text = f.data->>'patientId' AND m.entity = 'patient' AND coalesce(m.data->>'mergedInto', '') <> ''),
              f.data->>'patientId')
      WHERE f.entity = 'followup' AND NOT f.deleted AND coalesce(f.data->>'status', 'scheduled') = 'scheduled'
        AND (f.data->>'date') >= $1
        AND (NOT EXISTS (SELECT 1 FROM followup_reminders r WHERE r.followup_id = f.id AND r.kind = 'scheduled' AND r.for_date = f.data->>'date')
             OR ((f.data->>'date') <= $2 AND NOT EXISTS (SELECT 1 FROM followup_reminders r WHERE r.followup_id = f.id AND r.kind = 'upcoming' AND r.for_date = f.data->>'date')))
      ORDER BY f.data->>'date' LIMIT 200`,
    [today, tomorrow],
  );
  let handled = 0;
  for (const f of rows) {
    const soon = f.data.date <= tomorrow;
    // Booked for today or tomorrow: one message is enough.
    if (!f.told) { if (await remind(f, 'scheduled')) handled += 1; if (soon) await claimOnly(f.id, 'upcoming', f.data.date); continue; }
    if (soon && !f.reminded && await remind(f, 'upcoming')) handled += 1;
  }
  return handled;
}

async function claimOnly(followupId, kind, date) {
  await query("INSERT INTO followup_reminders (followup_id, kind, for_date, status, reason) VALUES ($1, $2, $3, 'skipped', 'covered_by_scheduled') ON CONFLICT DO NOTHING", [followupId, kind, date]);
}

export function startReminders() {
  if (timer) return;
  const tick = () => runReminders().catch((e) => console.warn('[reminders]', e.message));
  timer = setInterval(tick, EVERY_MS);
  setTimeout(tick, 15_000);
  console.log(`[reminders] follow-up reminders every ${EVERY_MS / 60000} min (channels: ${channels().join(', ') || 'none set up'})`);
}

export function stopReminders() {
  clearInterval(timer);
  timer = null;
}

/** Reminder state of a patient's follow-ups, for the doctor's screen. */
export async function remindersFor(followupIds) {
  if (!followupIds.length) return [];
  const { rows } = await query(
    `SELECT r.followup_id, r.kind, r.for_date, r.status AS claim_status, r.reason, r.created_at, n.status, n.channel, n.error, n.sent_at, n.delivered_at
       FROM followup_reminders r LEFT JOIN notifications n ON n.id = r.notification_id
      WHERE r.followup_id = ANY($1::uuid[]) ORDER BY r.created_at`,
    [followupIds],
  );
  return rows.map((r) => ({
    followupId: r.followup_id, kind: r.kind, forDate: r.for_date, status: r.status || r.claim_status, reason: r.reason, channel: r.channel,
    error: r.error, at: r.created_at, sentAt: r.sent_at, deliveredAt: r.delivered_at,
  }));
}
