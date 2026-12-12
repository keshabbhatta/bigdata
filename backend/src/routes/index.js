import { Router } from 'express';
import express from 'express';
import { requireAuth, requireRole, trackDevice, staffOrWorker, forgetUser, canAccessWard } from '../middleware/auth.js';
import { accountStatus, issueLinkCode, redeemLinkCode, sendRecordToPatient, sendAttachmentToPatient } from '../services/accountLinkService.js';
import { verifyWebhook, validSignature, applyWhatsAppStatuses } from '../services/messageService.js';
import { remindersFor } from '../services/reminderService.js';
import { query } from '../database/pool.js';
import * as auth from '../controllers/authController.js';
import * as care from '../controllers/careController.js';
import * as lab from '../controllers/labController.js';
import { listAlerts, markRead } from '../services/alertService.js';
import * as patients from '../controllers/patientController.js';
import * as sync from '../controllers/syncController.js';
import * as admin from '../controllers/adminController.js';
import * as attachments from '../controllers/attachmentController.js';
import * as labReports from '../services/labReportService.js';
import { listConflicts, resolveConflict } from '../services/conflictService.js';
import { getAnalytics } from '../services/analyticsService.js';
import * as reference from '../database/referenceData.js';
import { config } from '../config.js';
import { dbState } from '../database/pool.js';
import { coordinationStatus } from '../coordination/coordinator.js';

// Wrap async handlers so thrown errors reach the error middleware.
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const api = Router();

api.get('/health', (_req, res) => res.json({
  ok: true, instance: config.instanceId, time: new Date().toISOString(),
  db: dbState(), leader: coordinationStatus().isLeader,
}));

api.post('/auth/login', h(auth.login));
api.post('/auth/google', h(auth.googleLogin));
api.post('/auth/register', h(auth.register));
api.post('/auth/forgot', h(auth.forgotPassword));
api.post('/auth/reset', h(auth.resetPasswordWithCode));
api.get('/auth/config', auth.authConfig);
api.get('/auth/mail-check', h(auth.mailCheck));
api.get('/auth/me', requireAuth, auth.me);
api.post('/auth/me/ward', requireAuth, h(auth.chooseWard));
// A patient links their account to their health record with the code from the health post.
api.post('/auth/me/link', requireAuth, h(async (req, res) => {
  const r = await redeemLinkCode(req.user, req.body?.code, req.ip);
  forgetUser(req.user.id);
  res.json({ ok: true, patientId: r.patientId, ward: r.ward });
}));

// WhatsApp delivery reports from Meta (signed with the app secret; no user sign-in).
api.get('/webhooks/whatsapp', (req, res) => {
  const challenge = verifyWebhook(req.query);
  return challenge === null ? res.sendStatus(403) : res.type('text/plain').send(challenge);
});
api.post('/webhooks/whatsapp', h(async (req, res) => {
  if (!validSignature(req.rawBody, req.get('X-Hub-Signature-256'))) return res.sendStatus(401);
  await applyWhatsAppStatuses(req.body);
  return res.sendStatus(200);
}));

// Laboratory systems send results with their own key (X-Lab-Key), not a user sign-in.
api.post('/lab/results', h(lab.receiveResults));

api.use(requireAuth, trackDevice);

api.get('/patients', staffOrWorker, h(patients.listPatients));
api.post('/patients', staffOrWorker, h(patients.createPatient));
api.get('/patients/:id', staffOrWorker, h(patients.getPatient));
api.put('/patients/:id', staffOrWorker, h(patients.updatePatient));
// Does the patient have their own account? Create a code to link it.
api.get('/patients/:id/account', staffOrWorker, h(async (req, res) => res.json(await accountStatus(req.user, req.params.id))));
// A doctor shares an examination, lab result or report with the patient's own account.
api.post('/records/:id/send', requireRole('admin', 'supervisor'), h(async (req, res) => res.json(await sendRecordToPatient(req.user, req.params.id, req.ip))));
api.post('/reports/:id/send', requireRole('admin', 'supervisor'), h(async (req, res) => res.json(await sendRecordToPatient(req.user, req.params.id, req.ip))));
api.post('/patients/:id/link-code', staffOrWorker, h(async (req, res) => res.status(201).json(await issueLinkCode(req.user, req.params.id, req.body || {}, req.ip))));
// Reminder status of follow-ups (only follow-ups this user may see).
api.get('/followups/reminders', staffOrWorker, h(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);
  const allowed = ids.length ? (await query("SELECT id::text, ward FROM records WHERE id = ANY($1::uuid[]) AND entity = 'followup'", [ids])).rows : [];
  res.json({ reminders: await remindersFor(allowed.filter((r) => canAccessWard(req.user, r.ward)).map((r) => r.id)) });
}));

api.post('/sync/push', h(sync.push));
api.post('/sync/pull', h(sync.pull));
api.get('/sync/status', h(sync.status));

