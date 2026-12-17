// Partner Events 2027 API: every /api/ev27/* route (Cloudflare Pages Function).
//
// Who: a Lyzr Microsoft sign-in, checked with functions/api/_lib/lyzr-auth.js
// (Graph /me answers 200 for a live token from the Lyzr tenant). The result is
// cached for five minutes per token so each save does not also call Microsoft.
// Everyone signed in can read and edit; a person's own take (interest, what
// they think we should do, their note) can only be set by that person.
//
// Data: Supabase tables ev27_* (migration 040), reached as service_role.
// Local testing only: EV27_STORE=memory and EV27_DEV_AUTH=1 (both ignored
// unless the request is to localhost).
import { verifyLyzrToken } from '../_lib/lyzr-auth.js';
import {
  ApiError, canonEmail, cleanPatch, planMerge, same, PLAN_SHAPE, ITEM_SHAPE, TAKE_SHAPE, PERSONAL, SECTIONS, COLLS, ID_RE, EVENT_ID_RE,
  planNotices, takeNotices, commentNotices, cleanMentions, mapLegacyPerson,
} from './_core.js';
import { supabaseDb, memoryDb, selectAll } from './_db.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
});
const enc = encodeURIComponent;
const inList = (xs) => `in.(${xs.map((x) => `"${String(x).replace(/"/g, '')}"`).join(',')})`;
const isLocal = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

// ---------------------------------------------------------------- who is calling
const AUTH_CACHE = new Map();
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function tokenExpiry(token) {
  try { const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return p.exp ? p.exp * 1000 : 0; } catch { return 0; }
}
async function whoIsCalling(request, env, url) {
  if (isLocal(url) && env.EV27_DEV_AUTH === '1') {
    const dev = request.headers.get('X-Dev-User');
    if (dev) { const [e, n] = dev.split('|'); const email = canonEmail(e); if (email) return { email, name: n || email.split('@')[0] }; }
  }
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) throw new ApiError(401, 'unauthorized', 'Sign in with your Lyzr Microsoft account.');
  const key = await sha256(token);
  const hit = AUTH_CACHE.get(key);
  if (hit && hit.exp > Date.now()) return hit.user;
  const u = await verifyLyzrToken(token);
  if (!u || u.provider !== 'microsoft') throw new ApiError(401, 'unauthorized', 'That sign-in is not a live Lyzr Microsoft account. Sign in again.');
  const user = { email: canonEmail(u.email), name: u.name || u.email };
  if (AUTH_CACHE.size > 500) AUTH_CACHE.clear();
  const texp = tokenExpiry(token);
  AUTH_CACHE.set(key, { user, exp: Math.min(Date.now() + 5 * 60e3, texp || Infinity) });
  return user;
}

// ---------------------------------------------------------------- small reads
const getPlan = async (db, id) => (await db(`ev27_plans?event_id=eq.${enc(id)}&select=*`))[0] || null;
const getTake = async (db, id, email) => (await db(`ev27_takes?event_id=eq.${enc(id)}&email=eq.${enc(email)}&select=*`))[0] || null;
const getItem = async (db, coll, id) => (await db(`ev27_items?coll=eq.${enc(coll)}&id=eq.${enc(id)}&select=*`))[0] || null;
const getOwners = async (db) => (await db('ev27_people?is_owner=eq.true&select=email')).map((p) => p.email);
async function teamOf(db, id, planRow) {
  const plan = planRow === undefined ? await getPlan(db, id) : planRow;
  const takes = await db(`ev27_takes?event_id=eq.${enc(id)}&status=eq.assigned&select=email`);
  return { owner: (plan && plan.data && plan.data.owner) || '', assigned: takes.map((t) => t.email) };
}
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o ? o[k] : undefined]));
const TAKE_KEYS = Object.keys(TAKE_SHAPE);
const TAKE_DEFAULT = { interest: '', suggest: [], thought: '', status: '', role: '', task: '' };

