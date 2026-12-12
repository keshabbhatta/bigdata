// HTTP client for the Node.js API.
import { deviceId, APP_VERSION } from '../offline/device.js';
import { simulate, OfflineError } from '../offline/networkSim.js';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

let token = null;
let pendingCountHeader = 0;
export function setToken(t) { token = t; }
export function setPendingCount(n) { pendingCountHeader = n; }

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// gzip the request body when the browser supports it (saves bandwidth on 2G).
async function gzip(text) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * @returns {Promise<any>} parsed JSON. Adds `__stats` for sync requests.
 */
export async function request(path, { method, body, compress = false, auth = true, timeout = 25000 } = {}) {
  const headers = { 'X-Device-Id': deviceId, 'X-App-Version': APP_VERSION, 'X-Pending-Count': String(pendingCountHeader) };
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  let payload;
  let rawBytes = 0;
  let sentBytes = 0;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    const text = JSON.stringify(body);
    rawBytes = new TextEncoder().encode(text).length;
    payload = text;
    if (compress && rawBytes > 512) {
      const zipped = await gzip(text);
      if (zipped) { payload = zipped; headers['Content-Encoding'] = 'gzip'; }
    }
    sentBytes = typeof payload === 'string' ? rawBytes : payload.length;
  }

  await simulate(sentBytes);
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method: method || (body !== undefined ? 'POST' : 'GET'), headers, body: payload,
      // A weak 2G signal can leave a request hanging for minutes. Give up after a while and
      // treat it like no connection: the change stays safely in the outbox and is sent later.
      signal: AbortSignal.timeout ? AbortSignal.timeout(timeout) : undefined,
    });
  } catch (err) {
    throw new OfflineError(err?.name === 'TimeoutError' ? 'Connection too slow' : 'Server not reachable');
  }
  let text;
  try { text = await res.text(); } catch { throw new OfflineError('Connection dropped'); }
  await simulate(text.length);
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON */ }
  if (!res.ok) throw new ApiError(res.status, json.error || `Request failed (${res.status})`);
  if (json && typeof json === 'object') {
    Object.defineProperty(json, '__stats', { value: { rawBytes, sentBytes, receivedBytes: text.length, instance: res.headers.get('X-Instance-Id') } });
  }
  return json;
}

/** Download a protected file as a Blob. Errors carry the server's message. */
async function fetchBlob(path) {
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, { headers: { Authorization: `Bearer ${token}`, 'X-Device-Id': deviceId } });
  } catch {
    throw new OfflineError('Server not reachable');
  }
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new ApiError(res.status, json.error || `Download failed (${res.status})`);
  }
  try { return await res.blob(); } catch { throw new OfflineError('Connection dropped'); }
}

/** POST JSON with upload progress (fetch cannot report it). onProgress gets 0..1. */
function uploadJson(path, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/api${path}`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('X-Device-Id', deviceId);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = 180000;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let json = {};
      try { json = xhr.responseText ? JSON.parse(xhr.responseText) : {}; } catch { /* non-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new ApiError(xhr.status, json.error || `Request failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new OfflineError('Server not reachable'));
    xhr.ontimeout = () => reject(new OfflineError('Connection too slow'));
    xhr.send(JSON.stringify(body));
  });
}

