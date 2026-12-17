// Partner Events 2027 API tests: run the real Pages Function against the
// in-memory database, signed in as different teammates.
//   node --test "GSI Events 2027/tests/"
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/api/ev27/[[path]].js';
import { resetMemory } from '../../functions/api/ev27/_db.js';
import { canon, same, planMerge, canonEmail, cleanMentions, takeNotices, mapLegacyPerson } from '../../functions/api/ev27/_core.js';

const env = { EV27_STORE: 'memory', EV27_DEV_AUTH: '1' };
const KAILASH = 'kailash.gm@lyzr.com|Kailash G M', ANJU = 'anju@lyzr.com|Anju', ROHIT = 'rohit@lyzr.com|Rohit', SHIFA = 'shifa@lyzr.com|Shifa';

async function call(user, method, route, body, host = 'http://localhost:8788') {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers['X-Dev-User'] = user;
  const res = await onRequest({ request: new Request(`${host}/api/ev27/${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

beforeEach(async () => {
  resetMemory();
  // make Anju a main owner, like the seed does
  await ok(KAILASH, 'GET', 'bootstrap');
  const { onRequest: _ } = { onRequest };
  const mem = globalThis.__ev27mem.rows.ev27_people;
  mem.push({ email: 'anju@lyzr.com', name: 'Anju', title: '', is_owner: true, core: true, first_seen: null, last_seen: null, updated_at: new Date().toISOString() });
  mem.find((p) => p.email === 'kailash.gm@lyzr.com').is_owner = true;
});

// ---------------------------------------------------------------- core rules
test('emptiness and email rules', () => {
  assert.equal(canon({ a: '', b: [], c: { d: null } }), undefined);
  assert.ok(same({ sponsor: { level: '' } }, {}));
  assert.ok(!same(['a'], ['b']));
  assert.equal(canonEmail('Kailash.GM@lyzr.ai'), 'kailash.gm@lyzr.com');
  assert.equal(canonEmail('not an email'), '');
});
test('field-level merge only clashes on the same field', () => {
  const cur = { objective: 'Meet 5 GSIs', status: 'going' };
  assert.deepEqual(planMerge(cur, { status: 'booked' }, { status: 'going' }).conflicts, []);
  assert.deepEqual(planMerge(cur, { objective: 'Mine' }, { objective: 'Old' }).conflicts, ['objective']);
  assert.deepEqual(planMerge(cur, { objective: 'Meet 5 GSIs' }, { objective: 'Old' }).conflicts, [], 'same end value is not a clash');
});
test('mentions must appear in the text', () => {
  const nameOf = (e) => ({ 'anju@lyzr.com': 'Anju', 'rohit@lyzr.com': 'Rohit Kumar' })[e];
  assert.deepEqual(cleanMentions('ping @Anju and @rohit', ['anju@lyzr.com', 'rohit@lyzr.com', 'shifa@lyzr.com'], nameOf), ['anju@lyzr.com', 'rohit@lyzr.com']);
});
test('take notices', () => {
  const n = takeNotices({ actor: 'a@lyzr.com', eventId: 'E1', eventName: 'X', email: 'b@lyzr.com', before: { status: 'requested' }, after: { status: 'assigned', role: 'attendee' }, owners: [] });
  assert.equal(n[0].kind, 'approved');
  const r = takeNotices({ actor: 'b@lyzr.com', eventId: 'E1', eventName: 'X', email: 'b@lyzr.com', before: {}, after: { status: 'requested' }, owners: ['o@lyzr.com', 'b@lyzr.com'] });
  assert.deepEqual(r.map((x) => x.recipient), ['o@lyzr.com']);
});
test('legacy names map to emails', () => {
  const ppl = [{ email: 'anju@lyzr.com', name: 'Anju Menon' }, { email: 'ani@lyzr.com', name: 'Anirudh Narayan' }];
  assert.equal(mapLegacyPerson('Anju', ppl), 'anju@lyzr.com');
  assert.equal(mapLegacyPerson('n:Anirudh', ppl), 'ani@lyzr.com');
  assert.equal(mapLegacyPerson('Nobody', ppl), '');
});

// ---------------------------------------------------------------- auth
test('no sign-in, no data', async () => {
  const r = await call(null, 'GET', 'bootstrap');
  assert.equal(r.status, 401);
});
test('dev sign-in only works on localhost', async () => {
  const r = await call(KAILASH, 'GET', 'bootstrap', null, 'https://lyzr.kailash-gm.com');
  assert.equal(r.status, 401);
});
test('bootstrap adds me to the people list', async () => {
  const b = await ok(SHIFA, 'GET', 'bootstrap');
  assert.equal(b.me.email, 'shifa@lyzr.com');
  assert.ok(b.people.some((p) => p.email === 'shifa@lyzr.com' && p.first_seen));
});

// ---------------------------------------------------------------- plans
test('plan saves, versions and logs each field', async () => {
  const r = await ok(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { objective: 'Meet Accenture alliance', status: 'considering' }, base: {}, eventName: 'CES 2027' });
  assert.equal(r.plan.version, 1);
  assert.equal(r.plan.data.objective, 'Meet Accenture alliance');
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  assert.equal(b.log.filter((l) => l.kind === 'plan').length, 2);
});
test('two people editing different fields both win', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { objective: 'A' }, base: {} });
  await ok(ANJU, 'POST', 'plan', { eventId: 'E001', patch: { status: 'going' }, base: { status: '' } });
  const r = await ok(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { outcome: '10 meetings' }, base: { outcome: '' } });
  assert.deepEqual([r.plan.data.objective, r.plan.data.status, r.plan.data.outcome], ['A', 'going', '10 meetings']);
});
test('editing the same field someone just changed is a conflict, not an overwrite', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { objective: 'Old' }, base: {} });
  await ok(ANJU, 'POST', 'plan', { eventId: 'E001', patch: { objective: 'Anju version' }, base: { objective: 'Old' } });
  const r = await call(ROHIT, 'POST', 'plan', { eventId: 'E001', patch: { objective: 'Rohit version' }, base: { objective: 'Old' } });
  assert.equal(r.status, 409);
  assert.deepEqual(r.body.conflicts, ['objective']);
  assert.equal(r.body.plan.data.objective, 'Anju version');
});
test('bad values are refused', async () => {
  assert.equal((await call(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { status: 'whenever' } })).status, 400);
  assert.equal((await call(KAILASH, 'POST', 'plan', { eventId: 'E001', patch: { hacker: 1 } })).status, 400);
  assert.equal((await call(KAILASH, 'POST', 'plan', { eventId: '../x', patch: {} })).status, 400);
});
test('making someone owner notifies them', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E002', patch: { owner: 'rohit@lyzr.ai' }, base: {}, eventName: 'Google Cloud Next' });
  const b = await ok(ROHIT, 'GET', 'bootstrap');
  assert.equal(b.notifications.length, 1);
  assert.match(b.notifications[0].text, /owner of Google Cloud Next/);
  assert.equal((await ok(ROHIT, 'GET', 'bootstrap')).plans[0].data.owner, 'rohit@lyzr.com', 'lyzr.ai becomes lyzr.com');
});

// ---------------------------------------------------------------- takes
test('each person has their own take; counts are per person', async () => {
  await ok(SHIFA, 'POST', 'take', { eventId: 'E003', set: { interest: 'yes', suggest: ['booth', 'speaker'], thought: 'Big GSI turnout' } });
  await ok(ROHIT, 'POST', 'take', { eventId: 'E003', set: { interest: 'yes', suggest: ['booth'] } });
  await ok(KAILASH, 'POST', 'take', { eventId: 'E003', set: { interest: 'no' } });
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  const t = b.takes.filter((x) => x.event_id === 'E003');
  assert.equal(t.filter((x) => x.interest === 'yes').length, 2);
  assert.equal(t.filter((x) => x.suggest.includes('booth')).length, 2);
});
test('nobody can set someone else\'s interest', async () => {
  const r = await call(KAILASH, 'POST', 'take', { eventId: 'E003', email: 'shifa@lyzr.com', set: { interest: 'yes' } });
  assert.equal(r.status, 403);
});
test('request → owners hear → approve → requester hears', async () => {
  await ok(SHIFA, 'POST', 'take', { eventId: 'E004', set: { status: 'requested' }, eventName: 'Knowledge 2027' });
  let anju = await ok(ANJU, 'GET', 'bootstrap');
  assert.ok(anju.notifications.some((n) => n.kind === 'request' && /asked to go to Knowledge 2027/.test(n.text)));
  await ok(ANJU, 'POST', 'take', { eventId: 'E004', email: 'shifa@lyzr.com', set: { status: 'assigned', task: 'Run the booth demo' }, eventName: 'Knowledge 2027' });
  const shifa = await ok(SHIFA, 'GET', 'bootstrap');
  const take = shifa.takes.find((x) => x.email === 'shifa@lyzr.com');
  assert.deepEqual([take.status, take.role, take.task], ['assigned', 'attendee', 'Run the booth demo']);
  assert.ok(shifa.notifications.some((n) => n.kind === 'approved'));
});
test('assigning someone who never signed in adds them to the people list', async () => {
  await ok(KAILASH, 'POST', 'take', { eventId: 'E005', email: 'pooja@lyzr.com', set: { status: 'assigned' }, name: 'Pooja' });
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  assert.ok(b.people.some((p) => p.email === 'pooja@lyzr.com' && p.name === 'Pooja'));
  const pooja = await ok('pooja@lyzr.com|Pooja', 'GET', 'bootstrap');
  assert.ok(pooja.notifications.some((n) => n.kind === 'assigned'), 'waiting for her when she first signs in');
});

// ---------------------------------------------------------------- comments, notifications
test('comments with mentions notify; the owner hears about other notes', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E006', patch: { owner: 'anju@lyzr.com' }, base: {} });
  await ok(KAILASH, 'POST', 'person', { email: 'rohit@lyzr.com', name: 'Rohit' });
  await ok(KAILASH, 'POST', 'comment', { eventId: 'E006', section: 'objective', body: '@Rohit can you own the meeting list?', mentions: ['rohit@lyzr.com', 'shifa@lyzr.com'], eventName: 'Gitex' });
  const rohit = await ok(ROHIT, 'GET', 'bootstrap');
  assert.ok(rohit.notifications.some((n) => n.kind === 'mention'));
  const shifa = await ok(SHIFA, 'GET', 'bootstrap');
  assert.equal(shifa.notifications.length, 0, 'not mentioned in the text, so not notified');
  const anju = await ok(ANJU, 'GET', 'bootstrap');
  assert.ok(anju.notifications.some((n) => n.kind === 'comment'));
  assert.equal(anju.comments[0].section, 'objective');
});
test('only the author edits a note', async () => {
  const c = await ok(KAILASH, 'POST', 'comment', { eventId: 'E006', body: 'hello' });
  assert.equal((await call(ROHIT, 'POST', 'comment', { id: c.comment.id, body: 'changed' })).status, 403);
  const e = await ok(KAILASH, 'POST', 'comment', { id: c.comment.id, body: 'hello again' });
  assert.ok(e.comment.edited_at);
});
test('mark notifications read', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E002', patch: { owner: 'rohit@lyzr.com' }, base: {} });
  await ok(ROHIT, 'POST', 'read', { all: true });
  const b = await ok(ROHIT, 'GET', 'bootstrap');
  assert.ok(b.notifications.every((n) => n.read_at));
});

// ---------------------------------------------------------------- changes feed, undo, items
test('changes since returns only newer rows', async () => {
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  await new Promise((r) => setTimeout(r, 5));
  await ok(ANJU, 'POST', 'plan', { eventId: 'E010', patch: { status: 'going' }, base: {} });
  const c = await ok(KAILASH, 'GET', 'changes?since=' + encodeURIComponent(b.serverTime));
  assert.deepEqual(c.plans.map((p) => p.event_id), ['E010']);
  assert.equal(c.takes.length, 0);
});
test('undo restores the previous value, and refuses if changed again', async () => {
  await ok(KAILASH, 'POST', 'plan', { eventId: 'E011', patch: { objective: 'First' }, base: {} });
  await ok(ANJU, 'POST', 'plan', { eventId: 'E011', patch: { objective: 'Second' }, base: { objective: 'First' } });
  let b = await ok(KAILASH, 'GET', 'bootstrap');
  const entry = b.log.find((l) => l.kind === 'plan' && l.after === 'Second');
  const r = await ok(KAILASH, 'POST', 'undo', { logId: entry.id });
  assert.equal(r.plan.data.objective, 'First');
  assert.equal((await call(KAILASH, 'POST', 'undo', { logId: entry.id })).status, 409, 'cannot undo twice');
  b = await ok(KAILASH, 'GET', 'bootstrap');
  const first = b.log.find((l) => l.kind === 'plan' && l.after === 'First' && l.before === null);
  await ok(ROHIT, 'POST', 'plan', { eventId: 'E011', patch: { objective: 'Third' }, base: { objective: 'First' } });
  assert.equal((await call(KAILASH, 'POST', 'undo', { logId: first.id })).status, 409, 'changed again since');
});
test('team-added events and hosted events, with version checks', async () => {
  const r = await ok(KAILASH, 'POST', 'item', { coll: 'event', id: 'x1', item: { name: 'Infosys Confluence', start: '2027-05-10', city: 'Bengaluru' } });
  assert.equal(r.item.version, 1);
  assert.equal((await call(ANJU, 'POST', 'item', { coll: 'event', id: 'x1', item: { name: 'X', start: '2027-05-10' }, baseVersion: 0 })).status, 409);
  await ok(ANJU, 'POST', 'item', { coll: 'event', id: 'x1', item: { name: 'Infosys Confluence 2027', start: '2027-05-10' }, baseVersion: 1 });
  assert.equal((await call(ANJU, 'POST', 'item', { coll: 'event', id: 'x2', item: { city: 'Pune' } })).status, 400, 'needs a name and a date');
  await ok(KAILASH, 'POST', 'item', { coll: 'hosted', id: 'h1', item: { title: 'Lyzr sail · Dubai', date: '2027-01-21', going: ['shifa@lyzr.com'] } });
  assert.ok((await ok(SHIFA, 'GET', 'bootstrap')).notifications.some((n) => n.kind === 'assigned'));
  await ok(KAILASH, 'POST', 'item', { coll: 'hosted', id: 'h1', item: null });
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  assert.ok(b.items.find((i) => i.id === 'h1').deleted);
});
test('only owners change who the owners are', async () => {
  assert.equal((await call(ROHIT, 'POST', 'person', { email: 'rohit@lyzr.com', isOwner: true })).status, 403);
  await ok(ANJU, 'POST', 'person', { email: 'rohit@lyzr.com', name: 'Rohit', isOwner: true });
});
test('import an old planner backup', async () => {
  await ok(KAILASH, 'POST', 'person', { email: 'rohit@lyzr.com', name: 'Rohit' });
  const r = await ok(KAILASH, 'POST', 'import', { state: {
    plans: { E001: { status: 'going', owner: 'Rohit', going: ['Anju', 'Ghost'], activities: ['attend'], notes: 'from the old planner' } },
    votes: { E001: { Rohit: { v: 'yes', note: 'yes!' } } }, hosted: {}, media: {} } });
  assert.deepEqual(r.unmatched, ['Ghost']);
  const b = await ok(KAILASH, 'GET', 'bootstrap');
  assert.equal(b.plans.find((p) => p.event_id === 'E001').data.owner, 'rohit@lyzr.com');
  assert.equal(b.takes.find((t) => t.email === 'rohit@lyzr.com').interest, 'yes');
  assert.equal(b.takes.find((t) => t.email === 'anju@lyzr.com').status, 'assigned');
});