async function writeLog(db, rows) { if (rows.length) await db('ev27_log', { method: 'POST', body: rows }); }
async function notify(ctx, list) {
  const seen = new Set();
  const rows = list.filter((n) => n.recipient && n.recipient !== ctx.me.email && !seen.has(n.recipient + n.kind) && seen.add(n.recipient + n.kind))
    .map((n) => ({ recipient: n.recipient, kind: n.kind, event_id: n.event_id || null, actor: n.actor || ctx.me.email, text: String(n.text || '').slice(0, 400), created_at: ctx.now, updated_at: ctx.now }));
  if (rows.length) await ctx.db('ev27_notifications', { method: 'POST', body: rows });
}
async function ensurePeople(ctx, list) {
  const rows = list.filter((p) => p.email).map((p) => ({ email: p.email, name: String(p.name || '').slice(0, 120), updated_at: ctx.now }));
  if (rows.length) await ctx.db('ev27_people', { method: 'POST', body: rows, prefer: 'resolution=ignore-duplicates' });
}
const evName = (body) => String((body && body.eventName) || '').slice(0, 200) || 'an event';

// ---------------------------------------------------------------- plan
async function patchPlan(ctx, eventId, rawPatch, base, eventName, opts = {}) {
  if (!EVENT_ID_RE.test(eventId || '')) throw new ApiError(400, 'bad_request', 'Unknown event.');
  const patch = cleanPatch(PLAN_SHAPE, rawPatch, 'a plan');
  const cleanBase = base && typeof base === 'object' ? base : null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await getPlan(ctx.db, eventId);
    const cur = (row && row.data) || {};
    const { conflicts, changed, next } = planMerge(cur, patch, cleanBase);
    if (conflicts.length) throw new ApiError(409, 'conflict', 'Someone else changed this while you were editing.', { conflicts, plan: row });
    if (!changed.length) return { plan: row || { event_id: eventId, data: {}, version: 0 }, changed };
    const version = ((row && row.version) || 0) + 1;
    const fields = { data: next, version, updated_by: ctx.me.email, updated_at: ctx.now };
    const saved = row
      ? await ctx.db(`ev27_plans?event_id=eq.${enc(eventId)}&version=eq.${row.version}`, { method: 'PATCH', body: fields, prefer: 'return=representation' })
      : await ctx.db('ev27_plans', { method: 'POST', body: Object.assign({ event_id: eventId }, fields), prefer: 'return=representation,resolution=ignore-duplicates' });
    if (!saved || !saved.length) continue; // someone saved in between: read again and re-check
    await writeLog(ctx.db, changed.map((k) => ({ actor: ctx.me.email, event_id: eventId, kind: 'plan', target: k, what: opts.what || 'changed ' + k,
      before: cur[k] === undefined ? null : cur[k], after: next[k] === undefined ? null : next[k], at: ctx.now, updated_at: ctx.now })));
    const team = await teamOf(ctx.db, eventId, row);
    await notify(ctx, planNotices({ actor: ctx.me.email, eventId, eventName, before: cur, after: next, changed, team }));
    return { plan: saved[0], changed };
  }
  throw new ApiError(409, 'busy', 'Several people are saving this event at once. Try again.');
}

