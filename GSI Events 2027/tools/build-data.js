#!/usr/bin/env node
// Rebuilds data/data.js from the CSV files in data/ (events, accounts, links, and optional publications.csv).
// Usage:  node tools/build-data.js
// Edit the CSVs (Excel / Google Sheets → "Download as CSV"), then run this again.
// No dependencies; needs Node 18+.
'use strict';
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift().map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const NULLS = new Set(['null', 'None', 'NaN', 'undefined']);
const read = (f) => parseCSV(fs.readFileSync(path.join(DATA, f), 'utf8')).map((r) => { for (const k in r) if (NULLS.has(r[k])) r[k] = ''; return r; });

// ---- What Lyzr could do at each event (estimated from event type + access). ----
// A column named "possible" in events_2027.csv (values separated by "|") overrides this.
const ACT = {
  attend: 'Just attend', meetings: '1:1 meetings', sponsor: 'Sponsor', booth: 'Booth', speaker: 'Speaker',
  panel: 'Panel speaker', side: 'Side event', campaign: 'Marketing campaign'
};
function possible(e) {
  const t = e.event_type, a = e.access;
  const open = ['Open / paid ticket', 'Free registration'].includes(a);
  let p;
  switch (t) {
    case 'Hyperscaler & platform flagship':
    case 'Industry conference':
    case 'Regional / government mega-summit':
      p = ['attend', 'booth', 'sponsor', 'speaker', 'side', 'meetings']; break;
    case 'Publication summit':
      p = ['attend', 'sponsor', 'speaker', 'side', 'meetings']; break;
    case 'Hyperscaler roadshow / summit':
      p = ['attend', 'booth', 'sponsor', 'meetings']; break;
    case 'Partner ecosystem & channel':
      p = ['attend', 'sponsor', 'meetings']; break;
    case 'Analyst & advisor':
      p = ['attend', 'booth', 'sponsor', 'meetings']; break;
    case 'AI & tech community':
      p = ['attend', 'speaker', 'sponsor', 'side', 'meetings']; break;
    case 'Account-hosted (open)':
      p = ['attend', 'sponsor', 'meetings']; break;
    case 'Account-hosted (invite-only)':
      p = ['meetings']; break;
    case 'Startup / innovation door':
      p = ['speaker', 'attend']; break;
    case 'Sports & client hospitality':
      p = ['attend', 'meetings']; break;
    case 'Publication closed room':
      p = ['sponsor', 'meetings']; break;
    case 'Awards & celebrations':
      p = ['attend', 'sponsor']; break;
    case 'Client-hosted (enterprise)':
      p = open ? ['attend', 'booth', 'sponsor', 'speaker', 'side', 'meetings'] : ['side', 'meetings']; break;
    default:
      p = ['attend', 'meetings'];
  }
  if (!open && p.includes('attend') && t !== 'Sports & client hospitality') p = p.filter((x) => x !== 'attend').concat(['attend']);
  if (p.includes('speaker')) p.splice(p.indexOf('speaker') + 1, 0, 'panel'); // panels run wherever talks do
  p.push('campaign'); // any event can carry a marketing campaign
  return [...new Set(p)];
}

const events = read('events_2027.csv');
const accounts = read('accounts.csv');
const links = read('account_event_map.csv');
const pubs = fs.existsSync(path.join(DATA, 'publications.csv')) ? read('publications.csv') : [];

const ev = events.map((e) => ({
  id: e.event_id, name: e.event, org: e.organiser, host: e.host || e.organiser, hostList: e.host_list || '',
  type: e.event_type, industry: e.industry, region: e.region, country: e.country, city: e.city,
  start: e.start, end: e.end, month: (e.start || '').slice(0, 7), dateStatus: e.date_status, access: e.access,
  url: e.url, play: e.lyzr_play, note: e.note,
  possible: e.possible ? e.possible.split('|').map((s) => s.trim()).filter(Boolean) : possible(e)
}));
const ac = accounts.map((a) => ({
  id: a.account_id, name: a.account, tier: a.tier, segment: a.segment, region: a.home_region, hq: a.hq,
  revenue: a.revenue_usd_b === '' ? null : +a.revenue_usd_b, employees: a.employees === '' ? null : +a.employees,
  owner: a.lyzr_owner, source: a.list_source, note: a.note
}));
const ln = links.map((r) => ({
  id: r.map_id, a: r.account_id, e: r.event_id, role: r.role, basis: r.basis, score: +r.score, band: r.band,
  evidence: r.evidence, src: r.evidence_url, play: r.lyzr_play, pick: r.plan_pick
}));

const ids = new Set(ev.map((e) => e.id)), aids = new Set(ac.map((a) => a.id));
const bad = ln.filter((l) => !ids.has(l.e) || !aids.has(l.a));
if (bad.length) console.warn('Links pointing at unknown events/accounts (skipped):', bad.length);

const out = {
  meta: { built: new Date().toISOString(), activities: ACT },
  events: ev, accounts: ac, links: ln.filter((l) => ids.has(l.e) && aids.has(l.a)),
  // Media brands that host their own events. "match" is a regex tested against an event's organiser/host.
  pubs: pubs.map((p) => ({ name: p.publication, region: p.region, kind: p.kind, hosts: p.hosts, url: p.events_page,
    match: p.match, checked: p.last_checked }))
};
fs.writeFileSync(path.join(DATA, 'data.js'),
  '// Generated by tools/build-data.js from the CSV files in this folder. Do not edit by hand.\nwindow.LZ_DATA = ' + JSON.stringify(out) + ';\n');
console.log(`data/data.js written: ${ev.length} events, ${ac.length} accounts, ${out.links.length} links`);