export const api = {
  login: (username, password) => request('/auth/login', { body: { username, password, deviceId }, auth: false }),
  googleLogin: (credential, signup, tab) => request('/auth/google', { body: { credential, signup, tab }, auth: false }),
  chooseWard: (ward) => request('/auth/me/ward', { body: { ward } }),
  referenceIndicators: () => request('/reference/indicators'),
  referenceFacilities: (district, q = '') => request(`/reference/facilities?district=${encodeURIComponent(district || '')}&q=${encodeURIComponent(q)}`),
  doctors: (ward) => request(`/doctors${ward ? `?ward=${encodeURIComponent(ward)}` : ''}`, { timeout: 12000 }),
  alerts: () => request('/alerts', { timeout: 15000 }),
  readAlerts: (body) => request('/alerts/read', { body }),
  labStatus: () => request('/lab/status'),
  notifications: (patientId) => request(`/notifications?patientId=${patientId}`),
  sendNotification: (patientId, message, severity, channel) => request('/notifications', { body: { patientId, message, severity, channel } }),
  accountStatus: (patientId) => request(`/patients/${patientId}/account`, { timeout: 12000 }),
  issueLinkCode: (patientId, send) => request(`/patients/${patientId}/link-code`, { body: { send } }),
  sendRecord: (recordId) => request(`/records/${recordId}/send`, { body: {} }),
  sendReport: (reportId) => request(`/reports/${reportId}/send`, { body: {} }),
  linkAccount: (code) => request('/auth/me/link', { body: { code } }),
  followupReminders: (ids) => request(`/followups/reminders?ids=${ids.map(encodeURIComponent).join(',')}`, { timeout: 12000 }),
  register: (form) => request('/auth/register', { body: form, auth: false }),
  forgotPassword: (email, lang) => request('/auth/forgot', { body: { email, lang }, auth: false }),
  resetWithCode: (email, code, password) => request('/auth/reset', { body: { email, code, password }, auth: false }),
  me: () => request('/auth/me'),
  authConfig: () => request('/auth/config', { auth: false }),
  push: (events) => request('/sync/push', { body: { events }, compress: true, timeout: 45000 }),
  pull: (since, limit = 500) => request('/sync/pull', { body: { since, limit }, timeout: 45000 }),
  syncStatus: () => request('/sync/status'),
  conflicts: (status = 'open') => request(`/conflicts?status=${status}`),
  resolveConflict: (id, value, note, readings) => request(`/conflicts/${id}/resolve`, { body: { value, note, ...(readings ? { readings } : {}) } }),
  analytics: (ward) => request(`/analytics${ward ? `?ward=${ward}` : ''}`),
  adminOverview: () => request('/admin/overview'),
  audit: () => request('/admin/audit?limit=60'),
  addUser: (u) => request('/admin/users', { body: u }),
  approveUser: (id, patientId) => request(`/admin/users/${id}/approve`, { body: { patientId } }),
  rejectUser: (id) => request(`/admin/users/${id}`, { method: 'DELETE' }),
  updateUser: (id, changes) => request(`/admin/users/${id}`, { method: 'PATCH', body: changes }),
  resetPassword: (id, password) => request(`/admin/users/${id}/password`, { body: { password } }),
  setSyncMode: (mode) => request('/admin/sync-mode', { body: { mode } }),
  backup: () => request('/admin/backup', { body: {} }),
  backups: () => request('/admin/backups'),
  failover: () => request('/admin/failover', { body: {} }),
  flushOutbox: () => request('/admin/outbox/flush', { body: {} }),
  attachments: (recordId) => request(`/records/${recordId}/attachments`),
  myDocuments: () => request('/me/documents'),
  sendAttachment: (id) => request(`/attachments/${id}/send`, { body: {} }),
  upload: (recordId, file, dataBase64) => request('/attachments', { body: { recordId, filename: file.name, contentType: file.type, dataBase64 } }),
  // Lab reports. Doctors: upload for a patient, send to the patient, history with filters.
  labReports: (filters = {}) => request(`/lab-reports?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString()}`),
  patientLabReports: (patientId) => request(`/patients/${patientId}/lab-reports`),
  patientHealthWorkers: (patientId) => request(`/patients/${patientId}/health-workers`, { timeout: 12000 }),
  uploadLabReport: (patientId, body, onProgress) => uploadJson(`/patients/${patientId}/lab-reports`, body, onProgress),
  sendLabReport: (id) => request(`/lab-reports/${id}/send`, { body: {} }),
  deleteLabReport: (id) => request(`/lab-reports/${id}`, { method: 'DELETE' }),
  deleteAttachment: (id) => request(`/attachments/${id}`, { method: 'DELETE' }),
  // Patients: only their own reports that a doctor sent them.
  myLabReports: () => request('/me/lab-reports'),
  openMyLabReport: (id) => request(`/me/lab-reports/${id}`),
  /** The report file as a Blob (with the sign-in header: files are never at a public address). */
  labReportFile: (id, { mine = false, download = false } = {}) => fetchBlob(`${mine ? '/me' : ''}/lab-reports/${id}/file${download ? '?download=1' : ''}`),
  async download(id) {
    const res = await fetch(`${BASE}/api/attachments/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ApiError(res.status, 'Download failed');
    return res.blob();
  },
};