// ---------------------------------------------------------------- takes
async function setTake(ctx, eventId, email, rawSet, base, eventName, personName) {
  if (!EVENT_ID_RE.test(eventId || '')) throw new ApiError(400, 'bad_request', 'Unknown event.');
  const who = canonEmail(email || ctx.me.email);
  if (!who) throw new ApiError(400, 'bad_request', 'Pick a person.');
  const set = cleanPatch(TAKE_SHAPE, rawSet, 'a take');
  const self = who === ctx.me.email;
  for (const k of PERSONAL) if (k in set && !self) throw new ApiError(403, 'not_yours', 'Only that person can set their own interest and suggestions.');
  if (set.status === 'requested' && !self) throw new ApiError(403, 'not_yours', 'People ask to go for themselves. Assign them instead.');
  if (set.status === 'assigned' && !set.role) set.role = set.role || undefined;
  const row = await getTake(ctx.db, eventId, who);
  const before = Object.assign({}, TAKE_DEFAULT, pick(row, TAKE_KEYS));
  for (const k of TAKE_KEYS) if (before[k] == null) before[k] = TAKE_DEFAULT[k];
  const { conflicts, changed, next } = planMerge(before, Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)), base && typeof base === 'object' ? base : null);
  if (conflicts.length) throw new ApiError(409, 'conflict', 'Someone else changed this while you were editing.', { conflicts, take: row });
  if (next.status === 'assigned' && !next.role) next.role = 'attendee';
  if (!changed.length && !(next.status === 'assigned' && before.role !== next.role)) return { take: row || Object.assign({ event_id: eventId, email: who }, before) };
  const saved = await ctx.db('ev27_takes', { method: 'POST', prefer: 'return=representation,resolution=merge-duplicates',
    body: Object.assign({ event_id: eventId, email: who }, pick(next, TAKE_KEYS), { set_by: ctx.me.email, updated_at: ctx.now, created_at: (row && row.created_at) || ctx.now }) });
  await ensurePeople(ctx, [{ email: who, name: personName }]);
  const diffKeys = TAKE_KEYS.filter((k) => !same(before[k], next[k]));
  const label = self ? describeOwnTake(before, next) : describeTake(before, next);
  await writeLog(ctx.db, [{ actor: ctx.me.email, event_id: eventId, kind: 'take', target: who, what: label, before: pick(before, diffKeys), after: pick(next, diffKeys), at: ctx.now, updated_at: ctx.now }]);
  await notify(ctx, takeNotices({ actor: ctx.me.email, eventId, eventName, email: who, before, after: next, owners: await getOwners(ctx.db) }));
  return { take: saved[0] };
}
function describeOwnTake(b, a) {
  if (a.status !== b.status) return a.status === 'requested' ? 'asked to go' : a.status === 'assigned' ? 'signed up to go' : !a.status ? 'withdrew' : 'changed their status';
  if (a.interest !== b.interest) return a.interest === 'yes' ? 'is interested' : a.interest === 'maybe' ? 'said maybe' : a.interest === 'no' ? 'said not for us' : 'cleared their interest';
  if (!same(a.suggest, b.suggest)) return 'changed what they think we should do';
  if (a.task !== b.task) return "updated what they'll do";
  return 'updated their note';
}
function describeTake(b, a) {
  if (a.status !== b.status) return a.status === 'assigned' ? (b.status === 'requested' ? 'approved a request' : 'assigned someone') : a.status === 'declined' ? 'declined a request' : 'took someone off';
  if (a.task !== b.task) return "updated what someone will do";
  return 'changed someone\'s role';
}

// ---------------------------------------------------------------- items (team-added events, Lyzr-hosted, media tips)
async function saveItem(ctx, coll, id, rawItem, baseVersion) {
  if (!COLLS.includes(coll)) throw new ApiError(400, 'bad_request', 'Unknown collection.');
  if (!ID_RE.test(id || '')) throw new ApiError(400, 'bad_request', 'Bad id.');
  const row = await getItem(ctx.db, coll, id);
  if (baseVersion != null && row && row.version !== baseVersion) throw new ApiError(409, 'conflict', 'Someone else changed this while you were editing.', { item: row });
  const live = row && !row.deleted;
  let data = null;
  if (rawItem !== null) {
    data = cleanPatch(ITEM_SHAPE[coll], rawItem, 'this item');
    if (coll === 'event' && (!data.name || !data.start)) throw new ApiError(400, 'bad_request', 'An event needs a name and a start date.');
    if (coll === 'event' && data.end && data.end < data.start) data.end = data.start;
    if (coll === 'hosted' && (!data.title || !data.date)) throw new ApiError(400, 'bad_request', 'A hosted event needs a title and a date.');
    if (coll === 'media' && !data.publication && !data.event) throw new ApiError(400, 'bad_request', 'Add the publication or the event name.');
    if (live && same(row.data, data)) return { item: row };
  } else if (!live) return { item: row };
  const version = ((row && row.version) || 0) + 1;
  const fields = { data: data || (row ? row.data : {}), deleted: data === null, version, updated_by: ctx.me.email, updated_at: ctx.now };
  const saved = row
    ? await ctx.db(`ev27_items?coll=eq.${coll}&id=eq.${enc(id)}&version=eq.${row.version}`, { method: 'PATCH', body: fields, prefer: 'return=representation' })
    : await ctx.db('ev27_items', { method: 'POST', body: Object.assign({ coll, id, created_by: ctx.me.email, created_at: ctx.now }, fields), prefer: 'return=representation,resolution=ignore-duplicates' });
  if (!saved || !saved.length) throw new ApiError(409, 'conflict', 'Someone else changed this while you were editing.', { item: await getItem(ctx.db, coll, id) });
  const noun = { event: 'event', hosted: 'Lyzr-hosted event', media: 'media tip' }[coll];
  const title = (data || (row && row.data) || {}).title || (data || (row && row.data) || {}).name || (data || (row && row.data) || {}).publication || '';
  await writeLog(ctx.db, [{ actor: ctx.me.email, event_id: coll === 'media' ? null : id, kind: 'item', target: coll + '/' + id,
    what: (data === null ? 'deleted ' : live ? 'edited ' : 'added ') + noun + (title ? ' "' + title + '"' : ''), before: live ? row.data : null, after: data, at: ctx.now, updated_at: ctx.now }]);
  if (coll === 'hosted' && data) {
    const was = live ? row.data : {};
    const ev = data.title || 'a Lyzr-hosted event';
    const list = [];
    if (data.owner && data.owner !== was.owner) list.push({ recipient: data.owner, kind: 'owner', text: `made you the owner of ${ev}`, event_id: id });
    for (const g of data.going || []) if (!(was.going || []).includes(g)) list.push({ recipient: g, kind: 'assigned', text: `added you to ${ev}`, event_id: id });
    await notify(ctx, list);
  }
  return { item: saved[0] };
}

