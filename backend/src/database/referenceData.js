// Loads the real public reference data (database/reference) into PostgreSQL once.
import fs from 'node:fs';
import { query } from './pool.js';
import { districts } from '../../../shared/areas.js';

const dir = new URL('./reference/', import.meta.url);
const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
// Old district names (before 2017) -> current district name(s).
const RENAMED = {
  chitawan: ['Chitwan'], dhanusa: ['Dhanusha'], kapilbastu: ['Kapilvastu'], tanahu: ['Tanahun'],
  nawalparasi: ['Nawalpur', 'Parasi'], rukum: ['Eastern Rukum', 'Western Rukum'],
};
const byName = new Map(districts.map((d) => [norm(d.name), d.id]));

export function districtIdsFor(oldName) {
  const n = norm(oldName);
  if (byName.has(n)) return [byName.get(n)];
  return (RENAMED[n] || []).map((name) => byName.get(norm(name))).filter(Boolean);
}

function parseCsv(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter(Boolean);
  const head = lines.shift().split(',');
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
}

export async function loadReferenceData() {
  const have = (await query(
    'SELECT (SELECT count(*) FROM ref_health_facilities)::int AS f, (SELECT count(*) FROM ref_indicators)::int AS i',
  )).rows[0];
  if (!have.f) {
    const rows = parseCsv(fs.readFileSync(new URL('nepal-health-facilities.csv', dir), 'utf8'));
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const params = [];
      const values = chunk.map((r, j) => {
        params.push(r.type, r.district, districtIdsFor(r.district), r.vdc, r.vdc_code || null,
          Number(r.latitude) || null, Number(r.longitude) || null);
        const b = j * 7;
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7})`;
      });
      await query(
        `INSERT INTO ref_health_facilities (type, district_old, district_ids, vdc, vdc_code, latitude, longitude)
         VALUES ${values.join(',')}`, params,
      );
    }
    console.log(`[reference] loaded ${rows.length} health facilities`);
  }
  if (!have.i) {
    const list = JSON.parse(fs.readFileSync(new URL('who-nepal-indicators.json', dir), 'utf8'));
    for (const x of list) {
      await query(
        `INSERT INTO ref_indicators (key, code, name, unit, year, value, display, source, url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (key) DO NOTHING`,
        [x.key, x.code, x.name, x.unit, x.year, x.value, x.display, x.source, x.url],
      );
    }
    console.log(`[reference] loaded ${list.length} WHO indicators`);
  }
}

// Facilities a health worker refers people or sends samples to, most capable first.
const REFERRAL_TYPES = ['Central Hospital', 'Zonal Hospital', 'Hospital', 'Private Hospital', 'Primary Health Center', 'Health Post', 'Sub Health Post'];

/** Facility counts by type (all of Nepal, or one current district) and, for a district, the list. */
export async function facilities({ districtId = null, q = '' } = {}) {
  const id = Number(districtId) || null;
  const counts = (await query(
    `SELECT type, count(*)::int AS n FROM ref_health_facilities
      WHERE $1::int IS NULL OR $1::int = ANY(district_ids) GROUP BY type ORDER BY n DESC`, [id],
  )).rows;
  const list = id
    ? (await query(
      `SELECT type, vdc, district_old AS district, latitude, longitude FROM ref_health_facilities
        WHERE $1::int = ANY(district_ids) AND type = ANY($2) AND ($3 = '' OR vdc ILIKE '%' || $3 || '%')
        ORDER BY array_position($2, type), vdc LIMIT 300`,
      [id, REFERRAL_TYPES, String(q).trim()],
    )).rows
    : [];
  return { counts, total: counts.reduce((s, c) => s + c.n, 0), facilities: list };
}

export async function indicators() {
  return (await query('SELECT key, name, unit, year, value, display, source, url FROM ref_indicators ORDER BY key')).rows;
}
