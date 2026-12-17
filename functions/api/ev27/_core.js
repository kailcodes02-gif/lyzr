// Partner Events 2027: the rules, with no I/O (unit-tested in tests/ev27-core.test.mjs).
// What a plan, a take or an item may hold, how values are cleaned, when two
// edits clash, and who hears about a change.

export class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

// ---------------------------------------------------------------- identity
// One person, one key: lower case, Microsoft domain. name@lyzr.ai (Google) is
// the same person as name@lyzr.com (the Lyzr tenant's UPN domain).
export function canonEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) || s.length > 120) return '';
  return s.endsWith('@lyzr.ai') ? s.slice(0, -'@lyzr.ai'.length) + '@lyzr.com' : s;
}
export const isLyzr = (e) => /@lyzr\.(com|ai)$/.test(String(e || '').toLowerCase());

// ---------------------------------------------------------------- vocab
export const STAGES = ['', 'considering', 'going', 'booked', 'done', 'skipped'];
export const ACTS = ['attend', 'meetings', 'sponsor', 'booth', 'speaker', 'panel', 'side', 'campaign'];
export const INTEREST = ['', 'yes', 'maybe', 'no'];
export const TAKE_STATUS = ['', 'requested', 'assigned', 'declined'];
export const SECTIONS = ['general', 'notes', 'objective'];
export const COLLS = ['event', 'hosted', 'media'];
export const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const EVENT_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

// ---------------------------------------------------------------- cleaning
// A tiny schema language: each field is a cleaner that returns the clean value
// or throws. Unknown keys are dropped by obj().
const str = (n) => (v) => String(v == null ? '' : v).replace(/\u0000/g, '').slice(0, n);
const oneOf = (list) => (v) => { const s = String(v == null ? '' : v); if (!list.includes(s)) throw new ApiError(400, 'bad_value', `"${s}" is not one of: ${list.filter(Boolean).join(', ')}`); return s; };
const bool = () => (v) => !!v;
const email = () => (v) => { if (v == null || v === '') return ''; const e = canonEmail(v); if (!e) throw new ApiError(400, 'bad_value', `"${v}" is not an email address`); return e; };
const list = (item, max) => (v) => { const a = Array.isArray(v) ? v : v == null || v === '' ? [] : [v]; return [...new Set(a.map(item).filter((x) => x !== ''))].slice(0, max); };
const date = () => (v) => { const s = String(v == null ? '' : v); if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ApiError(400, 'bad_value', `"${s}" is not a date (YYYY-MM-DD)`); return s; };
const url = () => (v) => { const s = String(v == null ? '' : v).trim().slice(0, 500); if (s && !/^https:\/\//.test(s)) throw new ApiError(400, 'bad_value', 'Links must start with https://'); return s; };
const obj = (shape) => (v) => { const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; const out = {}; for (const [k, f] of Object.entries(shape)) if (o[k] !== undefined) out[k] = f(o[k]); return out; };

export const PLAN_SHAPE = {
  status: oneOf(STAGES),
  owner: email(),
  activities: list(oneOf(ACTS), 8),
  objective: str(4000),
  outcome: str(4000),
  notes: str(8000),
  sponsor: obj({ level: str(200), budget: str(80), status: str(40), contact: str(200) }),
  booth: obj({ size: str(200), staff: list(email(), 30), notes: str(1000) }),
  speaker: obj({ format: str(60), who: list(email(), 20), topic: str(400), deadline: date(), status: str(40) }),
  panel: obj({ who: list(email(), 20), topic: str(400), moderator: str(200), status: str(40) }),
  side: obj({ format: str(60), what: str(400), date: date(), venue: str(200), cohost: str(200), guests: str(40), status: str(40) }),
  campaign: obj({ on: bool(), goal: str(1000), name: str(200), channels: list(str(60), 12), start: date(), budget: str(80), assets: str(1000), owner: email(), status: str(40), requestedBy: email() }),
  partners: list(str(120), 40),
};

export const ITEM_SHAPE = {
  hosted: { title: str(200), format: str(40), hr: str(40), city: str(80), date: date(), anchor: str(60), cohost: str(200), audience: str(400), guests: str(40), budget: str(80), venue: str(200),
    owner: email(), going: list(email(), 40), stage: oneOf(STAGES), status: str(40), campaign: bool(), campaignGoal: str(1000), notes: str(8000), source: str(60), objective: str(4000) },
  media: { publication: str(200), event: str(300), region: str(60), date: date(), url: url(), note: str(1000) },
  event: { name: str(200), org: str(200), type: str(80), industry: str(80), region: str(60), country: str(80), city: str(80), start: date(), end: date(), url: url(), access: str(60), note: str(2000) },
};

export const TAKE_SHAPE = {
  interest: oneOf(INTEREST),
  suggest: list(oneOf(ACTS), 8),
  thought: str(1000),
  status: oneOf(TAKE_STATUS),
  role: str(60),
  task: str(1000),
};
// A person's own view; nobody else may set these for them.
export const PERSONAL = ['interest', 'suggest', 'thought'];

export function cleanPatch(shape, patch, what) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ApiError(400, 'bad_request', `Send ${what} as an object.`);
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!shape[k]) throw new ApiError(400, 'bad_field', `"${k}" is not a field of ${what}.`);
    out[k] = shape[k](v);
  }
  return out;
}

// ---------------------------------------------------------------- comparing
// Two values are "the same" when they only differ in emptiness: missing, null,
// '', [], {} and false all count as empty, at any depth. Keys are sorted.
export function canon(v) {
  if (v == null || v === '' || v === false) return undefined;
  if (Array.isArray(v)) { const a = v.map(canon).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) { const c = canon(v[k]); if (c !== undefined) o[k] = c; }
    return Object.keys(o).length ? o : undefined;
  }
  return v;
}
export const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