// ---------------------------------------------------------------- comments
async function nameOfMap(db) { const ps = await db('ev27_people?select=email,name'); const m = new Map(ps.map((p) => [p.email, p.name])); return (e) => m.get(e) || ''; }
async function addComment(ctx, body) {
  const eventId = String(body.eventId || '');
  if (!EVENT_ID_RE.test(eventId)) throw new ApiError(400, 'bad_request', 'Unknown event.');
  const text = String(body.body || '').trim().slice(0, 8000);
  if (!text) throw new ApiError(400, 'bad_request', 'Write something first.');
  const section = SECTIONS.includes(body.section) ? body.section : 'general';
  const mentions = cleanMentions(text, body.mentions, await nameOfMap(ctx.db));
  const saved = await ctx.db('ev27_comments', { method: 'POST', prefer: 'return=representation',
    body: { event_id: eventId, section, author: ctx.me.email, body: text, mentions, created_at: ctx.now, updated_at: ctx.now } });
  await writeLog(ctx.db, [{ actor: ctx.me.email, event_id: eventId, kind: 'comment', target: saved[0].id, what: section === 'objective' ? 'added an objective note' : 'added a note', at: ctx.now, updated_at: ctx.now }]);
  await notify(ctx, commentNotices({ actor: ctx.me.email, eventId, eventName: evName(body), mentions, team: await teamOf(ctx.db, eventId), section }));
  return { comment: saved[0] };
}
async function editComment(ctx, body) {
  const row = (await ctx.db(`ev27_comments?id=eq.${enc(body.id)}&select=*`))[0];
  if (!row || row.deleted) throw new ApiError(404, 'not_found', 'That note is gone.');
  const owners = await getOwners(ctx.db);
  if (row.author !== ctx.me.email && !(body.delete && owners.includes(ctx.me.email))) throw new ApiError(403, 'not_yours', 'Only the person who wrote a note can change it.');
  if (body.delete) {
    const saved = await ctx.db(`ev27_comments?id=eq.${enc(row.id)}`, { method: 'PATCH', body: { deleted: true, updated_at: ctx.now }, prefer: 'return=representation' });
    return { comment: saved[0] };
  }
  const text = String(body.body || '').trim().slice(0, 8000);
  if (!text) throw new ApiError(400, 'bad_request', 'Write something first.');
  const mentions = cleanMentions(text, body.mentions, await nameOfMap(ctx.db));
  const saved = await ctx.db(`ev27_comments?id=eq.${enc(row.id)}`, { method: 'PATCH', body: { body: text, mentions, edited_at: ctx.now, updated_at: ctx.now }, prefer: 'return=representation' });
  const fresh = mentions.filter((m) => !(row.mentions || []).includes(m));
  await notify(ctx, commentNotices({ actor: ctx.me.email, eventId: row.event_id, eventName: evName(body), mentions: fresh, team: { owner: '', assigned: [] }, section: row.section }));
  return { comment: saved[0] };
}

