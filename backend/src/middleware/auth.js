import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../database/pool.js';
import { NATION, inScope, scopePatterns } from '../../../shared/areas.js';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, username: user.username, name: user.full_name, role: user.role, wards: user.wards, pid: user.patient_id || null },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn },
  );
}

// The token proves who the caller is; the CURRENT role, wards and status are
// read from the users table (cached briefly), so an administrator's changes —
// switching an account off, changing its role or wards — apply within seconds,
// even to people who are already signed in.
const USER_CACHE_MS = 15_000;
const userCache = new Map();

export function forgetUser(id) {
  userCache.delete(Number(id));
}

async function currentUser(id) {
  const hit = userCache.get(Number(id));
  if (hit && Date.now() - hit.at < USER_CACHE_MS) return hit.row;
  const { rows } = await query(
    'SELECT id, username, full_name, role, wards, patient_id, active, approved FROM users WHERE id = $1', [id],
  );
  userCache.set(Number(id), { at: Date.now(), row: rows[0] || null });
  return rows[0] || null;
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sign in to continue.' });
  let p;
  try {
    p = jwt.verify(token, config.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
  }
  let u;
  try {
    u = await currentUser(p.sub);
  } catch {
    u = undefined; // database briefly unreachable (e.g. during failover): trust the token
  }
  // A patient's own account works right away: until the health post links it to
  // her patient record (which also marks it approved) she simply sees no records.
  if (u === null || (u && (!u.active || (!u.approved && u.role !== 'patient')))) {
    return res.status(401).json({ error: 'This account has been switched off. Contact your administrator.' });
  }
  req.user = u
    ? { id: u.id, username: u.username, name: u.full_name, role: u.role, wards: u.wards || [], patientId: u.patient_id || null }
    : { id: p.sub, username: p.username, name: p.name, role: p.role, wards: p.wards || [], patientId: p.pid || null };
  next();
}

// Role-based access control.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Your role does not allow this action.' });
    }
    next();
  };
}

// Patients may only read their own health record.
export function staffOrWorker(req, res, next) {
  if (req.user?.role === 'patient') return res.status(403).json({ error: 'Patients can only open their own health record.' });
  next();
}

// A user's `wards` are area scopes (all of Nepal "NP", a province, district,
// local level or single ward, see shared/areas.js). Administrators see everything;
// everyone else sees the wards inside their scopes.
export function allowedWards(user) {
  if (user.role === 'admin') return null; // null = all of Nepal
  const scopes = user.wards || [];
  return scopes.includes(NATION) ? null : scopes;
}

export function canAccessWard(user, ward) {
  return inScope(ward, allowedWards(user));
}

/** SQL LIKE patterns for the user's scopes, for `ward LIKE ANY($n)` (null = no limit). */
export function wardPatterns(user) {
  return scopePatterns(allowedWards(user));
}

// Keep track of each device that talks to the server (shown in the admin dashboard).
export async function trackDevice(req, _res, next) {
  const deviceId = req.headers['x-device-id'];
  if (deviceId && req.user) {
    req.deviceId = String(deviceId).slice(0, 80);
    const pending = Number(req.headers['x-pending-count']);
    query(
      `INSERT INTO devices (device_id, user_id, user_agent, app_version, last_seen, pending_reported)
       VALUES ($1, $2, $3, $4, now(), COALESCE($5::int, 0))
       ON CONFLICT (device_id) DO UPDATE SET user_id = $2, user_agent = $3, app_version = $4, last_seen = now(),
         pending_reported = COALESCE($5, devices.pending_reported)`,
      [req.deviceId, req.user.id, (req.headers['user-agent'] || '').slice(0, 200), req.headers['x-app-version'] || null,
        Number.isFinite(pending) ? pending : null],
    ).catch((e) => console.warn('[device] track failed:', e.message));
  }
  next();
}

export async function audit(user, action, target, details, ip) {
  try {
    await query(
      'INSERT INTO audit_log (user_id, username, action, target, details, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [user?.id || null, user?.username || null, action, target || null, details ? JSON.stringify(details) : null, ip || null],
    );
  } catch (e) {
    console.warn('[audit] failed:', e.message);
  }
}