// Field-level compare-and-set. `base` is what the editor saw when they started,
// for the fields they touched. A field clashes when someone else changed it
// since (current != base) to something other than what this editor wants.
export function planMerge(current, patch, base) {
  const cur = current || {};
  const conflicts = [], changed = [];
  for (const k of Object.keys(patch)) {
    if (base && Object.prototype.hasOwnProperty.call(base, k) && !same(cur[k], base[k]) && !same(cur[k], patch[k])) conflicts.push(k);
    else if (!same(cur[k], patch[k])) changed.push(k);
  }
  const next = Object.assign({}, cur);
  for (const k of changed) next[k] = patch[k];
  return { conflicts, changed, next };
}

// ---------------------------------------------------------------- notifications
const ROLE_WORDS = { attendee: 'attendee', speaker: 'speaker', booth: 'booth staff', panel: 'panellist', contributor: 'contributor', lead: 'lead' };
const NOTIFY_PLAN_FIELDS = { objective: 'the objective', outcome: 'the expected outcome', status: 'the stage' };

// Who hears about a plan change. team = { owner, assigned: [emails] } before the change.
export function planNotices({ actor, eventId, eventName, before, after, changed, team }) {
  const out = [];
  if (changed.includes('owner') && after.owner && after.owner !== actor) out.push({ recipient: after.owner, kind: 'owner', text: `made you the owner of ${eventName}` });
  if (changed.includes('owner') && before.owner && before.owner !== actor && before.owner !== after.owner) out.push({ recipient: before.owner, kind: 'owner_removed', text: `changed the owner of ${eventName}` });
  const fields = changed.filter((k) => NOTIFY_PLAN_FIELDS[k]);
  if (fields.length) {
    const watchers = new Set([after.owner, before.owner, ...(team.assigned || [])].filter(Boolean));
    watchers.delete(actor);
    for (const k of ['owner']) if (changed.includes(k)) watchers.delete(after.owner); // already told above
    const what = fields.map((k) => NOTIFY_PLAN_FIELDS[k]).join(' and ');
    for (const r of watchers) out.push({ recipient: r, kind: 'plan', text: `changed ${what} of ${eventName}` });
  }
  return out.map((n) => Object.assign(n, { event_id: eventId, actor }));
}

// Who hears about a change to one person's take. owners = [emails of main owners].
export function takeNotices({ actor, eventId, eventName, email, before, after, owners }) {
  const out = [];
  const b = before || {}, a = after || {};
  const role = ROLE_WORDS[a.role] || a.role || 'attendee';
  const toOwners = (kind, text) => { for (const o of owners || []) if (o !== actor && o !== email) out.push({ recipient: o, kind, text }); };
  if (b.status !== a.status) {
    if (a.status === 'assigned' && email !== actor) out.push({ recipient: email, kind: b.status === 'requested' ? 'approved' : 'assigned', text: b.status === 'requested' ? `approved your request to go to ${eventName}` : `assigned you to ${eventName} as ${role}` });
    if (a.status === 'declined' && email !== actor) out.push({ recipient: email, kind: 'declined', text: `declined your request to go to ${eventName}` });
    if (!a.status && b.status === 'assigned' && email !== actor) out.push({ recipient: email, kind: 'unassigned', text: `took you off ${eventName}` });
    if (a.status === 'requested' && email === actor) toOwners('request', `asked to go to ${eventName}`);
  }
  if (a.interest === 'yes' && b.interest !== 'yes' && email === actor) toOwners('interest', `is interested in ${eventName}`);
  if (a.status === 'assigned' && b.status === 'assigned' && email !== actor && (a.task !== b.task || a.role !== b.role) && a.task) out.push({ recipient: email, kind: 'task', text: `updated what you'll do at ${eventName}` });
  return out.map((n) => Object.assign(n, { event_id: eventId, actor }));
}

// Mentions get their own note; the owner and the people going hear about other comments.
export function commentNotices({ actor, eventId, eventName, mentions, team, section }) {
  const out = [], told = new Set([actor]);
  for (const m of mentions || []) if (!told.has(m)) { told.add(m); out.push({ recipient: m, kind: 'mention', text: `mentioned you in ${section === 'objective' ? 'objective notes' : 'a note'} on ${eventName}` }); }
  for (const r of [team.owner, ...(team.assigned || [])]) if (r && !told.has(r)) { told.add(r); out.push({ recipient: r, kind: 'comment', text: `added a note on ${eventName}` }); }
  return out.map((n) => Object.assign(n, { event_id: eventId, actor }));
}

// Mentions are only accepted for people actually written into the text as @Name.
export function cleanMentions(body, mentions, nameOf) {
  const text = String(body || '').toLowerCase();
  return [...new Set((Array.isArray(mentions) ? mentions : []).map(canonEmail).filter(Boolean))]
    .filter((e) => { const n = String(nameOf(e) || e.split('@')[0]).toLowerCase(); const first = n.split(/\s+/)[0]; return text.includes('@' + n) || (first && text.includes('@' + first)); })
    .slice(0, 20);
}

// ---------------------------------------------------------------- old backups
// The pre-sign-in planner stored people as typed names. Map them to emails by
// name; anything that does not match is reported back, not guessed.
export function mapLegacyPerson(key, people) {
  const raw = String(key || '').replace(/^[nu]:/, '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('@')) return canonEmail(raw);
  const hit = people.find((p) => String(p.name || '').toLowerCase() === raw) || people.find((p) => String(p.name || '').toLowerCase().split(/\s+/)[0] === raw.split(/\s+/)[0]);
  return hit ? hit.email : '';
}