api.get('/doctors', staffOrWorker, h(care.listDoctors));
// Doctors get alerts to act on; health workers get told when a doctor resolves their conflict;
// patients get told when a doctor sends them a lab report. Each person only ever sees their own.
api.get('/alerts', h(async (req, res) => res.json(await listAlerts(req.user.id))));
api.post('/alerts/read', h(async (req, res) => { await markRead(req.user.id, req.body || {}); res.json({ ok: true }); }));
api.get('/lab/status', requireRole('admin', 'supervisor'), lab.labStatus);
api.get('/notifications', requireRole('admin', 'supervisor'), h(care.listNotifications));
api.post('/notifications', requireRole('admin', 'supervisor'), h(care.sendNotification));
api.get('/conflicts', staffOrWorker, h(async (req, res) => res.json({ conflicts: await listConflicts(req.user, req.query.status || 'open') })));
// Clinical decisions are made by supervisors (or admins), not by volunteers.
api.post('/conflicts/:id/resolve', requireRole('admin', 'supervisor'), h(async (req, res) => res.json(await resolveConflict(req.user, req.params.id, req.body || {}, req.ip))));

api.get('/analytics', staffOrWorker, h(async (req, res) => res.json(await getAnalytics(req.user, req.query.ward))));
// Real public reference data: WHO indicators for Nepal, and Nepal's health facilities by district.
api.get('/reference/indicators', staffOrWorker, h(async (_req, res) => res.json({ indicators: await reference.indicators() })));
api.get('/reference/facilities', staffOrWorker, h(async (req, res) => res.json(await reference.facilities({ districtId: req.query.district, q: req.query.q || '' }))));

api.post('/attachments', staffOrWorker, express.json({ limit: '8mb' }), h(attachments.upload));
// Patients: only the documents a doctor sent them.
api.get('/me/documents', h(attachments.mine));
api.post('/attachments/:id/send', requireRole('admin', 'supervisor'), h(async (req, res) => res.json(await sendAttachmentToPatient(req.user, req.params.id, req.ip))));
api.get('/attachments/:id', h(attachments.download));
api.delete('/attachments/:id', h(attachments.remove));
api.get('/records/:recordId/attachments', h(attachments.listForRecord));

// Lab reports (see services/labReportService.js). Doctors upload a report for a patient and
// send it to the patient's account; patients view and download only their own sent reports.
const doctor = requireRole('admin', 'supervisor');
const patientOnly = (req, res, next) => (req.user?.role === 'patient' ? next() : res.status(403).json({ error: 'Only a patient account can open this.' }));
function sendReportFile(res, { report, buffer }, download) {
  const ascii = report.file_name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  res.setHeader('Content-Type', report.file_type);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(report.file_name)}`);
  // Medical documents: never kept by shared caches or proxies.
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
}
api.get('/lab-reports', doctor, h(async (req, res) => res.json(await labReports.listForStaff(req.user, req.query))));
api.get('/patients/:id/lab-reports', doctor, h(async (req, res) => res.json(await labReports.listForStaff(req.user, { ...req.query, patientId: req.params.id }))));
api.get('/patients/:id/health-workers', doctor, h(async (req, res) => res.json(await labReports.healthWorkersFor(req.user, req.params.id))));
api.post('/patients/:id/lab-reports', doctor, express.json({ limit: '15mb' }), h(async (req, res) => res.status(201).json(await labReports.uploadReport(req.user, req.params.id, req.body, req.ip))));
api.delete('/lab-reports/:id', doctor, h(async (req, res) => res.json(await labReports.deleteReport(req.user, req.params.id, req.ip))));
api.post('/lab-reports/:id/send', doctor, h(async (req, res) => res.json(await labReports.sendReport(req.user, req.params.id, req.ip))));
api.get('/lab-reports/:id/file', doctor, h(async (req, res) => sendReportFile(res, await labReports.staffFile(req.user, req.params.id), Boolean(req.query.download))));
api.get('/me/lab-reports', patientOnly, h(async (req, res) => res.json(await labReports.listForPatient(req.user))));
api.get('/me/lab-reports/:id', patientOnly, h(async (req, res) => res.json(await labReports.openForPatient(req.user, req.params.id, req.ip))));
api.get('/me/lab-reports/:id/file', patientOnly, h(async (req, res) => {
  const download = Boolean(req.query.download);
  sendReportFile(res, await labReports.patientFile(req.user, req.params.id, { download }, req.ip), download);
}));

const adminOnly = requireRole('admin');
const staff = requireRole('admin', 'supervisor');
api.get('/admin/overview', staff, h(admin.overview));
api.get('/admin/audit', staff, h(admin.audits));
api.post('/admin/users', adminOnly, h(admin.addUser));
// Supervisors may approve workers and patients; doctor accounts need an admin (checked in the service).
api.post('/admin/users/:id/approve', staff, h(admin.approve));
api.delete('/admin/users/:id', staff, h(admin.reject));
api.patch('/admin/users/:id', adminOnly, h(admin.editUser));
api.post('/admin/users/:id/password', adminOnly, h(admin.setPassword));
api.post('/admin/sync-mode', adminOnly, h(admin.changeSyncMode));
api.post('/admin/backup', adminOnly, h(admin.backup));
api.get('/admin/backups', staff, h(admin.backups));
api.post('/admin/failover', adminOnly, h(admin.failover));
api.post('/admin/outbox/flush', adminOnly, h(admin.flushOutbox));
