#!/usr/bin/env node
// GSI Event Planner 2027 — small self-hosted server.
// Serves the dashboard and keeps the team's shared plan in store/state.json.
// No dependencies. Needs Node 18 or newer.
//
//   node server.js                         → http://localhost:8080
//   PORT=3000 node server.js               → another port
//   TEAM_PASSWORD=secret node server.js    → everyone must type this password (any user name) to open the site
//
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PORT = +process.env.PORT || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const PASSWORD = process.env.TEAM_PASSWORD || '';
const STORE_DIR = process.env.STORE_DIR || path.join(ROOT, 'store');
const STORE = path.join(STORE_DIR, 'state.json');
const MAX_BODY = 256 * 1024;

fs.mkdirSync(STORE_DIR, { recursive: true });

// ---------------- state ----------------
const EMPTY = () => ({ version: 0, people: [], plans: {}, votes: {}, log: [], hosted: {}, media: {} });
let state = EMPTY();
try { state = Object.assign(EMPTY(), JSON.parse(fs.readFileSync(STORE, 'utf8'))); } catch (e) { /* first run */ }

let saveTimer = null;
function writeNow() {
  clearTimeout(saveTimer); saveTimer = null;
  const tmp = STORE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, STORE); // atomic on the same disk
  const day = new Date().toISOString().slice(0, 10);
  const bak = path.join(STORE_DIR, `backup-${day}.json`);
  if (!fs.existsSync(bak)) fs.copyFileSync(STORE, bak); // one backup per day
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 200);
}
// Never lose the last edit when the server is stopped or restarted.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (saveTimer) writeNow(); process.exit(0); });

const clean = (s, n = 200) => String(s == null ? '' : s).slice(0, n);
const cleanList = (a, n = 40) => (Array.isArray(a) ? a : []).slice(0, n).map((x) => clean(x, 80)).filter(Boolean);
const obj = (v, spec) => Object.fromEntries(Object.entries(spec).map(([k, f]) => [k, f(v && v[k])]));
const str = (n) => (x) => clean(x, n);
const list = (n) => (x) => cleanList(Array.isArray(x) ? x : x ? [x] : [], n);
const PLAN_FIELDS = {
  status: str(30),
  owner: str(80),
  going: list(40),
  activities: list(12),
  sponsor: (v) => obj(v, { level: str(120), budget: str(40), status: str(30), contact: str(160) }),
  booth: (v) => obj(v, { size: str(120), staff: list(20), notes: str(300) }),
  speaker: (v) => obj(v, { format: str(40), who: list(10), topic: str(200), deadline: str(10), status: str(30) }),
  panel: (v) => obj(v, { who: list(10), topic: str(200), moderator: str(120), status: str(30) }),
  side: (v) => obj(v, { format: str(40), what: str(200), date: str(10), venue: str(120), cohost: str(120), guests: str(20), status: str(30) }),
  campaign: (v) => Object.assign(obj(v, { goal: str(300), name: str(120), channels: list(12), start: str(10), budget: str(40), assets: str(300), owner: str(80), status: str(30), requestedBy: str(80) }), { on: !!(v && v.on) }),
  partners: list(30),
  notes: str(4000)
};

// Lyzr-hosted events (hosted) and publication tips from the team (media).
const ITEM_FIELDS = {
  hosted: {
    title: str(160), format: str(30), hr: str(30), city: str(80), date: str(10), anchor: str(20), cohost: str(160),
    audience: str(200), guests: str(20), budget: str(40), venue: str(160), owner: str(80), going: list(30), stage: str(30),
    status: str(30), campaign: (x) => !!x, campaignGoal: str(300), notes: str(4000), source: str(30),
    createdBy: str(80), createdAt: str(30)
  },
  media: { publication: str(160), event: str(200), region: str(40), date: str(10), url: str(400), note: str(600), createdBy: str(80), createdAt: str(30) }
};
function applyItem(coll, id, item, by) {
  const spec = ITEM_FIELDS[coll];
  if (!spec || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  state[coll] = state[coll] || {};
  if (item == null) { delete state[coll][id]; log(by, '', 'deleted a ' + (coll === 'hosted' ? 'Lyzr-hosted event' : 'media tip')); return { deleted: true }; }
  const next = Object.fromEntries(Object.keys(spec).map((k) => [k, spec[k](item[k])]));
  next.updatedBy = by; next.updatedAt = new Date().toISOString();
  state[coll][id] = next;
  log(by, '', (coll === 'hosted' ? 'saved Lyzr-hosted event "' : 'added media tip "') + (next.title || next.event || next.publication) + '"');
  return next;
}

function applyPlan(eventId, patch, by) {
  const p = state.plans[eventId] || { version: 0 };
  const changed = [];
  for (const k of Object.keys(PLAN_FIELDS)) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, k)) {
      p[k] = PLAN_FIELDS[k](patch[k]);
      changed.push(k);
    }
  }
  if (!changed.length) return null;
  p.version = (p.version || 0) + 1;
  p.updatedBy = by; p.updatedAt = new Date().toISOString();
  state.plans[eventId] = p;
  log(by, eventId, 'updated ' + changed.join(', '));
  return p;
}
function log(by, eventId, what) {
  state.log.unshift({ at: new Date().toISOString(), by, eventId, what });
  state.log = state.log.slice(0, 500);
  state.version++;
  save();
}

