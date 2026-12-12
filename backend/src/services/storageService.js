// Object storage for attachments, lab reports and backups.
// Uses MinIO (S3-compatible) when configured; otherwise local disk, so the app
// still works on a single free cloud server. STORAGE_BACKEND=database keeps documents
// (attachments, lab reports) in PostgreSQL instead: for servers whose disk is wiped on
// every restart or deploy (Render's free plan), where files on disk would be lost.
// Nothing here is served publicly: files are only sent by API routes that check who asks.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Minio from 'minio';
import { config } from '../config.js';
import { query } from '../database/pool.js';

const localRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'storage');
const BUCKETS = ['attachments', 'lab-reports', 'backups'];

const state = { backend: 'disk', ready: false, lastError: null };
let minio = null;

// Backups are large and belong outside the database they back up: they stay on disk.
const inDatabase = (bucket) => state.backend === 'database' && bucket !== 'backups';

/** The file is recorded but no longer in storage (e.g. a server disk that was wiped). */
const missing = () => Object.assign(new Error('This file is no longer in storage. Ask the doctor to upload it again.'), { status: 410 });

export async function initStorage() {
  if (config.storageBackend === 'database') {
    state.backend = 'database';
    for (const b of BUCKETS) await fs.mkdir(path.join(localRoot, b), { recursive: true });
    state.ready = true;
    return;
  }
  if (!config.minio.endPoint) {
    state.backend = 'disk';
    for (const b of BUCKETS) await fs.mkdir(path.join(localRoot, b), { recursive: true });
    state.ready = true;
    return;
  }
  state.backend = 'minio';
  minio = new Minio.Client(config.minio);
  const tryInit = async () => {
    try {
      for (const b of BUCKETS) {
        if (!(await minio.bucketExists(b))) await minio.makeBucket(b);
      }
      // Lifecycle rule: old backups expire automatically (cost control).
      await minio.setBucketLifecycle('backups', {
        Rule: [{ ID: 'expire-old-backups', Status: 'Enabled', Filter: { Prefix: '' }, Expiration: { Days: 30 } }],
      }).catch((e) => console.warn('[storage] lifecycle rule not set:', e.message));
      state.ready = true;
      state.lastError = null;
      console.log('[storage] MinIO ready');
    } catch (e) {
      state.ready = false;
      state.lastError = e.message;
      console.warn('[storage] MinIO not reachable yet, retrying in 5s:', e.message);
      setTimeout(tryInit, 5000);
    }
  };
  await tryInit();
}

export function storageStatus() {
  return { ...state, endpoint: config.minio.endPoint || null };
}

/** Where a file is kept on local disk: the key may never climb out of its bucket's folder. */
function localFile(bucket, key) {
  const base = path.resolve(localRoot, bucket);
  const file = path.resolve(base, key);
  if (!file.startsWith(base + path.sep)) throw missing();
  return file;
}

/** Store a file. The result's `storage` says where it went; keep it with the file's metadata. */
export async function putObject(bucket, key, buffer, contentType = 'application/octet-stream') {
  if (inDatabase(bucket)) {
    await query(
      `INSERT INTO stored_objects (bucket, key, content_type, size_bytes, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (bucket, key) DO UPDATE SET content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data`,
      [bucket, key, contentType, buffer.length, buffer],
    );
    return { bucket, key, storage: 'database', size: buffer.length };
  }
  if (state.backend === 'minio') {
    if (!state.ready) throw Object.assign(new Error('Object storage is not available right now. Try again in a minute.'), { status: 503 });
    await minio.putObject(bucket, key, buffer, buffer.length, { 'Content-Type': contentType });
    return { bucket, key, storage: 'minio', size: buffer.length };
  }
  const file = localFile(bucket, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
  return { bucket, key, storage: 'disk', size: buffer.length };
}

/**
 * Read a file back. `storage` is where it was written (saved with its metadata), so files
 * stay readable after the server switches to another storage backend.
 */
export async function getObject(bucket, key, storage = null) {
  const where = storage || (inDatabase(bucket) ? 'database' : state.backend);
  if (where === 'database') {
    const row = (await query('SELECT data FROM stored_objects WHERE bucket = $1 AND key = $2', [bucket, key])).rows[0];
    if (!row) throw missing();
    return row.data;
  }
  if (where === 'minio') {
    if (!minio) throw Object.assign(new Error('Object storage is not available right now. Try again in a minute.'), { status: 503 });
    try {
      const stream = await minio.getObject(bucket, key);
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return Buffer.concat(chunks);
    } catch (e) {
      if (e.code === 'NoSuchKey' || e.code === 'NotFound') throw missing();
      throw e;
    }
  }
  try {
    return await fs.readFile(localFile(bucket, key));
  } catch (e) {
    if (e.code === 'ENOENT' || e.status === 410) throw missing();
    throw e;
  }
}

/** Remove a file (used when saving its metadata failed, so no orphan file is left behind). */
export async function deleteObject(bucket, key, storage = null) {
  const where = storage || (inDatabase(bucket) ? 'database' : state.backend);
  if (where === 'database') await query('DELETE FROM stored_objects WHERE bucket = $1 AND key = $2', [bucket, key]);
  else if (where === 'minio') await minio?.removeObject(bucket, key);
  else await fs.rm(localFile(bucket, key), { force: true });
}

export async function listObjects(bucket) {
  if (state.backend === 'minio') {
    if (!state.ready) return [];
    const out = [];
    const stream = minio.listObjectsV2(bucket, '', true);
    for await (const o of stream) out.push({ key: o.name, size: o.size, lastModified: o.lastModified });
    return out.sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1));
  }
  const dir = path.join(localRoot, bucket);
  const names = await fs.readdir(dir).catch(() => []);
  const out = [];
  for (const n of names) {
    const s = await fs.stat(path.join(dir, n));
    out.push({ key: n, size: s.size, lastModified: s.mtime });
  }
  return out.sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1));
}
