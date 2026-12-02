// Sends email (used for the "Forgot password" codes).
//
// Choose ONE way in the environment:
//   1. Brevo (free, 300 emails a day, works on Render):
//        BREVO_API_KEY=xkeysib-...   MAIL_FROM=you@gmail.com (a sender verified in Brevo)
//   2. Any SMTP server, e.g. Gmail with an app password (good on your own computer):
//        SMTP_HOST=smtp.gmail.com  SMTP_PORT=465  SMTP_USER=you@gmail.com  SMTP_PASS=<16-letter app password>
//        MAIL_FROM=you@gmail.com
//   3. Testing only: MAIL_DEV_LOG=true prints the email in the server log instead of sending it.
// MAIL_FROM_NAME sets the sender name (default "Sewika").
import nodemailer from 'nodemailer';

const clean = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
const from = () => ({ email: clean(process.env.MAIL_FROM || process.env.SMTP_USER), name: clean(process.env.MAIL_FROM_NAME) || 'Sewika' });

export function mailMethod() {
  if (clean(process.env.BREVO_API_KEY) && from().email) return 'brevo';
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  if (process.env.MAIL_DEV_LOG === 'true') return 'log';
  return null;
}

// The provider's answer to the last email that failed (no keys or codes in it) - for setup help.
let lastError = null;
export const lastMailError = () => lastError;

/** Which mail settings the server can see (names only, never their values) - for setup help. */
export function mailSettingsSeen() {
  const has = (k) => Boolean((process.env[k] || '').trim());
  return { BREVO_API_KEY: has('BREVO_API_KEY'), MAIL_FROM: has('MAIL_FROM'), SMTP_HOST: has('SMTP_HOST') };
}

/**
 * Asks the provider whether the settings work, without sending an email (Brevo: GET /account).
 * Answers at most once a minute. Returns only ok / status / Brevo's reason - never the key.
 */
let lastCheck = null;
export async function checkMailSetup() {
  if (lastCheck && Date.now() - lastCheck.time < 60_000) return lastCheck.result;
  let result;
  const method = mailMethod();
  if (method !== 'brevo') result = { method, ok: Boolean(method), note: method ? 'Only Brevo can be checked without sending.' : 'No email provider is set.' };
  else {
    try {
      const res = await fetch('https://api.brevo.com/v3/account', { headers: { 'api-key': clean(process.env.BREVO_API_KEY), Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      const body = await res.json().catch(() => ({}));
      result = res.ok
        ? { method, ok: true, status: res.status, plan: (body.plan || []).map((p) => p.type).join(', ') || null, senderIsAccountEmail: (body.email || '').toLowerCase() === from().email.toLowerCase() }
        : { method, ok: false, status: res.status, reason: [body.code, body.message].filter(Boolean).join(': ') };
    } catch (e) { result = { method, ok: false, reason: e.message }; }
  }
  lastCheck = { time: Date.now(), result };
  return result;
}

let transport;
function smtp() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    });
  }
  return transport;
}

/** Sends one email. Throws when the provider refuses it. */
export async function sendMail({ to, toName, subject, text, html }) {
  const method = mailMethod();
  if (!method) throw new Error('Email sending is not set up');
  if (method === 'log') {
    console.log(`[mail] (MAIL_DEV_LOG) to=${to} subject="${subject}"\n${text}`);
    return { via: 'log' };
  }
  if (method === 'brevo') {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': clean(process.env.BREVO_API_KEY), 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: from(), to: [{ email: to, name: toName || to }], subject, htmlContent: html, textContent: text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      let reason = (await res.text()).slice(0, 300);
      try { const j = JSON.parse(reason); reason = [j.code, j.message].filter(Boolean).join(': '); } catch { /* plain text */ }
      lastError = { at: new Date().toISOString(), provider: 'brevo', status: res.status, reason };
      throw new Error(`Brevo refused the email (${res.status}): ${reason}`);
    }
    lastError = null;
    return { via: 'brevo' };
  }
  const f = from();
  try {
    await smtp().sendMail({ from: `"${f.name}" <${f.email}>`, to, subject, text, html });
  } catch (e) {
    lastError = { at: new Date().toISOString(), provider: 'smtp', reason: String(e.message).slice(0, 300) };
    throw e;
  }
  lastError = null;
  return { via: 'smtp' };
}