// ---------------- http helpers ----------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8' };
const PUBLIC = ['index.html', 'config.js', 'assets', 'data'];

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function authed(req) {
  if (!PASSWORD) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const pass = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':');
  const a = Buffer.from(pass), b = Buffer.from(PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function body(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch (e) { reject(e); } });
  });
}
function serveFile(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  if (!PUBLIC.some((p) => rel === p || rel.startsWith(p + '/'))) return send(res, 404, 'Not found', 'text/plain');
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found', 'text/plain');
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': rel.startsWith('assets/fonts') ? 'max-age=604800' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(buf);
  });
}

// ---------------- routes ----------------
const server = http.createServer(async (req, res) => {
  if (!authed(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="GSI Event Planner"' });
    return res.end('Password required');
  }
  const url = req.url || '/';
  try {
    if (url.startsWith('/api/')) {
      if (req.method === 'GET' && url.startsWith('/api/health')) return send(res, 200, { ok: true, mode: 'server' });
      if (req.method === 'GET' && url.startsWith('/api/state')) return send(res, 200, state);
      if (req.method === 'GET' && url.startsWith('/api/backup')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="event-plan-backup.json"' });
        return res.end(JSON.stringify(state, null, 1));
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'method' });
      const b = await body(req);
      const by = clean(b.by, 80) || 'Someone';
      if (url.startsWith('/api/plan')) {
        const id = clean(b.eventId, 20);
        if (!id) return send(res, 400, { error: 'eventId' });
        const p = applyPlan(id, b.patch || {}, by);
        return send(res, 200, { ok: true, plan: p || state.plans[id] || null, version: state.version });
      }
      if (url.startsWith('/api/vote')) {
        const id = clean(b.eventId, 20), who = clean(b.person, 80);
        if (!id || !who) return send(res, 400, { error: 'eventId/person' });
        state.votes[id] = state.votes[id] || {};
        if (!b.v) delete state.votes[id][who];
        else state.votes[id][who] = { v: clean(b.v, 10), note: clean(b.note, 300), at: new Date().toISOString() };
        log(who, id, b.v ? 'marked ' + b.v : 'cleared their vote');
        return send(res, 200, { ok: true, version: state.version });
      }
      if (url.startsWith('/api/item')) {
        const r = applyItem(clean(b.coll, 20), clean(b.id, 40), b.item, by);
        if (!r) return send(res, 400, { error: 'coll/id' });
        return send(res, 200, { ok: true, item: r, version: state.version });
      }
      if (url.startsWith('/api/people')) {
        const name = clean(b.name, 80).trim();
        if (!name) return send(res, 400, { error: 'name' });
        if (!state.people.includes(name)) { state.people.push(name); log(name, '', 'joined'); }
        return send(res, 200, { ok: true, people: state.people });
      }
      if (url.startsWith('/api/import')) {
        if (!b.state || typeof b.state !== 'object') return send(res, 400, { error: 'state' });
        const s = b.state;
        for (const [id, p] of Object.entries(s.plans || {})) applyPlan(clean(id, 20), p, by);
        for (const [id, vs] of Object.entries(s.votes || {})) {
          state.votes[id] = Object.assign(state.votes[id] || {}, vs);
        }
        for (const n of s.people || []) if (!state.people.includes(n)) state.people.push(clean(n, 80));
        for (const coll of ['hosted', 'media']) for (const [id, it] of Object.entries(s[coll] || {})) applyItem(coll, clean(id, 40), it, by);
        log(by, '', 'imported a backup');
        return send(res, 200, { ok: true, version: state.version });
      }
      return send(res, 404, { error: 'unknown' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
    return serveFile(req, res, url);
  } catch (e) {
    return send(res, 400, { error: 'bad request' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`GSI Event Planner running on http://localhost:${PORT}  (team password ${PASSWORD ? 'ON' : 'OFF'})`);
  console.log(`Shared plan saved in ${STORE}`);
});
