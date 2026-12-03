// Sends SMS messages to patients. One provider is built in: Sparrow SMS (Nepal),
// set with SPARROW_SMS_TOKEN and SPARROW_SMS_FROM. Without it, messages are saved
// with status "not_configured" so nothing is lost and the doctor sees why.
// Another provider can be added by writing one more function with the same shape.

export const smsProvider = () => (process.env.SPARROW_SMS_TOKEN && process.env.SPARROW_SMS_FROM ? 'sparrow' : null);

/** Nepali mobile numbers: 10 digits starting with 97 or 98 (a +977 prefix is accepted). */
export function normalizeNepalMobile(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^977/, '');
  return /^9[78]\d{8}$/.test(d) ? d : null;
}

/** Returns { status: 'sent' | 'failed' | 'not_configured', provider, error? }. */
export async function sendSms(to, text) {
  const provider = smsProvider();
  if (!provider) return { status: 'not_configured', provider: null, error: 'No SMS provider is set up on the server.' };
  try {
    const body = new URLSearchParams({ token: process.env.SPARROW_SMS_TOKEN, from: process.env.SPARROW_SMS_FROM, to, text });
    const res = await fetch('https://api.sparrowsms.com/v2/sms/', { method: 'POST', body, signal: AbortSignal.timeout(15_000) });
    const json = await res.json().catch(() => ({}));
    if (res.ok && (json.response_code === 200 || json.count >= 1)) return { status: 'sent', provider };
    return { status: 'failed', provider, error: String(json.response || json.message || `HTTP ${res.status}`).slice(0, 300) };
  } catch (e) {
    return { status: 'failed', provider, error: e.message };
  }
}