// ---------------------------------------------------------------- undo
async function undo(ctx, logId) {
  const entry = (await ctx.db(`ev27_log?id=eq.${Number(logId) || 0}&select=*`))[0];
  if (!entry) throw new ApiError(404, 'not_found', 'That change is not in the history.');
  if (entry.undone_at) throw new ApiError(409, 'already', 'That change was already undone.');
  let result;
  if (entry.kind === 'plan') {
    result = await patchPlan(ctx, entry.event_id, { [entry.target]: entry.before }, { [entry.target]: entry.after }, 'an event', { what: 'undid a change to ' + entry.target });
  } else if (entry.kind === 'take') {
    const cur = Object.assign({}, TAKE_DEFAULT, pick(await getTake(ctx.db, entry.event_id, entry.target), TAKE_KEYS));
    const keys = Object.keys(entry.after || {});
    if (keys.some((k) => !same(cur[k], entry.after[k]))) throw new ApiError(409, 'conflict', 'This has changed again since, so it cannot be undone automatically.');
    const restore = Object.fromEntries(keys.map((k) => [k, entry.before ? entry.before[k] : TAKE_DEFAULT[k]]));
    const row = (await ctx.db('ev27_takes', { method: 'POST', prefer: 'return=representation,resolution=merge-duplicates',
      body: Object.assign({ event_id: entry.event_id, email: entry.target }, restore, { set_by: ctx.me.email, updated_at: ctx.now }) }))[0];
    await writeLog(ctx.db, [{ actor: ctx.me.email, event_id: entry.event_id, kind: 'take', target: entry.target, what: 'undid: ' + entry.what, before: entry.after, after: restore, at: ctx.now, updated_at: ctx.now }]);
    result = { take: row };
  } else if (entry.kind === 'item') {
    const [coll, id] = String(entry.target).split('/');
    const row = await getItem(ctx.db, coll, id);
    const curData = row && !row.deleted ? row.data : null;
    if (!same(curData, entry.after)) throw new ApiError(409, 'conflict', 'This has changed again since, so it cannot be undone automatically.');
    result = await saveItem(ctx, coll, id, entry.before, row ? row.version : null);
  } else throw new ApiError(400, 'cannot_undo', 'Notes and roster changes cannot be undone from here.');
  await ctx.db(`ev27_log?id=eq.${entry.id}`, { method: 'PATCH', body: { undone_at: ctx.now, undone_by: ctx.me.email, updated_at: ctx.now } });
  return result;
}

// ---------------------------------------------------------------- people
async function savePerson(ctx, body) {
  const email = canonEmail(body.email);
  if (!email) throw new ApiError(400, 'bad_request', 'A valid email is needed.');
  const row = (await ctx.db(`ev27_people?email=eq.${enc(email)}&select=*`))[0];
  const patch = { updated_at: ctx.now };
  if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 120);
  if (typeof body.title === 'string') patch.title = body.title.trim().slice(0, 120);
  if (typeof body.core === 'boolean') patch.core = body.core;
  if (typeof body.isOwner === 'boolean' && body.isOwner !== !!(row && row.is_owner)) {
    if (!(await getOwners(ctx.db)).includes(ctx.me.email)) throw new ApiError(403, 'owners_only', 'Only a main owner can change who the owners are.');
    patch.is_owner = body.isOwner;
  }
  const saved = await ctx.db('ev27_people', { method: 'POST', prefer: 'return=representation,resolution=merge-duplicates', body: Object.assign({ email, name: (row && row.name) || '' }, patch) });
  await writeLog(ctx.db, [{ actor: ctx.me.email, kind: 'person', target: email, what: row ? 'updated ' + (patch.name || row.name || email) + ' on the team list' : 'added ' + (patch.name || email) + ' to the team list', at: ctx.now, updated_at: ctx.now }]);
  return { person: saved[0] };
}
async function touchMe(ctx) {
  const row = (await ctx.db(`ev27_people?email=eq.${enc(ctx.me.email)}&select=*`))[0];
  const patch = { email: ctx.me.email, last_seen: ctx.now, updated_at: ctx.now };
  if (!row || !row.name) patch.name = ctx.me.name;
  if (!row || !row.first_seen) patch.first_seen = ctx.now;
  const saved = await ctx.db('ev27_people', { method: 'POST', prefer: 'return=representation,resolution=merge-duplicates', body: patch });
  return saved[0];
}

