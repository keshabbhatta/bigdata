// "Forgot password": a 6-digit code is emailed to the account's address, then the
// code plus a new password change the password.
//
// Safety:
//  - only a bcrypt hash of the code is stored; it works for 10 minutes and 5 tries;
//  - a new code cancels older ones; at most 3 codes per account per 15 minutes,
//    and at least 60 seconds between two codes;
//  - the answer to "send me a code" is the same whether or not the email has an
//    account, so the form cannot be used to find out who has one.
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { query } from '../database/pool.js';
import { normalizeEmail } from '../../../shared/accounts.js';
import { httpError, validatePassword } from './accountService.js';
import { sendMail, mailMethod } from './mailer.js';
import { audit, forgetUser } from '../middleware/auth.js';

export const CODE_MINUTES = 10;
const MAX_TRIES = 5;
export const SENT_MESSAGE = 'If an account uses this email, we have sent a 6-digit code to it. The code works for 10 minutes.';

const findByEmail = async (email) => (await query('SELECT * FROM users WHERE lower(email) = $1 LIMIT 1', [email])).rows[0];

function emailBody(name, code, lang) {
  const spaced = code.split('').join(' ');
  if (lang === 'ne') {
    return {
      subject: `सेविका पासवर्ड कोड: ${code}`,
      text: `नमस्ते ${name},\n\nतपाईंको सेविका पासवर्ड बदल्ने कोड: ${code}\n\nयो कोड ${CODE_MINUTES} मिनेटसम्म मात्र चल्छ। तपाईंले माग्नुभएको होइन भने यो इमेल बेवास्ता गर्नुहोस्; तपाईंको पासवर्ड बदलिँदैन।\n\nसेविका`,
      html: page(`नमस्ते ${esc(name)},`, 'तपाईंको सेविका पासवर्ड बदल्ने कोड:', spaced, `यो कोड ${CODE_MINUTES} मिनेटसम्म मात्र चल्छ। तपाईंले माग्नुभएको होइन भने यो इमेल बेवास्ता गर्नुहोस्; तपाईंको पासवर्ड बदलिँदैन।`),
    };
  }
  return {
    subject: `Your Sewika password code: ${code}`,
    text: `Hello ${name},\n\nYour code to change your Sewika password is: ${code}\n\nIt works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email; your password will not change.\n\nSewika`,
    html: page(`Hello ${esc(name)},`, 'Your code to change your Sewika password is:', spaced, `It works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email; your password will not change.`),
  };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function page(hello, lead, code, note) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:460px;margin:0 auto;padding:24px;color:#1c2638">
  <div style="font-size:20px;font-weight:bold;color:#0b6f93">Sewika · सेविका</div>
  <p style="font-size:16px">${hello}</p>
  <p style="font-size:16px">${lead}</p>
  <div style="font-size:34px;font-weight:bold;letter-spacing:4px;background:#e1f0f6;color:#08546f;border-radius:12px;padding:16px;text-align:center">${code}</div>
  <p style="font-size:14px;color:#5f6878">${note}</p>
</div>`;
}

/** Step 1: email a code. Always answers with the same message for any email address. */
export async function requestReset(rawEmail, lang, ip) {
  const email = normalizeEmail(rawEmail || '');
  if (!email || !email.includes('@')) throw httpError(400, 'Enter the email address of your account.');
  if (!mailMethod()) throw httpError(503, 'Password reset by email is not set up on this server yet. Ask your administrator to set a new password for you.');

  const user = await findByEmail(email);
  if (!user || !user.active) {
    await audit({ username: email }, 'auth.reset_unknown', email, null, ip);
    return { message: SENT_MESSAGE };
  }
  const recent = (await query(
    "SELECT count(*)::int AS n, max(created_at) AS last FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '15 minutes'",
    [user.id],
  )).rows[0];
  if (recent.last && Date.now() - new Date(recent.last).getTime() < 60_000) throw httpError(429, 'A code was sent less than a minute ago. Check your email, or wait a minute and try again.');
  if (recent.n >= 3) throw httpError(429, 'Too many codes asked for this account. Wait 15 minutes and try again.');

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
  const saved = await query(
    `INSERT INTO password_resets (user_id, code_hash, expires_at, request_ip) VALUES ($1, $2, now() + interval '${CODE_MINUTES} minutes', $3) RETURNING id`,
    [user.id, await bcrypt.hash(code, 10), ip],
  );
  const body = emailBody(user.full_name || 'there', code, lang === 'ne' ? 'ne' : 'en');
  try {
    await sendMail({ to: user.email, toName: user.full_name, ...body });
  } catch (e) {
    console.error('[mail] password code not sent:', e.message);
    // An email that never left does not count against the person's limit of codes.
    await query('DELETE FROM password_resets WHERE id = $1', [saved.rows[0].id]).catch(() => {});
    throw httpError(502, 'We could not send the email right now. Try again in a few minutes.');
  }
  await audit({ id: user.id, username: user.username }, 'auth.reset_code_sent', user.username, null, ip);
  return { message: SENT_MESSAGE };
}

/** Step 2: check the code and set the new password. */
export async function confirmReset(rawEmail, rawCode, password, ip) {
  const email = normalizeEmail(rawEmail || '');
  const code = String(rawCode || '').replace(/\D/g, '');
  if (code.length !== 6) throw httpError(400, 'Enter the 6-digit code from the email.');
  validatePassword(password);

  const user = await findByEmail(email);
  const wrong = httpError(400, 'The code is wrong or has expired. Ask for a new code.');
  if (!user || !user.active) throw wrong;
  const reset = (await query(
    'SELECT * FROM password_resets WHERE user_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1',
    [user.id],
  )).rows[0];
  if (!reset) throw wrong;
  if (reset.attempts >= MAX_TRIES) throw httpError(429, 'Too many wrong codes. Ask for a new code.');
  if (!(await bcrypt.compare(code, reset.code_hash))) {
    await query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = $1', [reset.id]);
    await audit({ id: user.id, username: user.username }, 'auth.reset_wrong_code', user.username, null, ip);
    if (reset.attempts + 1 >= MAX_TRIES) throw httpError(429, 'Too many wrong codes. Ask for a new code.');
    throw wrong;
  }
  await query("UPDATE users SET password_hash = $2, auth_provider = 'password' WHERE id = $1", [user.id, await bcrypt.hash(password, 10)]);
  await query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
  forgetUser(user.id);
  await audit({ id: user.id, username: user.username }, 'auth.password_reset', user.username, null, ip);
  return { ok: true, message: 'Your password has been changed. Sign in with your new password.' };
}
