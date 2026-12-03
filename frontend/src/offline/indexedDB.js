// Local database on the phone (IndexedDB via Dexie). This is the app's primary
// data store: every screen reads from here, so it works with no internet.
//
//   records  — patients, pregnancies and visits (JSON documents, like the server)
//   outbox   — the local change queue: events not yet acknowledged by the server
//   conflicts— clinical conflicts pulled from the server
//   syncLog  — history of sync attempts (timings, bytes) for the Sync screen
//   meta     — small key/value settings (last pulled sequence, event counter …)
import Dexie from 'dexie';

// Every person who signs in on this phone gets their OWN local database, so switching
// between users never re-downloads anything and nobody sees another person's copy.
// The database the app used before this change stays with the person who used it last.
const STORES = {
  records: 'id, entity, ward, patientId, updatedAt, serverSeq',
  outbox: '++seq, &eventId, status, recordId, [status+seq]',
  conflicts: 'id, recordId, status, ward',
  syncLog: '++id, at',
  meta: 'key',
};
const LEGACY_NAME = 'ruralhealth-sync';
const MAP_KEY = 'rh.userDbs';

const readMap = () => { try { return JSON.parse(localStorage.getItem(MAP_KEY) || '{}'); } catch { return {}; } };
const writeMap = (m) => { try { localStorage.setItem(MAP_KEY, JSON.stringify(m)); } catch { /* private mode */ } };

/** The local database name for a user (created on first sign-in). */
export function dbNameFor(username) {
  const map = readMap();
  if (!map[username]) {
    let last = null;
    try { last = localStorage.getItem('rh.lastUser'); } catch { /* ignore */ }
    const legacyTaken = Object.values(map).includes(LEGACY_NAME);
    map[username] = !legacyTaken && (!last || last === username) ? LEGACY_NAME : `sewika-${String(username).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    writeMap(map);
  }
  return map[username];
}

function open(name) {
  const d = new Dexie(name);
  d.version(1).stores(STORES);
  return d;
}

function initialName() {
  try {
    const u = JSON.parse(localStorage.getItem('rh.session'))?.user?.username;
    return u ? dbNameFor(u) : LEGACY_NAME;
  } catch { return LEGACY_NAME; }
}

let current = open(initialName());

/** Everything in the app uses `db`; it always points to the signed-in person's database. */
export const db = new Proxy({}, {
  get(_target, prop) {
    const value = current[prop];
    return typeof value === 'function' ? value.bind(current) : value;
  },
});

/** Switch to a user's own database (called at sign-in). */
export async function switchDatabaseTo(username) {
  const name = dbNameFor(username);
  if (current.name === name) return;
  current.close();
  current = open(name);
  await current.open();
}

/** Delete this user's local copy from the phone (sign out on a shared phone). */
export async function deleteDatabaseOf(username) {
  const map = readMap();
  const name = map[username];
  if (!name) return;
  if (current.name === name) { current.close(); current = open(LEGACY_NAME === name ? `${LEGACY_NAME}-empty` : LEGACY_NAME); }
  await Dexie.delete(name);
  delete map[username];
  writeMap(map);
}

export async function getMeta(key, fallback = null) {
  const row = await db.meta.get(key);
  return row ? row.value : fallback;
}

export function setMeta(key, value) {
  return db.meta.put({ key, value });
}

// Remove all local data (used when a different health worker signs in on a shared phone).
export async function clearLocalData() {
  await db.transaction('rw', db.records, db.outbox, db.conflicts, db.syncLog, db.meta, async () => {
    await Promise.all([db.records.clear(), db.outbox.clear(), db.conflicts.clear(), db.syncLog.clear()]);
    await db.meta.where('key').anyOf('lastSeq').delete();
  });
}

// Ask the browser not to evict our data when storage is low.
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* not supported */ }
}