// ---------------------------------------------------------------- reads
async function snapshot(ctx, since) {
  const db = ctx.db, me = enc(ctx.me.email);
  const s = since ? `updated_at=gt.${enc(since)}&` : '';
  const [people, plans, takes, items, comments, notifications, log] = await Promise.all([
    selectAll(db, `ev27_people?${s}select=*&order=email`),
    selectAll(db, `ev27_plans?${s}select=*&order=event_id`),
    selectAll(db, `ev27_takes?${s}select=*&order=event_id,email`),
    selectAll(db, `ev27_items?${s}select=*&order=coll,id`),
    selectAll(db, `ev27_comments?${s}${since ? '' : 'deleted=eq.false&'}select=*&order=created_at`),
    db(`ev27_notifications?recipient=eq.${me}&${s}select=*&order=created_at.desc&limit=200`),
    db(`ev27_log?${s}select=*&order=at.desc&limit=${since ? 500 : 400}`),
  ]);
  return { people, plans, takes, items, comments, notifications, log };
}

// ---------------------------------------------------------------- old planner backups
async function importLegacy(ctx, state) {
  if (!(await getOwners(ctx.db)).includes(ctx.me.email)) throw new ApiError(403, 'owners_only', 'Only a main owner can import an old backup.');
  if (!state || typeof state !== 'object') throw new ApiError(400, 'bad_request', 'That is not a planner backup.');
  const people = await ctx.db('ev27_people?select=email,name');
  const unmatched = new Set();
  const map = (k) => { if (!k) return ''; const e = mapLegacyPerson(k, people); if (!e) unmatched.add(String(k).replace(/^[nu]:/, '')); return e; };
  const maps = (ks) => (Array.isArray(ks) ? ks : ks ? [ks] : []).map(map).filter(Boolean);
  const plans = await selectAll(ctx.db, 'ev27_plans?select=*');
  const byId = new Map(plans.map((p) => [p.event_id, p]));
  const planRows = [], takeRows = [], itemRows = [];
  for (const [id, p] of Object.entries(state.plans || {})) {
    if (!EVENT_ID_RE.test(id) || !p || typeof p !== 'object') continue;
    const raw = Object.assign({}, p, { owner: map(p.owner) });
    if (raw.booth) raw.booth = Object.assign({}, raw.booth, { staff: maps(raw.booth.staff) });
    if (raw.speaker) raw.speaker = Object.assign({}, raw.speaker, { who: maps(raw.speaker.who) });
    if (raw.panel) raw.panel = Object.assign({}, raw.panel, { who: maps(raw.panel.who) });
    if (raw.campaign) raw.campaign = Object.assign({}, raw.campaign, { owner: map(raw.campaign.owner), requestedBy: map(raw.campaign.requestedBy) });
    const clean = cleanPatch(PLAN_SHAPE, Object.fromEntries(Object.entries(raw).filter(([k]) => PLAN_SHAPE[k])), 'a plan');
    const cur = byId.get(id);
    planRows.push({ event_id: id, data: Object.assign({}, (cur && cur.data) || {}, clean), version: ((cur && cur.version) || 0) + 1, updated_by: ctx.me.email, updated_at: ctx.now });
    for (const e of maps(p.going)) takeRows.push({ event_id: id, email: e, status: 'assigned', role: 'attendee', set_by: ctx.me.email, updated_at: ctx.now });
  }
  for (const [id, vs] of Object.entries(state.votes || {})) {
    if (!EVENT_ID_RE.test(id) || !vs) continue;
    for (const [k, v] of Object.entries(vs)) {
      const e = map(k); if (!e || !v || !['yes', 'maybe', 'no'].includes(v.v)) continue;
      const t = takeRows.find((x) => x.event_id === id && x.email === e);
      if (t) Object.assign(t, { interest: v.v, thought: String(v.note || '').slice(0, 1000) });
      else takeRows.push({ event_id: id, email: e, interest: v.v, thought: String(v.note || '').slice(0, 1000), set_by: ctx.me.email, updated_at: ctx.now });
    }
  }
  for (const coll of ['hosted', 'media']) for (const [id, it] of Object.entries(state[coll] || {})) {
    if (!ID_RE.test(id) || !it) continue;
    const raw = Object.fromEntries(Object.entries(it).filter(([k]) => ITEM_SHAPE[coll][k]));
    if (coll === 'hosted') { raw.owner = map(it.owner); raw.going = maps(it.going); }
    itemRows.push({ coll, id, data: cleanPatch(ITEM_SHAPE[coll], raw, 'this item'), version: 1, created_by: ctx.me.email, updated_by: ctx.me.email, created_at: ctx.now, updated_at: ctx.now });
  }
  // takes need every column on a multi-row upsert
  const fullTakes = takeRows.map((t) => Object.assign({}, TAKE_DEFAULT, { created_at: ctx.now }, t));
  if (planRows.length) await ctx.db('ev27_plans', { method: 'POST', body: planRows, prefer: 'resolution=merge-duplicates' });
  if (fullTakes.length) await ctx.db('ev27_takes', { method: 'POST', body: fullTakes, prefer: 'resolution=merge-duplicates' });
  if (itemRows.length) await ctx.db('ev27_items', { method: 'POST', body: itemRows, prefer: 'resolution=ignore-duplicates' });
  await writeLog(ctx.db, [{ actor: ctx.me.email, kind: 'import', what: `imported an old backup: ${planRows.length} plans, ${fullTakes.length} people entries, ${itemRows.length} items`, at: ctx.now, updated_at: ctx.now }]);
  return { plans: planRows.length, takes: fullTakes.length, items: itemRows.length, unmatched: [...unmatched] };
}

