// Storage of documents in the database (STORAGE_BACKEND=database) and on disk, and how the
// type of an uploaded lab report is recognised. Uses the database directly (no API needed).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.STORAGE_BACKEND = 'database';
const { config } = await import('../src/config.js');
const storage = await import('../src/services/storageService.js');
const { sniffType } = await import('../src/services/labReportService.js');
const { migrate } = await import('../src/database/migrate.js');
const { closePools } = await import('../src/database/pool.js');
after(() => closePools());

test('documents stored in the database come back byte for byte', async () => {
  await migrate();
  await storage.initStorage();
  assert.equal(storage.storageStatus().backend, 'database');
  const key = `test/${crypto.randomUUID()}.pdf`;
  const data = crypto.randomBytes(200_000);
  const put = await storage.putObject('lab-reports', key, data, 'application/pdf');
  assert.equal(put.storage, 'database');
  assert.ok((await storage.getObject('lab-reports', key, 'database')).equals(data));
  await storage.deleteObject('lab-reports', key, 'database');
  await assert.rejects(storage.getObject('lab-reports', key, 'database'), (e) => e.status === 410);
});

test('a file missing from disk is a clear 410, not a server crash; keys cannot leave the bucket', async () => {
  await assert.rejects(storage.getObject('attachments', `nope/${crypto.randomUUID()}`, 'disk'), (e) => e.status === 410);
  await assert.rejects(storage.getObject('attachments', '../../src/config.js', 'disk'), (e) => e.status === 410);
  const key = `test/${crypto.randomUUID()}.png`;
  config.storageBackend = '';
  const data = Buffer.from('disk copy');
  // Files written to disk by an earlier setup are still read from disk.
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'storage', 'lab-reports', key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  assert.ok((await storage.getObject('lab-reports', key, 'disk')).equals(data));
  await storage.deleteObject('lab-reports', key, 'disk');
});

test('the file type comes from the content, not the name', () => {
  assert.equal(sniffType(Buffer.from('%PDF-1.7\n...')), 'application/pdf');
  assert.equal(sniffType(Buffer.from('89504e470d0a1a0a0000', 'hex')), 'image/png');
  assert.equal(sniffType(Buffer.from('ffd8ffe000104a464946', 'hex')), 'image/jpeg');
  assert.equal(sniffType(Buffer.from('GIF89a')), null);
  assert.equal(sniffType(Buffer.from('PK\x03\x04')), null);
  assert.equal(sniffType(Buffer.from('<html>')), null);
  assert.equal(sniffType(Buffer.alloc(0)), null);
});
