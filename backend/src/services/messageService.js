// Messages to patients over WhatsApp or SMS.
//
// WhatsApp uses the WhatsApp Business Platform (Meta Cloud API). Set on the server only:
//   WHATSAPP_TOKEN            permanent access token of the system user
//   WHATSAPP_PHONE_NUMBER_ID  the business phone number id
//   WHATSAPP_TEMPLATE         an approved template with one body variable {{1}} (needed to
//                             write first; free text only works within 24 hours after the
//                             patient last wrote to the business number)
//   WHATSAPP_TEMPLATE_LANG    the template's language code (default "en")
//   WHATSAPP_APP_SECRET       to check that delivery reports really come from Meta
//   WHATSAPP_VERIFY_TOKEN     any secret text, entered again in the Meta webhook settings
// SMS uses Sparrow SMS (smsService.js).
//
// A message is never reported as sent unless the provider said so:
//   not_configured  saved, but no provider is set up: nothing left the server
//   queued          the provider accepted it (WhatsApp); waiting for its report
//   sent / delivered / read / failed   reported by the provider (WhatsApp webhook)
//   sent / failed   Sparrow SMS answers at once
import crypto from 'node:crypto';
import { query } from '../database/pool.js';
import { sendSms, smsProvider, normalizeNepalMobile } from './smsService.js';

export { normalizeNepalMobile };

const GRAPH = 'https://graph.facebook.com/v21.0';

export const whatsappReady = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** Channels this server can send through, best first. */
export function channels() {
  return [...(whatsappReady() ? ['whatsapp'] : []), ...(smsProvider() ? ['sms'] : [])];
}

export const MAX_LENGTH = { sms: 480, whatsapp: 1000 };

async function sendWhatsApp(mobile, text) {
  const to = `977${mobile}`;
  const template = process.env.WHATSAPP_TEMPLATE;
  const body = template
    ? {
      messaging_product: 'whatsapp', to, type: 'template',
      template: { name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text }] }] },
    }
    : { messaging_product: 'whatsapp', to, type: 'text', text: { body: text, preview_url: false } };
  try {
    const res = await fetch(`${GRAPH}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json().catch(() => ({}));
    const id = json.messages?.[0]?.id;
    // Accepted is not sent: the webhook reports sent / delivered / read / failed later.
    if (res.ok && id) return { status: 'queued', provider: 'whatsapp', providerMessageId: id };
    return { status: 'failed', provider: 'whatsapp', error: String(json.error?.error_user_msg || json.error?.message || `HTTP ${res.status}`).slice(0, 300) };
  } catch (e) {
    return { status: 'failed', provider: 'whatsapp', error: e.message };
  }
}

/**
 * Save a message and send it. `channel` is 'whatsapp' or 'sms' (default: the best available).
 * The row is written first, so a crash while sending never loses the message.
 */
export async function sendPatientMessage({ patientId, ward, phone, message, severity = null, createdBy = null, kind = 'message', followupId = null, channel }) {
  const available = channels();
  const use = channel && available.includes(channel) ? channel : available[0] || channel || 'whatsapp';
  const row = (await query(
    `INSERT INTO notifications (patient_id, ward, phone, message, severity, created_by, channel, kind, followup_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [patientId, ward, phone, message, severity, createdBy, use, kind, followupId],
  )).rows[0];
  let result;
  if (!available.includes(use)) {
    result = { status: 'not_configured', provider: null, error: use === 'whatsapp' ? 'WhatsApp is not set up on the server.' : 'SMS is not set up on the server.' };
  } else if (use === 'whatsapp') {
    result = await sendWhatsApp(phone, message);
  } else {
    result = await sendSms(phone, message);
  }
  await query(
    `UPDATE notifications SET status = $2, provider = $3, error = $4, provider_message_id = $5, status_at = now(),
       sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE NULL END WHERE id = $1`,
    [row.id, result.status, result.provider, result.error || null, result.providerMessageId || null],
  );
  return { id: row.id, channel: use, ...result };
}

// ---- WhatsApp delivery reports (webhook) ------------------------------------------

/** Meta checks the webhook address once with a GET request. */
export function verifyWebhook(q) {
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (token && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === token) return String(q['hub.challenge'] || '');
  return null;
}

/** Reports are signed with the app secret; anything else is ignored. */
export function validSignature(rawBody, header) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !rawBody || !header?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const given = header.slice(7);
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

const ORDER = { queued: 0, sent: 1, delivered: 2, read: 3 };

/** Apply delivery reports. A late "sent" never overwrites "delivered" (reports can arrive out of order). */
export async function applyWhatsAppStatuses(payload) {
  let updated = 0;
  for (const entry of payload?.entry || []) {
    for (const change of entry.changes || []) {
      for (const s of change.value?.statuses || []) {
        if (!s.id || !['sent', 'delivered', 'read', 'failed'].includes(s.status)) continue;
        const cur = (await query("SELECT id, status FROM notifications WHERE provider = 'whatsapp' AND provider_message_id = $1", [s.id])).rows[0];
        if (!cur) continue;
        if (s.status !== 'failed' && (ORDER[cur.status] ?? -1) >= ORDER[s.status]) continue;
        const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
        const error = s.status === 'failed' ? String(s.errors?.[0]?.error_data?.details || s.errors?.[0]?.title || 'Not delivered').slice(0, 300) : null;
        await query(
          `UPDATE notifications SET status = $2::text, status_at = $3::timestamptz, error = COALESCE($4::text, error),
             sent_at = CASE WHEN $2::text = 'sent' THEN $3::timestamptz ELSE COALESCE(sent_at, CASE WHEN $2::text IN ('delivered','read') THEN $3::timestamptz END) END,
             delivered_at = CASE WHEN $2::text IN ('delivered', 'read') THEN COALESCE(delivered_at, $3::timestamptz) ELSE delivered_at END,
             read_at = CASE WHEN $2::text = 'read' THEN $3::timestamptz ELSE read_at END
           WHERE id = $1`,
          [cur.id, s.status, at, error],
        );
        updated += 1;
      }
    }
  }
  return updated;
}