// ---------------------------------------------------------------- router
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/ev27\/?/, '').replace(/\/$/, '');
  const method = request.method.toUpperCase();
  try {
    if (route === 'health') return json(200, { ok: true });
    const me = await whoIsCalling(request, env, url);
    const db = isLocal(url) && env.EV27_STORE === 'memory' ? memoryDb() : supabaseDb(env);
    const ctx = { db, me, now: new Date().toISOString() };
    let body = {};
    if (method === 'POST') {
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > 2_000_000) throw new ApiError(413, 'too_big', 'That request is too large.');
      try { body = await request.json(); } catch { throw new ApiError(400, 'bad_request', 'Send a JSON body.'); }
    }
    const R = method + ' ' + route;
    switch (R) {
      case 'GET bootstrap': {
        const serverTime = ctx.now;
        const meRow = await touchMe(ctx);
        const snap = await snapshot(ctx, null);
        return json(200, Object.assign({ me: { email: me.email, name: (meRow && meRow.name) || me.name, isOwner: !!(meRow && meRow.is_owner) }, serverTime }, snap));
      }
      case 'GET changes': {
        const since = url.searchParams.get('since') || '';
        if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(since)) throw new ApiError(400, 'bad_request', 'since must be an ISO time.');
        const serverTime = ctx.now;
        return json(200, Object.assign({ serverTime }, await snapshot(ctx, since)));
      }
      case 'POST plan': return json(200, await patchPlan(ctx, String(body.eventId || ''), body.patch, body.base, evName(body)));
      case 'POST take': return json(200, await setTake(ctx, String(body.eventId || ''), body.email, body.set, body.base, evName(body), body.name));
      case 'POST item': return json(200, await saveItem(ctx, String(body.coll || ''), String(body.id || ''), body.item === undefined ? null : body.item, body.baseVersion == null ? null : Number(body.baseVersion)));
      case 'POST comment': return json(200, body.id ? await editComment(ctx, body) : await addComment(ctx, body));
      case 'POST read': {
        const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Boolean).slice(0, 500) : [];
        if (!body.all && !ids.length) return json(200, { ok: true });
        await db(`ev27_notifications?recipient=eq.${enc(me.email)}&read_at=is.null${body.all ? '' : '&id=' + inList(ids)}`, { method: 'PATCH', body: { read_at: ctx.now, updated_at: ctx.now } });
        return json(200, { ok: true });
      }
      case 'POST undo': return json(200, await undo(ctx, body.logId));
      case 'POST person': return json(200, await savePerson(ctx, body));
      case 'GET export': {
        const [people, plans, takes, items, comments, log] = await Promise.all(['ev27_people', 'ev27_plans', 'ev27_takes', 'ev27_items', 'ev27_comments', 'ev27_log']
          .map((t) => selectAll(db, `${t}?select=*`)));
        return new Response(JSON.stringify({ exportedAt: ctx.now, exportedBy: me.email, people, plans, takes, items, comments, log }, null, 1), {
          headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="partner-events-2027-${ctx.now.slice(0, 10)}.json"`, 'Cache-Control': 'no-store' } });
      }
      case 'POST import': return json(200, await importLegacy(ctx, body.state));
      default: throw new ApiError(404, 'not_found', 'No such route: ' + R);
    }
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, Object.assign({ error: { code: e.code, message: e.message } }, e.extra || {}));
    console.error('ev27 error', e && e.stack || e);
    return json(500, { error: { code: 'server_error', message: 'Something went wrong on our side. Try again.' } });
  }
}
