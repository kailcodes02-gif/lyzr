// Partner Events 2027: database access.
// Production: Supabase PostgREST as service_role. The key is either signed on
// the fly with SUPABASE_JWT_SECRET (already a Pages secret for /api/v1) or
// taken from EV27_SUPABASE_KEY when set.
// Local testing (EV27_STORE=memory on localhost only): an in-memory stand-in
// that understands the same small subset of PostgREST requests used here.
import { ApiError } from './_core.js';

export const SUPABASE_URL = 'https://xyefbslbihjdczlzjatu.supabase.co';
// Public anon key (ships in the tracker app); PostgREST wants an apikey header, the role comes from Authorization.
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh5ZWZic2xiaWhqZGN6bHpqYXR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk5NDI4OTIsImV4cCI6MjA5NTUxODg5Mn0.ijvLMdc2724fkHd6EpDt45YOU5AuvnPdccQXzA7BGOg';

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlStr = (s) => b64url(new TextEncoder().encode(s));
async function signJwt(payload, secret) {
  const head = b64urlStr(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64urlStr(JSON.stringify(payload));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

let cachedKey = null; // { token, exp }
async function serviceKey(env) {
  if (env.EV27_SUPABASE_KEY) return env.EV27_SUPABASE_KEY;
  if (!env.SUPABASE_JWT_SECRET) throw new ApiError(503, 'not_configured', 'The events database is not connected yet: SUPABASE_JWT_SECRET is missing on the server.');
  const now = Math.floor(Date.now() / 1000);
  if (cachedKey && cachedKey.exp - 60 > now) return cachedKey.token;
  const exp = now + 3600;
  cachedKey = { token: await signJwt({ iss: 'supabase', role: 'service_role', iat: now, exp }, env.SUPABASE_JWT_SECRET), exp };
  return cachedKey.token;
}

// db(path, { method, body, prefer }) → parsed JSON (array for selects).
export function supabaseDb(env) {
  return async function db(path, { method = 'GET', body, prefer } = {}) {
    const key = await serviceKey(env);
    const headers = { apikey: env.EV27_SUPABASE_KEY || ANON_KEY, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw new ApiError(503, 'db_unreachable', 'The events database could not be reached. Try again in a moment.'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      if (res.status === 409 || (data && data.code === '23505')) throw new ApiError(409, 'duplicate', 'That row already exists.');
      if (res.status === 404 && data && /relation .* does not exist|Could not find the table/i.test(data.message || '')) throw new ApiError(503, 'not_configured', 'The events database tables are missing: run migration 040 in Supabase.');
      if (res.status >= 500 || !data) throw new ApiError(503, 'db_unreachable', 'The events database is not answering right now. Try again in a moment.');
      throw new ApiError(400, 'db_error', data.message || `Database error (${res.status})`);
    }
    return data;
  };
}

// ---------------------------------------------------------------- in-memory stand-in
const TABLES = {
  ev27_people: { pk: ['email'], defaults: () => ({ name: '', title: '', is_owner: false, core: false, first_seen: null, last_seen: null, updated_at: new Date().toISOString() }) },
  ev27_plans: { pk: ['event_id'], defaults: () => ({ data: {}, version: 0, updated_by: null, updated_at: new Date().toISOString() }) },
  ev27_takes: { pk: ['event_id', 'email'], defaults: () => ({ interest: '', suggest: [], thought: '', status: '', role: '', task: '', set_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) },
  ev27_items: { pk: ['coll', 'id'], defaults: () => ({ data: {}, version: 0, deleted: false, created_by: null, updated_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) },
  ev27_comments: { pk: ['id'], auto: 'uuid', defaults: () => ({ section: 'general', mentions: [], deleted: false, edited_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) },
  ev27_notifications: { pk: ['id'], auto: 'serial', defaults: () => ({ read_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), text: '' }) },
  ev27_log: { pk: ['id'], auto: 'serial', defaults: () => ({ at: new Date().toISOString(), undone_at: null, undone_by: null, before: null, after: null, what: '', updated_at: new Date().toISOString() }) },
};
const MEM = globalThis.__ev27mem || (globalThis.__ev27mem = { rows: Object.fromEntries(Object.keys(TABLES).map((t) => [t, []])), seq: 0 });

function parseVal(op, raw) {
  const v = decodeURIComponent(raw);
  if (op === 'in') return v.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
  if (op === 'is') return v === 'null' ? null : v === 'true';
  return v;
}
const cmp = (a, b) => (a == null && b == null ? 0 : a == null ? -1 : b == null ? 1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));
function test(row, col, op, val) {
  const x = row[col];
  const asNum = typeof x === 'number' ? Number(val) : val;
  switch (op) {
    case 'eq': return typeof x === 'boolean' ? String(x) === val : String(x) === String(val);
    case 'neq': return String(x) !== String(val);
    case 'gt': return x != null && cmp(x, asNum) > 0;
    case 'gte': return x != null && cmp(x, asNum) >= 0;
    case 'lt': return x != null && cmp(x, asNum) < 0;
    case 'in': return val.includes(String(x));
    case 'is': return val === null ? x == null : x === val;
    default: throw new Error('memdb: unsupported operator ' + op);
  }
}

export function memoryDb() {
  return async function db(path, { method = 'GET', body, prefer = '' } = {}) {
    const [table, qs = ''] = path.split('?');
    const T = TABLES[table];
    if (!T) throw new ApiError(503, 'not_configured', 'memdb: unknown table ' + table);
    const rows = MEM.rows[table];
    const filters = [], opts = { order: [], limit: Infinity, offset: 0 };
    for (const part of qs.split('&').filter(Boolean)) {
      const i = part.indexOf('='); const k = part.slice(0, i), v = part.slice(i + 1);
      if (k === 'select' || k === 'on_conflict') continue;
      if (k === 'order') { opts.order = v.split(',').map((o) => { const [c, d] = o.split('.'); return [c, d === 'desc' ? -1 : 1]; }); continue; }
      if (k === 'limit') { opts.limit = +v; continue; }
      if (k === 'offset') { opts.offset = +v; continue; }
      const j = v.indexOf('.'); filters.push([k, v.slice(0, j), parseVal(v.slice(0, j), v.slice(j + 1))]);
    }
    const match = (r) => filters.every(([c, op, val]) => test(r, c, op, val));
    const keyOf = (r) => T.pk.map((k) => r[k]).join('\u0001');
    const out = (xs) => JSON.parse(JSON.stringify(xs));
    if (method === 'GET') {
      let xs = rows.filter(match);
      if (opts.order.length) xs = xs.slice().sort((a, b) => { for (const [c, d] of opts.order) { const r = cmp(a[c], b[c]) * d; if (r) return r; } return 0; });
      return out(xs.slice(opts.offset, opts.offset + opts.limit));
    }
    if (method === 'POST') {
      const upsert = prefer.includes('resolution=merge-duplicates'), ignore = prefer.includes('resolution=ignore-duplicates');
      const made = [];
      for (const b of [].concat(body)) {
        const row = Object.assign(T.defaults(), JSON.parse(JSON.stringify(b)));
        if (T.auto === 'serial' && row.id == null) row.id = ++MEM.seq;
        if (T.auto === 'uuid' && row.id == null) row.id = crypto.randomUUID();
        const i = rows.findIndex((r) => keyOf(r) === keyOf(row));
        if (i >= 0) {
          if (upsert) { Object.assign(rows[i], JSON.parse(JSON.stringify(b))); made.push(rows[i]); continue; }
          if (ignore) continue;
          throw new ApiError(409, 'duplicate', 'That row already exists.');
        }
        rows.push(row); made.push(row);
      }
      return prefer.includes('return=representation') ? out(made) : null;
    }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, JSON.parse(JSON.stringify(body)));
      return prefer.includes('return=representation') ? out(hit) : null;
    }
    if (method === 'DELETE') {
      const keep = rows.filter((r) => !match(r)); MEM.rows[table] = keep; return null;
    }
    throw new Error('memdb: unsupported method ' + method);
  };
}
export const resetMemory = () => { for (const t of Object.keys(MEM.rows)) MEM.rows[t] = []; MEM.seq = 0; };

// Read every row of a select, 1000 at a time (PostgREST caps a response).
export async function selectAll(db, path) {
  const out = [];
  const sep = path.includes('?') ? '&' : '?';
  for (let offset = 0; ; offset += 1000) {
    const page = await db(`${path}${sep}limit=1000&offset=${offset}`);
    out.push(...(page || []));
    if (!page || page.length < 1000) return out;
  }
}
