/* Partner Events 2027 — plain JavaScript, no build step.
   Sign-in: Microsoft (Lyzr tenant), MSAL popup. Data: the site's /api/ev27
   (Cloudflare Pages Function → Supabase). Everyone signed in sees and edits the
   same plan; each person also keeps their own take on every event. */
{
  const D = window.LZ_DATA, CFG = window.LZ_CONFIG || {};
  // The app's own folder, e.g. /gsi-events_2027/ (the Microsoft redirect URI must match it exactly).
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const API = CFG.apiBase || '/api/ev27/';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MONTHS = MON.map((m, i) => '2027-' + String(i + 1).padStart(2, '0'));
  const ACTS = CFG.activities;
  const ACT = Object.fromEntries(ACTS.map((a) => [a.key, a.label]));
  const STAGES = CFG.stages;
  const STAGE = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
  const STAGE_ORDER = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
  const LS_F = 'ev27-filters-v1', LS_DEV = 'ev27-dev-user';

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const put = (el, ...kids) => el.replaceChildren(...kids.flat(3).filter((k) => k != null && k !== false));
  const uniq = (a) => [...new Set(a.filter((x) => x != null && x !== ''))];
  const lc = (s) => String(s || '').toLowerCase();
  const tierLabel = (t) => String(t || '').replace(/^\d+\s*/, '');
  const tierN = (t) => parseInt(t, 10) || 99;
  const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : null);
  const clone = (o) => JSON.parse(JSON.stringify(o || {}));
  function fmtD(s) { if (!s) return ''; const [, m, d] = s.split('-'); return (+d) + ' ' + MON[+m - 1]; }
  function fmtRange(a, b) {
    if (!a) return '';
    if (!b || a === b) return fmtD(a);
    const [, m1, d1] = a.split('-'), [, m2, d2] = b.split('-');
    return m1 === m2 ? (+d1) + '–' + (+d2) + ' ' + MON[+m1 - 1] : fmtD(a) + ' – ' + fmtD(b);
  }
  function dayRange(a, b) {
    const [, m1, d1] = a.split('-'), [, m2, d2] = (b || a).split('-');
    return m1 === m2 && d1 !== d2 ? (+d1) + '–' + (+d2) : String(+d1);
  }
  const ago = (iso) => {
    if (!iso) return '';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago'; return new Date(iso).toLocaleDateString();
  };
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600); }
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } };
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  function hue(s) { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; }

  // ---------- data ----------
  const EV = new Map(D.events.map((e) => [e.id, e]));
  const AC = new Map(D.accounts.map((a) => [a.id, a]));
  const LBE = new Map(), LBA = new Map();
  for (const l of D.links) {
    if (!LBE.has(l.e)) LBE.set(l.e, []); LBE.get(l.e).push(l);
    if (!LBA.has(l.a)) LBA.set(l.a, []); LBA.get(l.a).push(l);
  }
  for (const arr of LBE.values()) arr.sort((x, y) => y.score - x.score);
  for (const e of D.events) {
    const ls = LBE.get(e.id) || [];
    e.best = ls.length ? ls[0].score : 0;
    e.q = lc([e.name, e.org, e.host, e.city, e.country, e.region, e.type, e.industry].join(' ') + ' ' + ls.map((l) => AC.get(l.a).name).join(' '));
  }

  // ---------- sign-in (Microsoft, Lyzr tenant) ----------
  // The API checks a Graph token with User.Read. Directory search asks for
  // People.Read + User.ReadBasic.All separately, so a missing admin consent
  // never blocks signing in.
  const LOGIN_SCOPES = ['User.Read'];
  const DIR_SCOPES = ['User.Read', 'People.Read', 'User.ReadBasic.All'];
  const isLocalHost = ['localhost', '127.0.0.1'].includes(location.hostname);
  // Sign-in is a full-page redirect (the same flow MS UI uses in production): the page goes to
  // Microsoft, you sign in, Microsoft sends you straight back here signed in. No popups, so
  // nothing for a popup blocker, a lost opener or a nested popup to break.
  const hasAuthResponse = () => /[#?&]state=/.test(location.hash + location.search) && /[#?&](code|error)=/.test(location.hash + location.search);
  const LS_RETURN = "ev27-return", LS_RETRY = "ev27-signin-retry", LS_MSAL_LOG = "ev27-msal-log";
  // What MSAL did, kept across the hop to Microsoft and back, for "Details for support".
  const msalLog = {
    lines: (() => { try { return JSON.parse(sessionStorage.getItem(LS_MSAL_LOG) || "[]"); } catch (e) { return []; } })(),
    add(level, m) {
      this.lines.push(new Date().toISOString().slice(11, 19) + " " + (["ERR", "WARN", "info", "verb", "trace"][level] || level) + " " + String(m).slice(0, 300));
      if (this.lines.length > 80) this.lines.splice(0, this.lines.length - 80);
      try { sessionStorage.setItem(LS_MSAL_LOG, JSON.stringify(this.lines)); } catch (e) { /* storage blocked */ }
    }
  };
  const Auth = {
    app: null, account: null, dev: "", redirecting: false,
    async init() {
      // Local testing without Microsoft: ?dev=name@lyzr.com (only on localhost, and only if the server allows it).
      if (isLocalHost) {
        const q = new URLSearchParams(location.search).get("dev");
        if (q) lsSet(LS_DEV, q);
        this.dev = lsGet(LS_DEV) || "";
        if (this.dev) return true;
      }
      if (!window.msal) throw new Error("Microsoft sign-in did not load. Check your connection and reload.");
      msalLog.add(2, "page load " + location.pathname + location.search + (hasAuthResponse() ? " (with a sign-in answer)" : location.hash));
      this.app = new msal.PublicClientApplication({
        // navigateToLoginRequestUrl false: Microsoft brings you back to this page and the answer is read
        // here, with no extra reload in between (that reload is where the sign-in state used to get lost).
        auth: { clientId: CFG.msClientId, authority: "https://login.microsoftonline.com/" + CFG.msTenantId, redirectUri: location.origin + BASE, postLogoutRedirectUri: location.origin + BASE, navigateToLoginRequestUrl: false },
        cache: { cacheLocation: "localStorage" },
        system: { loggerOptions: { logLevel: 3, piiLoggingEnabled: false, loggerCallback: (level, m) => msalLog.add(level, m) } }
      });
      await this.app.initialize();
      const back = hasAuthResponse();
      // Coming back from Microsoft: reads the answer out of the URL, stores the account, clears the hash.
      const res = await this.app.handleRedirectPromise();
      if (res && res.account) { this.account = res.account; this.app.setActiveAccount(res.account); msalLog.add(2, "signed in"); this.restoreReturn(); return true; }
      if (back) { msalLog.add(1, "Microsoft answered but no sign-in was in progress in this tab"); return "lost"; }
      this.account = this.app.getAllAccounts()[0] || null;
      if (this.account) this.app.setActiveAccount(this.account);
      return !!this.account;
    },
    // The link you had before signing in (a personal ?u= link, an #event/… link) comes back after.
    restoreReturn() {
      let r = ""; try { r = sessionStorage.getItem(LS_RETURN) || lsGet(LS_RETURN) || ""; sessionStorage.removeItem(LS_RETURN); } catch (e) { /* ignore */ }
      lsSet(LS_RETURN, "");
      history.replaceState(null, "", location.pathname + (r || ""));
    },
    clearStuck() {
      for (const st of [window.sessionStorage, window.localStorage]) {
        try { for (const k of Object.keys(st)) if (k.includes("interaction.status")) st.removeItem(k); } catch (e) { /* storage blocked */ }
      }
    },
    // Leaves the page for Microsoft; it never returns here, the page reloads signed in.
    async signIn() {
      this.redirecting = true;
      const back = location.search + location.hash.replace(/^#(code|error)=.*$/, "");
      try { sessionStorage.setItem(LS_RETURN, back); } catch (e) { /* ignore */ }
      lsSet(LS_RETURN, back);
      const go = () => this.app.loginRedirect({ scopes: LOGIN_SCOPES, prompt: "select_account" });
      try { await go(); }
      catch (e) {
        if (e && e.errorCode === "interaction_in_progress") { msalLog.add(1, "stale interaction flag cleared"); this.clearStuck(); await go(); return; }
        this.redirecting = false; throw e;
      }
    },
    async token(scopes = LOGIN_SCOPES, interactive = true) {
      if (this.dev) return "";
      if (!this.account) throw Object.assign(new Error("Not signed in"), { signIn: true });
      try { return (await this.app.acquireTokenSilent({ account: this.account, scopes })).accessToken; }
      catch (e) {
        if (!interactive) throw e;
        // The page leaves for Microsoft and comes back; whatever was being saved is retried after.
        this.redirecting = true;
        try { sessionStorage.setItem(LS_RETURN, location.search + location.hash); } catch (x) { /* ignore */ }
        await this.app.acquireTokenRedirect({ account: this.account, scopes });
        await new Promise(() => {}); // navigating away
      }
    },
    async signOut() {
      if (this.dev) { lsSet(LS_DEV, ""); location.href = location.pathname; return; }
      this.redirecting = true;
      await this.app.logoutRedirect({ account: this.account });
    }
  };

  // ---------- API ----------
  // Reads retry quietly; writes go one at a time, in order, and the header shows Saving… / Saved / Retry.
  const Api = {
    pending: 0, lastError: '', offline: false, queue: Promise.resolve(),
    async req(method, path, body, attempt = 0) {
      const headers = { 'Content-Type': 'application/json' };
      if (Auth.dev) headers['X-Dev-User'] = Auth.dev;
      else headers.Authorization = 'Bearer ' + await Auth.token(LOGIN_SCOPES, attempt > 0);
      let res;
      try { res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
      catch (e) {
        if (attempt < 3) { await new Promise((r) => setTimeout(r, [600, 1500, 4000][attempt])); return this.req(method, path, body, attempt + 1); }
        this.offline = true; renderSync();
        throw Object.assign(new Error('You seem to be offline. Your change was not saved; try again.'), { offline: true });
      }
      this.offline = false;
      let data = null; try { data = await res.json(); } catch (e) { data = null; }
      if (res.status === 401 && attempt === 0 && !Auth.dev) return this.req(method, path, body, 1);
      if (res.status === 401) { showSignIn('Your sign-in has expired. Sign in again to keep working.'); }
      if (res.status === 503 && attempt < 2) { await new Promise((r) => setTimeout(r, 1500)); return this.req(method, path, body, attempt + 1); }
      if (!res.ok) throw Object.assign(new Error((data && data.error && data.error.message) || 'Something went wrong (' + res.status + ').'), { status: res.status, body: data || {} });
      return data;
    },
    write(path, body) {
      this.pending++; renderSync();
      const run = this.queue.then(() => this.req('POST', path, body));
      this.queue = run.catch(() => {});
      return run.then((r) => { this.lastError = ''; return r; }, (e) => { if (e.status !== 409) this.lastError = e.message; throw e; })
        .finally(() => { this.pending--; renderSync(); });
    }
  };

  const ITEM_KEYS = {
    hosted: ['title', 'format', 'hr', 'city', 'date', 'anchor', 'cohost', 'audience', 'guests', 'budget', 'venue', 'owner', 'going', 'stage', 'status', 'campaign', 'campaignGoal', 'notes', 'source', 'objective'],
    media: ['publication', 'event', 'region', 'date', 'url', 'note'],
    event: ['name', 'org', 'type', 'industry', 'region', 'country', 'city', 'start', 'end', 'url', 'access', 'note']
  };
  // ---------- the shared state ----------
  // Rows from the server, merged by key. Plans by event, takes by event and person,
  // items by collection and id, comments by id, my notifications, the change log.
  const S = { me: null, people: new Map(), plans: {}, takes: {}, items: { event: {}, hosted: {}, media: {} }, comments: new Map(), notifs: new Map(), log: new Map(), since: '', ready: false };
  const Store = {
    get me() { return S.me ? S.me.email : ''; },
    apply(snap) {
      let n = 0;
      for (const p of snap.people || []) { S.people.set(p.email, p); n++; }
      for (const p of snap.plans || []) { S.plans[p.event_id] = p; n++; }
      for (const t of snap.takes || []) { (S.takes[t.event_id] = S.takes[t.event_id] || {})[t.email] = t; n++; }
      for (const it of snap.items || []) {
        const bag = S.items[it.coll]; if (!bag) continue; n++;
        if (it.deleted) delete bag[it.id];
        else bag[it.id] = Object.assign({}, it.data, { id: it.id, version: it.version, createdBy: it.created_by, createdAt: it.created_at, updatedBy: it.updated_by, updatedAt: it.updated_at });
      }
      for (const c of snap.comments || []) { if (c.deleted) S.comments.delete(c.id); else S.comments.set(c.id, c); n++; }
      for (const x of snap.notifications || []) { S.notifs.set(x.id, x); n++; }
      for (const l of snap.log || []) { S.log.set(l.id, l); n++; }
      if (S.log.size > 800) { const keep = [...S.log.values()].sort((a, b) => b.id - a.id).slice(0, 600); S.log = new Map(keep.map((l) => [l.id, l])); }
      if ((snap.items || []).some((i) => i.coll === 'event')) syncCustomEvents();
      return n;
    },
    async bootstrap() {
      const b = await Api.req('GET', 'bootstrap');
      S.me = b.me; this.apply(b); S.since = b.serverTime; S.ready = true;
    },
    async poll() {
      if (!S.ready || document.hidden) return;
      // ask with a little overlap; merging the same row twice is harmless
      const since = new Date(new Date(S.since).getTime() - 5000).toISOString();
      try {
        const c = await Api.req('GET', 'changes?since=' + encodeURIComponent(since));
        const before = JSON.stringify([S.plans, S.takes]).length + S.comments.size * 7 + S.notifs.size * 13 + S.log.size * 17 + JSON.stringify(S.items).length;
        this.apply(c); S.since = c.serverTime;
        const after = JSON.stringify([S.plans, S.takes]).length + S.comments.size * 7 + S.notifs.size * 13 + S.log.size * 17 + JSON.stringify(S.items).length;
        if (before !== after || (c.plans || []).length || (c.takes || []).length || (c.notifications || []).length) changedRemote();
        else renderSync();
      } catch (e) { renderSync(); }
    },
    async savePlan(id, patch, base) {
      const r = await Api.write('plan', { eventId: id, patch, base, eventName: eventName(id) });
      if (r.plan && r.plan.event_id) S.plans[id] = r.plan;
      this.poll();
      return r;
    },
    // set: { interest, suggest, thought, status, role, task }. Shows the change at once, undoes it if the save fails.
    async setTake(id, email, set, extra) {
      const who = email || this.me;
      const bag = S.takes[id] = S.takes[id] || {};
      const prev = bag[who] ? Object.assign({}, bag[who]) : null;
      bag[who] = Object.assign({ event_id: id, email: who, interest: '', suggest: [], thought: '', status: '', role: '', task: '' }, prev, set, { updated_at: new Date().toISOString() });
      if (set.status === 'assigned' && !bag[who].role) bag[who].role = 'attendee';
      try {
        const r = await Api.write('take', Object.assign({ eventId: id, email: who, set, eventName: eventName(id) }, extra || {}));
        if (r.take) bag[who] = r.take;
        this.poll();
        return r;
      } catch (e) { if (prev) bag[who] = prev; else delete bag[who]; throw e; }
    },
    async saveItem(coll, id, item, baseVersion) {
      if (item) item = Object.fromEntries(Object.entries(item).filter(([k]) => ITEM_KEYS[coll].includes(k)));
      const r = await Api.write('item', { coll, id, item, baseVersion: baseVersion == null ? null : baseVersion });
      if (r.item) this.apply({ items: [r.item] });
      this.poll();
      return r;
    },
    async comment(payload) {
      const r = await Api.write('comment', Object.assign({ eventName: eventName(payload.eventId) }, payload));
      if (r.comment) this.apply({ comments: [r.comment] });
      this.poll();
      return r;
    },
    async readNotifs(ids) {
      const now = new Date().toISOString();
      for (const x of S.notifs.values()) if (!x.read_at && (ids === 'all' || ids.includes(x.id))) x.read_at = now;
      renderBell();
      try { await Api.write('read', ids === 'all' ? { all: true } : { ids }); } catch (e) { /* will show again on next refresh */ }
    },
    async undo(logId) { const r = await Api.write('undo', { logId }); await this.poll(); return r; },
    async savePerson(p) {
      const r = await Api.write('person', p);
      if (r.person) S.people.set(r.person.email, r.person);
      return r;
    }
  };

  // ---------- people ----------
  // A person is their email. Names come from the team list, then Microsoft directory search.
  const People = {
    extra: new Map(), // people seen in directory search this session
    dirOk: null, needConsent: false, cache: new Map(),
    get(k) { return S.people.get(k) || this.extra.get(k) || null; },
    label(k) {
      if (!k) return '';
      const p = this.get(k);
      if (p && p.name) return p.name;
      const local = String(k).split('@')[0].replace(/[._-]+/g, ' ');
      return local.replace(/\b\w/g, (c) => c.toUpperCase());
    },
    first(k) { return this.label(k).split(/\s+/)[0]; },
    isOwner(k) { const p = S.people.get(k); return !!(p && p.is_owner); },
    remember(email, name) { if (email && !S.people.has(email)) this.extra.set(email, { email, name: name || '' }); },
    roster() {
      const all = [...S.people.values()].filter((p) => p.core || p.is_owner);
      return all.sort((a, b) => (b.is_owner - a.is_owner) || String(a.name || a.email).localeCompare(String(b.name || b.email))).map((p) => p.email);
    },
    async search(q) {
      const ql = lc(q).trim();
      const local = [...S.people.values()].filter((p) => !ql || lc(p.name).includes(ql) || p.email.includes(ql))
        .sort((a, b) => (b.core - a.core) || (b.is_owner - a.is_owner) || String(a.name).localeCompare(String(b.name))).map((p) => p.email);
      if (ql.length < 2 || Auth.dev) return local.slice(0, ql ? 30 : 60);
      const remote = await this.directory(ql);
      return uniq(local.concat(remote)).slice(0, 40);
    },
    // Microsoft directory: people you work with first, then the whole Lyzr directory.
    async directory(q) {
      if (this.cache.has(q)) return this.cache.get(q);
      let token;
      try { token = await Auth.token(DIR_SCOPES, false); this.needConsent = false; }
      catch (e) { this.needConsent = true; return []; }
      const g = (path, hdr) => fetch('https://graph.microsoft.com/v1.0/' + path, { headers: Object.assign({ Authorization: 'Bearer ' + token }, hdr) }).then((r) => (r.ok ? r.json() : { value: [] })).catch(() => ({ value: [] }));
      const qq = q.replace(/"/g, '');
      const [pp, uu] = await Promise.all([
        g('me/people?$search="' + encodeURIComponent(qq) + '"&$top=10&$select=displayName,userPrincipalName,scoredEmailAddresses', { 'X-PeopleQuery-QuerySources': 'Mailbox,Directory' }),
        g('users?$search=' + encodeURIComponent('"displayName:' + qq + '" OR "mail:' + qq + '"') + '&$select=displayName,mail,userPrincipalName&$top=12&$count=true', { ConsistencyLevel: 'eventual' })
      ]);
      const out = [];
      for (const p of pp.value || []) { const e = canonEmailC(((p.scoredEmailAddresses || [])[0] || {}).address || p.userPrincipalName); if (e && isLyzrC(e)) { this.remember(e, p.displayName); out.push(e); } }
      for (const u of uu.value || []) { const e = canonEmailC(u.mail || u.userPrincipalName); if (e && isLyzrC(e)) { this.remember(e, u.displayName); out.push(e); } }
      const res = uniq(out);
      this.cache.set(q, res);
      return res;
    },
    av(k, size) {
      const el = h('span', { class: 'av' + (this.isOwner(k) ? ' own' : ''), title: this.label(k) + (this.isOwner(k) ? ' · main owner' : '') });
      if (size) { el.style.width = el.style.height = size + 'px'; el.style.fontSize = Math.max(9, Math.round(size * 0.4)) + 'px'; }
      el.textContent = initials(this.label(k)); el.style.background = `hsl(${hue(k)} 42% 36%)`;
      return el;
    }
  };
  const canonEmailC = (e) => { const s = String(e || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return ''; return s.endsWith('@lyzr.ai') ? s.slice(0, -8) + '@lyzr.com' : s; };
  const isLyzrC = (e) => /@lyzr\.(com|ai)$/.test(e);

  // ---------- reading the plan ----------
  const takesOf = (id) => Object.values(S.takes[id] || {});
  const goingOf = (id) => takesOf(id).filter((t) => t.status === 'assigned').map((t) => t.email);
  const myTake = (id) => (S.takes[id] || {})[Store.me] || null;
  function plan(id) {
    const r = S.plans[id], d = r ? r.data || {} : {};
    return Object.assign({}, d, { going: goingOf(id), updatedBy: r && r.updated_by, updatedAt: r && r.updated_at, version: r ? r.version : 0 });
  }
  // A person's interest on an event, in the old "votes" shape: { email: { v, note, at } }
  function votes(id) {
    const o = {};
    for (const t of takesOf(id)) if (t.interest) o[t.email] = { v: t.interest, note: t.thought || '', at: t.updated_at };
    return o;
  }
  const canWrite = () => !!Store.me;
  function planActs(p) { const a = (p.activities || []).slice(); if (p.campaign && p.campaign.on && !a.includes('campaign')) a.push('campaign'); return a; }
  function interestOf(id) {
    const vs = Object.values(votes(id));
    return { yes: vs.filter((v) => v.v === 'yes').length, maybe: vs.filter((v) => v.v === 'maybe').length, no: vs.filter((v) => v.v === 'no').length, n: vs.length };
  }
  // What the team thinks we should do: { attend: [emails], booth: [emails], … }, most-backed first.
  function teamSuggest(id) {
    const m = {};
    for (const t of takesOf(id)) for (const k of t.suggest || []) (m[k] = m[k] || []).push(t.email);
    return Object.entries(m).sort((a, b) => b[1].length - a[1].length);
  }
  const involved = (id, k = Store.me) => { const p = plan(id), t = (S.takes[id] || {})[k]; return p.owner === k || !!(t && (t.status === 'assigned' || t.status === 'requested' || t.interest === 'yes')); };
  const unreadFor = (id) => [...S.notifs.values()].filter((n) => !n.read_at && n.event_id === id).length;
  function eventName(id) { const e = EV.get(id); if (e) return e.name; const x = S.items.hosted[id]; return x ? x.title : id; }
  function allPeopleKeys() {
    const ks = [];
    for (const id of Object.keys(S.plans)) {
      const p = plan(id), sw = p.speaker && p.speaker.who;
      ks.push(p.owner, ...(Array.isArray(sw) ? sw : []), ...((p.booth && p.booth.staff) || []), ...((p.panel && p.panel.who) || []), p.campaign && p.campaign.owner);
    }
    for (const id of Object.keys(S.takes)) ks.push(...takesOf(id).filter((t) => t.status || t.interest).map((t) => t.email));
    for (const x of Object.values(S.items.hosted)) ks.push(x.owner, ...(x.going || []));
    ks.push(...People.roster(), Store.me);
    return uniq(ks);
  }

  // Team-added events join the research list, so every tab, filter and export treats them the same.
  function syncCustomEvents() {
    const want = new Map(Object.values(S.items.event).filter((x) => x.start && /^2027-/.test(x.start)).map((x) => [x.id, x]));
    for (let i = D.events.length - 1; i >= 0; i--) { const e = D.events[i]; if (e.custom && !want.has(e.id)) { D.events.splice(i, 1); EV.delete(e.id); } }
    for (const x of want.values()) {
      const e = EV.get(x.id) || { id: x.id, custom: true };
      Object.assign(e, { name: x.name, org: x.org || '', host: x.org || '', hostList: '', type: x.type || 'Team-added', industry: x.industry || 'Cross-industry', region: x.region || 'Global',
        country: x.country || '', city: x.city || '', start: x.start, end: x.end || x.start, month: x.start.slice(0, 7), dateStatus: 'Confirmed', access: x.access || 'Open / paid ticket',
        url: x.url || '', play: x.note || 'Added by the team.', note: '', possible: ACTS.filter((a) => a.key !== 'campaign').map((a) => a.key), best: 0, addedBy: x.createdBy, version: x.version });
      e.q = lc([e.name, e.org, e.city, e.country, e.region, e.type, e.industry].join(' '));
      e.hr = hrOf(e);
      if (!EV.has(e.id)) { EV.set(e.id, e); D.events.push(e); }
    }
  }

  // ---------- filters ----------
  const ACCESS_GROUP = { 'Open / paid ticket': 'open', 'Free registration': 'open', 'Apply / selection': 'apply', 'Sponsor or partner only': 'apply', 'Invite-only': 'invite', 'Hospitality guest': 'invite' };
  const ACCESS_LABEL = { open: 'Open to everyone', apply: 'Apply or partner only', invite: 'Invite-only' };
  const accessOf = (e) => ACCESS_GROUP[e.access] || 'invite';
  const BLANK = () => ({ q: '', acc: '', quarters: [], from: '', to: '', region: [], type: [], industry: [], access: [], partner: '', tier: [], acctOwner: [], band: [],
    possible: [], doing: [], stage: [], owner: [], going: [], interest: '', hideNo: false, dstatus: [], basis: '', mine: '', preset: 'all' });
  let F = BLANK();
  try { F = Object.assign(BLANK(), JSON.parse(lsGet(LS_F) || '{}')); } catch (e) { F = BLANK(); }
  let tab = 'me', acSort = 'tier';

  const PRESETS = [
    { key: 'all', label: 'All events', f: {} },
    { key: 'myev', label: 'My events', f: { mine: 'any' } },
    { key: 'assigned', label: 'Assigned to me', f: { mine: 'assigned' } },
    { key: 'high', label: 'High possibility', f: { band: ['High'] } },
    { key: 'new', label: 'Not reviewed yet', f: { interest: 'none' } },
    { key: 'interested', label: 'Team interested', f: { interest: 'any' } },
    { key: 'mine', label: 'I\'m interested', f: { interest: 'me' } },
    { key: 'attend', label: 'Just attend', f: { doing: ['attend'] } },
    { key: 'sponsor', label: 'Sponsor / booth', f: { doing: ['sponsor', 'booth'] } },
    { key: 'speaker', label: 'Speaker / panel', f: { doing: ['speaker', 'panel'] } },
    { key: 'side', label: 'Side events', f: { doing: ['side'] } },
    { key: 'campaign', label: 'Campaign asks', f: { doing: ['campaign'] } },
    { key: 'gulf', label: 'Gulf', f: { region: ['Middle East'] } },
    { key: 'india', label: 'India', f: { region: ['India'] } },
    { key: 'client', label: 'Client-hosted', f: { type: ['Client-hosted (enterprise)'] } },
    { key: 'pubs', label: 'Publications', f: { type: ['Publication summit', 'Publication closed room'] } },
    { key: 'hosted', label: 'Lyzr-hosted', f: { type: ['Lyzr-hosted'] } }
  ];

  function partnerIds() {
    if (!F.partner) return null;
    const exact = D.accounts.find((a) => lc(a.name) === lc(F.partner));
    if (exact) return new Set([exact.id]);
    return new Set(D.accounts.filter((a) => lc(a.name).includes(lc(F.partner))).map((a) => a.id));
  }
  const linkFilterOn = () => !!(F.partner || F.tier.length || F.acctOwner.length || F.band.length || F.basis);
  function linkPass(l, pids) {
    const a = AC.get(l.a);
    if (pids && !pids.has(l.a)) return false;
    if (F.tier.length && !F.tier.includes(a.tier)) return false;
    if (F.acctOwner.length && !F.acctOwner.some((o) => lc(a.owner).includes(lc(o)))) return false;
    if (F.band.length && !F.band.includes(l.band)) return false;
    if (F.basis === 'sourced' && l.basis.startsWith('Inferred')) return false;
    if (F.basis === 'inferred' && !l.basis.startsWith('Inferred')) return false;
    return true;
  }
  const quarterOf = (m) => 'Q' + (Math.floor((+m.slice(5) - 1) / 3) + 1);
  function eventPass(e, pids) {
    if (F.q && !F.q.split(/\s+/).every((w) => e.q.includes(lc(w)))) return false;
    if (F.acc && accessOf(e) !== F.acc) return false;
    if (F.quarters.length && !F.quarters.includes(quarterOf(e.month))) return false;
    if (F.from && e.month < F.from) return false;
    if (F.to && e.month > F.to) return false;
    if (F.region.length && !F.region.includes(e.region)) return false;
    if (F.type.length && !F.type.includes(e.type)) return false;
    if (F.industry.length && !F.industry.includes(e.industry)) return false;
    if (F.access.length && !F.access.includes(e.access)) return false;
    if (F.dstatus.length && !F.dstatus.includes(e.dateStatus)) return false;
    if (F.possible.length && !F.possible.some((k) => e.possible.includes(k))) return false;
    const p = plan(e.id), acts = planActs(p);
    if (F.doing.length && !F.doing.some((k) => (k === '_none' ? !acts.length : acts.includes(k)))) return false;
    if (F.stage.length && !F.stage.includes(p.status || '')) return false;
    if (F.owner.length && !F.owner.includes(p.owner)) return false;
    if (F.going.length && !F.going.some((k) => (p.going || []).includes(k))) return false;
    const vs = votes(e.id), arr = Object.values(vs);
    if (F.hideNo && arr.length && arr.every((v) => v.v === 'no')) return false;
    if (F.interest) {
      if (F.interest === 'me' && !(vs[Store.me] && vs[Store.me].v === 'yes')) return false;
      if (F.interest === 'any' && !arr.some((v) => v.v === 'yes')) return false;
      if (F.interest === 'none' && arr.length) return false;
      if (F.interest === 'no' && !arr.some((v) => v.v === 'no')) return false;
    }
    if (F.mine) {
      const me = Store.me, t = (S.takes[e.id] || {})[me];
      const assigned = (t && t.status === 'assigned') || p.owner === me;
      if (F.mine === 'assigned' && !assigned) return false;
      if (F.mine === 'any' && !involved(e.id)) return false;
    }
    if (linkFilterOn() && !(LBE.get(e.id) || []).some((l) => linkPass(l, pids))) return false;
    return true;
  }
  function view() { const pids = partnerIds(); return { pids, evs: D.events.filter((e) => eventPass(e, pids)) }; }
  const shownLinks = (e, pids) => { const ls = LBE.get(e.id) || []; return linkFilterOn() ? ls.filter((l) => linkPass(l, pids)) : ls; };
  const isBlank = () => { const b = BLANK(); return Object.keys(b).every((k) => k === 'preset' || JSON.stringify(F[k]) === JSON.stringify(b[k])); };

  // ---------- Lyzr-hosted: data helpers ----------
  const HR = CFG.hostRegions || [];
  const HRK = Object.fromEntries(HR.map((r) => [r.key, r]));
  const FMTS = CFG.hostFormats || [];
  const FMT = Object.fromEntries(FMTS.map((f) => [f.key, f.label]));
  const FMT_SHORT = { sail: 'Sail', roundtable: 'Roundtable', dinner: 'Dinner', majlis: 'Majlis', side: 'Side event', breakfast: 'Breakfast', workshop: 'Workshop' };
  const H_STATUSES = CFG.hostedStatuses || ['Idea', 'Planning', 'Venue booked', 'Invites out', 'Done', 'Dropped'];
  const hrRegions = (r) => [].concat((r && r.eventRegion) || []);
  function hrOf(e) {
    const cands = HR.filter((r) => hrRegions(r).includes(e.region));
    if (!cands.length) return null;
    const byCity = cands.find((r) => (r.cities || []).some((c) => lc(e.city).startsWith(lc(c)) || lc(c).startsWith(lc(e.city))));
    return (byCity || cands.find((r) => r.default) || cands[0]).key;
  }
  for (const e of D.events) e.hr = hrOf(e);
  const SIDE_TYPES = new Set(['Hyperscaler & platform flagship', 'Industry conference', 'Regional / government mega-summit', 'Analyst & advisor',
    'Publication summit', 'AI & tech community', 'Partner ecosystem & channel', 'Hyperscaler roadshow / summit', 'Startup / innovation door', 'Account-hosted (open)']);
  const newHostedId = () => 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const hostedAll = () => Object.values(S.items.hosted).filter((x) => x.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const liveH = (x) => x.status !== 'Dropped' && x.stage !== 'skipped';
  function thirdThu(m) {
    const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1, 1));
    return m + '-' + String(1 + ((4 - d.getUTCDay() + 7) % 7) + 14).padStart(2, '0');
  }
  function hostedTitle(fmt, city, m) {
    const T = { sail: 'Lyzr sunset sail', roundtable: 'Lyzr closed-door roundtable', dinner: 'Lyzr CXO dinner', majlis: +m.slice(5) <= 3 ? 'Lyzr iftar majlis' : 'Lyzr majlis evening',
      side: 'Lyzr side event', breakfast: 'Lyzr breakfast briefing', workshop: 'Lyzr agent-building workshop' };
    return (T[fmt] || 'Lyzr evening') + ' · ' + city;
  }
  const hostNote = (hr, m) => { const n = CFG.hostNotes || {}; return n[hr + '-' + (+m.slice(5))] || n[hr + '-*'] || ''; };
  // Suggestions for one region and month: the playbook format, then side events at the biggest conferences there.
  function suggestionsFor(m, r) {
    const mi = +m.slice(5) - 1, [fmt, city] = (r.months && r.months[mi]) || ['dinner', (r.cities || [''])[0]];
    const out = [{ kind: 'playbook', hr: r.key, month: m, format: fmt, city, title: hostedTitle(fmt, city, m), date: thirdThu(m), note: hostNote(r.key, m) }];
    const taken = new Set(hostedAll().map((x) => x.anchor).filter(Boolean));
    const confs = D.events.filter((e) => e.month === m && e.hr === r.key && SIDE_TYPES.has(e.type) && !taken.has(e.id))
      .sort((a, b) => (LBE.get(b.id) || []).length - (LBE.get(a.id) || []).length || b.best - a.best).slice(0, 2);
    for (const e of confs) {
      const n = (LBE.get(e.id) || []).length;
      out.push({ kind: 'side', hr: r.key, month: m, format: 'side', city: e.city, anchor: e.id, title: 'Lyzr side event at ' + e.name.replace(/ 20\d\d\b/, ''),
        date: e.start, note: (n ? n + ' of our target partners expected there. ' : '') + 'Evening of day 1, or a breakfast before it opens.' });
    }
    return out;
  }
  function hostedPass(x) {
    const m = x.date.slice(0, 7), r = HRK[x.hr];
    if (F.q && !F.q.split(/\s+/).every((w) => lc([x.title, x.city, FMT[x.format], x.cohost, x.audience, r && r.label].join(' ')).includes(lc(w)))) return false;
    if (F.acc === 'open') return false; // our own events are by invitation
    if (F.quarters.length && !F.quarters.includes(quarterOf(m))) return false;
    if (F.from && m < F.from) return false;
    if (F.to && m > F.to) return false;
    if (F.region.length && !(r && hrRegions(r).some((g) => F.region.includes(g)))) return false;
    if (F.type.length && !F.type.includes('Lyzr-hosted')) return false;
    if (F.industry.length || F.access.length || F.dstatus.length || F.possible.length || F.interest || linkFilterOn()) return false;
    if (F.doing.length && !F.doing.includes('side')) return false;
    if (F.stage.length && !F.stage.includes(x.stage || 'considering')) return false;
    if (F.owner.length && !F.owner.includes(x.owner)) return false;
    if (F.going.length && !F.going.some((k) => (x.going || []).includes(k))) return false;
    return true;
  }
  const hostedView = () => hostedAll().filter(hostedPass);
  function statusTag(s) { return s ? h('span', { class: 'tag' + (/Live|Done|Confirmed|Signed|Paid|Approved|Venue|Invites/.test(s) ? ' g' : /Requested|Applied|Planning|Negotiating|Quote|Invited|Idea/.test(s) ? ' a' : '') }, s) : null; }
  async function addSuggestion(sg, edit) {
    const item = { title: sg.title, format: sg.format, hr: sg.hr, city: sg.city, date: sg.date, anchor: sg.anchor || '', stage: 'considering', status: 'Idea',
      source: sg.kind === 'side' ? 'side-event suggestion' : 'playbook', notes: sg.note || '', going: [], owner: '' };
    if (edit) { openHosted(null, item); return; }
    if (!canWrite()) return needWrite();
    try { await Store.saveItem('hosted', newHostedId(), item); toast('Added to the event plan: ' + item.title); render(); } catch (e) { toast(e.message || 'Could not save. Try again.'); }
  }

  // ---------- filter buttons + popovers ----------
  const opts = (vals) => vals.map((v) => (typeof v === 'object' ? v : { v, l: v }));
  const evCount = (key, val) => D.events.filter((e) => e[key] === val).length;
  const FILTERS = [
    { id: 'when', label: 'When', count: () => F.quarters.length + (F.from ? 1 : 0) + (F.to ? 1 : 0), body: whenBody },
    { id: 'region', label: 'Region', count: () => F.region.length, body: () => multi('region', opts(uniq(D.events.map((e) => e.region)).sort()), (v) => evCount('region', v)) },
    { id: 'type', label: 'Event type', count: () => F.type.length, body: () => multi('type', [{ v: 'Lyzr-hosted', l: 'Lyzr-hosted (ours)' }].concat(opts(uniq(D.events.map((e) => e.type)).sort())), (v) => (v === 'Lyzr-hosted' ? hostedAll().length : evCount('type', v))) },
    { id: 'industry', label: 'Industry', count: () => F.industry.length, body: () => multi('industry', opts(uniq(D.events.map((e) => e.industry)).sort()), (v) => evCount('industry', v)) },
    { id: 'partner', label: 'Partner', count: () => (F.partner ? 1 : 0) + F.tier.length + F.band.length + F.acctOwner.length, body: partnerBody },
    { id: 'plan', label: 'Our plan', count: () => F.doing.length + F.stage.length + F.owner.length + F.going.length + (F.interest ? 1 : 0) + (F.hideNo ? 1 : 0), body: planBody },
    { id: 'more', label: 'More', count: () => F.possible.length + F.access.length + F.dstatus.length + (F.basis ? 1 : 0), body: moreBody }
  ];
  function multi(key, options, countFn) {
    return h('div', null, options.map((o) => {
      const inp = h('input', { type: 'checkbox' }); inp.checked = F[key].includes(o.v);
      inp.addEventListener('change', () => { const i = F[key].indexOf(o.v); if (i >= 0) F[key].splice(i, 1); else F[key].push(o.v); changed(); });
      return h('label', { class: 'opt' }, inp, o.l, countFn ? h('span', { class: 'c' }, countFn(o.v)) : null);
    }));
  }
  function radio(key, options) {
    return h('div', null, options.map((o) => {
      const inp = h('input', { type: 'radio', name: 'r-' + key }); inp.checked = F[key] === o.v;
      inp.addEventListener('change', () => { F[key] = o.v; changed(); });
      return h('label', { class: 'opt' }, inp, o.l);
    }));
  }
  function whenBody() {
    const qs = h('div', { class: 'chips' }, ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => h('button', { class: 'chip' + (F.quarters.includes(q) ? ' on' : ''), type: 'button', onclick: () => { const i = F.quarters.indexOf(q); if (i >= 0) F.quarters.splice(i, 1); else F.quarters.push(q); changed(); } }, q)));
    const sel = (key, first) => { const s = h('select', { class: 'sel' }, h('option', { value: '' }, first), MONTHS.map((m, i) => h('option', { value: m }, MON[i] + ' 2027'))); s.value = F[key]; s.addEventListener('change', () => { F[key] = s.value; changed(); }); return s; };
    return [h('h4', null, 'Quarter'), qs, h('h4', null, 'Month range'), h('div', { class: 'row' }, sel('from', 'From Jan'), sel('to', 'To Dec'))];
  }
  function partnerBody() {
    const inp = h('input', { class: 'inp', placeholder: 'Type a partner, e.g. Infosys', list: 'plist', value: F.partner });
    let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { F.partner = inp.value.trim(); changed(true); }, 250); });
    const dl = h('datalist', { id: 'plist' }, D.accounts.map((a) => h('option', { value: a.name })));
    const owners = uniq(D.accounts.flatMap((a) => String(a.owner).split('/').map((s) => s.replace(/\(.*\)/, '').trim()))).filter(Boolean).sort();
    return [h('h4', null, 'Partner name'), inp, dl,
      h('h4', null, 'Partner tier'), multi('tier', uniq(D.accounts.map((a) => a.tier)).sort((a, b) => tierN(a) - tierN(b)).map((t2) => ({ v: t2, l: tierLabel(t2) }))),
      h('h4', null, 'Possibility the partner is there'), multi('band', [{ v: 'High', l: 'High (75+)' }, { v: 'Medium', l: 'Medium (58–74)' }, { v: 'Low', l: 'Low (under 58)' }]),
      h('h4', null, 'Lyzr account owner'), multi('acctOwner', opts(owners))];
  }
  function planBody() {
    const ppl = allPeopleKeys().filter((k) => D.events.some((e) => { const p = plan(e.id); return p.owner === k || p.going.includes(k); }));
    const hide = h('input', { type: 'checkbox' }); hide.checked = F.hideNo; hide.addEventListener('change', () => { F.hideNo = hide.checked; changed(); });
    return [h('h4', null, 'Interest'), radio('interest', [{ v: '', l: 'Any' }, { v: 'me', l: "I'm interested" }, { v: 'any', l: 'Anyone interested' }, { v: 'none', l: 'Nobody has voted yet' }, { v: 'no', l: 'Someone said not for us' }]),
      h('label', { class: 'opt' }, hide, 'Hide events everyone marked not for us'),
      h('h4', null, 'What we are doing'), multi('doing', ACTS.map((a) => ({ v: a.key, l: a.label })).concat([{ v: '_none', l: 'Nothing chosen yet' }])),
      h('h4', null, 'Stage'), multi('stage', STAGES.map((s) => ({ v: s.key, l: s.label }))),
      h('h4', null, 'Who is going'), ppl.length ? multi('going', ppl.map((k) => ({ v: k, l: People.label(k) }))) : h('p', { class: 'muted' }, 'Nobody assigned yet.'),
      h('h4', null, 'Event owner'), ppl.length ? multi('owner', ppl.map((k) => ({ v: k, l: People.label(k) }))) : h('p', { class: 'muted' }, 'No owners yet.')];
  }
  function moreBody() {
    return [h('h4', null, 'What the event allows (our estimate)'), multi('possible', ACTS.filter((a) => a.key !== 'campaign').map((a) => ({ v: a.key, l: a.label }))),
      h('h4', null, 'How you get in, in detail'), multi('access', opts(uniq(D.events.map((e) => e.access)).sort()), (v) => evCount('access', v)),
      h('h4', null, 'Date status'), multi('dstatus', [{ v: 'Confirmed', l: 'Confirmed for 2027' }, { v: 'Announced (month)', l: 'Month announced' }, { v: 'Projected', l: 'Estimated from 2026' }]),
      h('h4', null, 'Partner evidence'), radio('basis', [{ v: '', l: 'Any' }, { v: 'sourced', l: 'Sourced links only' }, { v: 'inferred', l: 'Inferred only' }])];
  }
  let curPop = null;
  function openPop(id) {
    const f = FILTERS.find((x) => x.id === id), btn = $('#fb-' + id), pop = $('#pop');
    if (!f || !btn) return;
    closeQuick(); curPop = id;
    put(pop, f.body());
    pop.hidden = false;
    const r = btn.getBoundingClientRect();
    pop.style.top = (r.bottom + 6) + 'px';
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  }
  function closePop() { $('#pop').hidden = true; curPop = null; }
  function renderFilterBar() {
    const accCount = (g) => D.events.filter((e) => accessOf(e) === g).length;
    put($('#accessSeg'), [['', 'All'], ['open', 'Open to everyone'], ['invite', 'Invite-only']].map(([v, l]) =>
      h('button', { type: 'button', class: F.acc === v ? 'on' : '', 'aria-pressed': F.acc === v ? 'true' : 'false', title: v ? accCount(v) + ' events' : '', onclick: () => { F.acc = v; changed(); } }, l)));
    put($('#fbtns'), FILTERS.map((f) => {
      const n = f.count();
      return h('button', { class: 'fb' + (n ? ' on' : ''), id: 'fb-' + f.id, type: 'button', 'aria-haspopup': 'true', 'aria-expanded': curPop === f.id ? 'true' : 'false',
        onclick: (ev) => { ev.stopPropagation(); if (curPop === f.id) closePop(); else openPop(f.id); } }, f.label, n ? h('span', { class: 'n' }, n) : null);
    }));
    put($('#presets'), PRESETS.map((p) => h('button', { class: 'pill' + (F.preset === p.key ? ' on' : ''), type: 'button', onclick: () => { F = Object.assign(BLANK(), clone(p.f), { acc: F.acc }); closePop(); changed(); } }, p.label)));
    $('#clearAll').hidden = isBlank();
    if ($('#q').value !== F.q && document.activeElement !== $('#q')) $('#q').value = F.q;
  }
  // keepPop: leave an open filter menu as it is (used while typing in it)
  function changed(keepPop) {
    F.preset = matchPreset();
    lsSet(LS_F, JSON.stringify(F));
    renderFilterBar();
    if (curPop && curPop !== 'people' && !keepPop) openPop(curPop);
    render();
  }
  function matchPreset() {
    for (const p of PRESETS) { const t = Object.assign(BLANK(), clone(p.f), { acc: F.acc }); if (Object.keys(t).every((k) => k === 'preset' || JSON.stringify(t[k]) === JSON.stringify(F[k]))) return p.key; }
    return '';
  }

  // ---------- small widgets ----------
  async function quickSave(id, patch, msg) {
    const base = {}; const cur = plan(id); for (const k of Object.keys(patch)) base[k] = cur[k];
    try { await Store.savePlan(id, patch, base); if (msg) toast(msg); render(); if (drawer.id === id && !drawer.dirty) reDrawer(); return true; }
    catch (e) { toast(e.status === 409 ? 'Someone changed this a moment ago. Open the event to see the latest.' : e.message); return false; }
  }
  function needWrite() { showSignIn('Sign in to make changes.'); }
  function avStack(keys, max = 4) {
    return h('span', { class: 'avs' }, keys.slice(0, max).map((k) => People.av(k)), keys.length > max ? h('span', { class: 'av', style: 'background:#8A857C' }, '+' + (keys.length - max)) : null);
  }
  const accPill = (e) => h('span', { class: 'acc ' + accessOf(e), title: e.access }, ACCESS_LABEL[accessOf(e)]);
  const ROLES = [['attendee', 'Attendee'], ['lead', 'Lead'], ['speaker', 'Speaker'], ['panel', 'Panellist'], ['booth', 'Booth staff'], ['meetings', '1:1 meetings'], ['contributor', 'Contributor (not travelling)']];
  const ROLE = Object.fromEntries(ROLES);
  const INTEREST_LABEL = { yes: 'Interested', maybe: 'Maybe', no: 'Not for us' };

  // My own take on an event: interest (toggle), what I think we should do, my note.
  async function setInterest(e, v) {
    if (!canWrite()) return needWrite();
    const mine = myTake(e.id);
    const next = mine && mine.interest === v ? '' : v;
    try {
      await Store.setTake(e.id, Store.me, { interest: next });
      toast(next === 'yes' ? 'Marked interested. The owners can see it.' : next === 'no' ? 'Marked not for us' : next === 'maybe' ? 'Marked maybe' : 'Interest cleared');
      render(); if (drawer.id === e.id) reDrawerKeep();
    } catch (x) { toast(x.message); render(); }
  }
  async function toggleSuggest(id, k) {
    const mine = myTake(id), cur = (mine && mine.suggest) || [];
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : cur.concat(k);
    const set = { suggest: next };
    if (next.length && !(mine && mine.interest)) set.interest = 'yes';
    try { await Store.setTake(id, Store.me, set); render(); if (drawer.id === id) reDrawerKeep(); } catch (x) { toast(x.message); }
  }
  async function setStatus(id, email, status, extra) {
    try {
      await Store.setTake(id, email, Object.assign({ status }, extra || {}), { name: People.label(email) });
      const who = email === Store.me ? 'You' : People.first(email);
      toast(status === 'assigned' ? who + (email === Store.me ? ' are' : ' is') + ' going' : status === 'requested' ? 'Request sent to the owners' : status === 'declined' ? 'Request declined' : who + (email === Store.me ? ' are' : ' is') + ' off this event');
      render(); if (drawer.id === id) reDrawerKeep();
    } catch (x) { toast(x.message); }
  }

  // ---------- render ----------
  function render() {
    renderSync(); renderBell();
    const v = view();
    if (tab === 'me') renderMe();
    if (tab === 'timeline') renderTimeline(v);
    if (tab === 'team') renderTeam();
    if (tab === 'requests') renderRequests();
    if (tab === 'plan') renderPlan(v);
    if (tab === 'partners') renderPartners(v);
    if (tab === 'hosted') renderHosted(v);
    if (tab === 'media') renderMedia(v);
    if (tab === 'guide') renderGuide();
  }
  function stat(n, label, onclick) { return h('button', { class: 'stat', type: 'button', onclick }, h('b', null, n), label); }

  // ---------- timeline ----------
  function renderTimeline(v) {
    const evs = v.evs.slice().sort((a, b) => a.start.localeCompare(b.start) || b.best - a.best);
    const hs = hostedView();
    const P = evs.map((e) => plan(e.id));
    const has = (k) => P.filter((p) => planActs(p).includes(k)).length;
    const yes = evs.filter((e) => interestOf(e.id).yes).length;
    put($('#summary'),
      stat(evs.length, evs.length === 1 ? 'event' : 'events', () => { F = BLANK(); changed(); }),
      stat(evs.filter((e) => involved(e.id)).length, 'mine', () => { F = Object.assign(BLANK(), { mine: 'any' }); changed(); }),
      stat(evs.filter((e) => !interestOf(e.id).n && !planActs(plan(e.id)).length).length, 'not reviewed', () => { F.interest = 'none'; changed(); }),
      stat(yes, 'with interest', () => { F.interest = 'any'; changed(); }),
      stat(evs.filter((e) => goingOf(e.id).length).length, 'someone going', () => { F.stage = []; F.doing = []; F.interest = ''; F.mine = ''; changed(); }),
      stat(has('sponsor') + has('booth'), 'sponsor / booth', () => { F.doing = ['sponsor', 'booth']; changed(); }),
      stat(has('speaker') + has('panel'), 'speaker / panel', () => { F.doing = ['speaker', 'panel']; changed(); }),
      stat(has('campaign'), 'campaign asks', () => { F.doing = ['campaign']; changed(); }),
      h('button', { class: 'stat or', type: 'button', onclick: () => setTab('hosted') }, h('b', null, String(hs.filter(liveH).length)), 'Lyzr-hosted'));

    // overview strip: one column per month, bar = events in view, dark part = events with interest or a plan
    const per = MONTHS.map((m) => { const xs = evs.filter((e) => e.month === m); return { m, n: xs.length, p: xs.filter((e) => planActs(plan(e.id)).length || interestOf(e.id).yes).length }; });
    const max = Math.max(1, ...per.map((x) => x.n));
    put($('#overview'), per.map((x, i) => h('button', { class: 'ovm', type: 'button', title: MONTH_FULL[i] + ': ' + x.n + ' events, ' + x.p + ' with interest or a plan', onclick: () => { const el = document.getElementById('m-' + x.m); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('div', { class: 'bars' }, h('div', { class: 'bar', style: 'height:' + Math.max(3, Math.round(100 * x.n / max)) + '%' }, x.p ? h('i', { style: 'height:' + Math.round(100 * x.p / x.n) + '%' }) : null)),
      h('div', { class: 'n' }, String(x.n)), h('div', { class: 'l' }, MON[i]))),
      h('div', { class: 'ovkey' }, h('span', null, h('i', { style: 'background:#D8E1EB' }), 'Events in view'), h('span', null, h('i', { style: 'background:var(--navy)' }), 'Interest or a plan'), h('span', null, 'Click a month to jump to it')));

    const tl = $('#tl');
    if (!evs.length && !hs.length) { put(tl, h('div', { class: 'empty' }, 'No events match these filters. ', h('button', { class: 'link', type: 'button', onclick: () => { F = BLANK(); changed(); } }, 'Clear filters'))); return; }
    put(tl, MONTHS.map((m, i) => {
      const xs = evs.filter((e) => e.month === m), hx = hs.filter((x) => x.date.slice(0, 7) === m);
      if (!xs.length && !hx.length) return null;
      const iy = xs.filter((e) => interestOf(e.id).yes).length, pl = xs.filter((e) => goingOf(e.id).length).length;
      const items = xs.map((e) => ({ d: e.start, el: () => eventBlock(e, v.pids) })).concat(hx.map((x) => ({ d: x.date, el: () => hostedBlock(x) })))
        .sort((a, b) => a.d.localeCompare(b.d));
      return h('section', { class: 'tm', id: 'm-' + m },
        h('div', { class: 'tml' }, h('h2', null, MONTH_FULL[i]), h('div', { class: 'muted' }, xs.length + (xs.length === 1 ? ' event' : ' events'), h('br'), iy + ' with interest · ' + pl + ' with people going',
          hx.length ? [h('br'), h('span', { class: 'orx' }, hx.length + ' Lyzr-hosted')] : null)),
        h('div', { class: 'tmg' }, items.map((it) => it.el())));
    }));
  }
  function eventBlock(e, pids) {
    const p = plan(e.id), acts = planActs(p), ls = shownLinks(e, pids), iv = interestOf(e.id), mine = myTake(e.id);
    const going = p.going, iAmGoing = going.includes(Store.me), iOwn = p.owner === Store.me;
    const allNo = iv.n && iv.n === iv.no && !going.length;
    const unread = unreadFor(e.id);
    const cls = 'blk' + (iAmGoing || iOwn ? ' mine' : mine && mine.interest === 'yes' ? ' yes' : '') + (acts.length || going.length ? ' planned' : '') + (allNo ? ' no' : '');
    const sug = teamSuggest(e.id).slice(0, 2);
    const status = [
      iOwn ? h('span', { class: 'me-y' }, 'You own this') : iAmGoing ? h('span', { class: 'me-y' }, "You're going") : mine && mine.status === 'requested' ? h('span', { class: 'me-r' }, 'You asked to go') : mine && mine.interest === 'yes' ? h('span', { class: 'me-y' }, '★ You') : null,
      acts.length ? h('span', null, acts.slice(0, 3).map((k) => h('span', { class: 'tag on' }, ACT[k]))) : null,
      !acts.length && iv.yes ? h('span', null, iv.yes + ' interested' + (sug.length ? ' · ' + sug.map(([k, v]) => ACT[k] + ' ' + v.length).join(', ') : '')) : null,
      !acts.length && !iv.n && !going.length ? h('span', null, 'Not reviewed yet') : null,
      going.length ? avStack(going, 3) : null];
    const blk = h('div', { class: cls, tabindex: 0, role: 'button', 'aria-label': e.name + ', ' + fmtRange(e.start, e.end) + '. Press Enter to open.', dataset: { id: e.id } },
      unread ? h('span', { class: 'udot', title: unread + ' new for you' }) : null,
      h('div', { class: 'when' }, h('span', null, fmtRange(e.start, e.end)), e.custom ? h('span', { class: 'est', style: 'color:var(--navy)' }, 'team-added') : e.dateStatus !== 'Confirmed' ? h('span', { class: 'est' }, e.dateStatus === 'Projected' ? 'estimated' : 'month only') : null),
      h('div', { class: 'nm' }, e.name),
      h('div', { class: 'wh' }, [e.city, e.type].filter(Boolean).join(' · ')),
      h('div', { class: 'ins' }, accPill(e),
        ls.length ? h('span', { title: 'Best possibility score ' + ls[0].score }, h('span', { class: 'bd b-' + ls[0].band }), ls.length + (ls.length === 1 ? ' partner' : ' partners') + ' · best ' + ls[0].score) : h('span', null, e.custom ? 'Added by ' + People.first(e.addedBy) : 'Client / industry room'),
        p.status ? h('span', { class: 'tag' + (p.status === 'booked' || p.status === 'done' ? ' g' : p.status === 'considering' ? ' a' : '') }, STAGE[p.status]) : null,
        p.owner ? h('span', { class: 'own', title: 'Owner: ' + People.label(p.owner) }, People.av(p.owner, 18), People.first(p.owner)) : null),
      h('div', { class: 'st' }, status));
    blk.addEventListener('click', () => openEvent(e.id, 'overview'));
    blk.addEventListener('keydown', (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); openEvent(e.id, 'overview'); } });
    return blk;
  }

  function hostedBlock(x) {
    const anc = x.anchor && EV.get(x.anchor), r = HRK[x.hr];
    const mine = x.owner === Store.me || (x.going || []).includes(Store.me);
    const blk = h('div', { class: 'blk hosted' + (x.status === 'Dropped' ? ' no' : '') + (mine ? ' mine' : ''), tabindex: 0, role: 'button', 'aria-label': 'Lyzr-hosted: ' + x.title + ', ' + fmtD(x.date) + '. Press Enter to open.', dataset: { hid: x.id } },
      h('div', { class: 'when' }, h('span', null, fmtD(x.date)), h('span', { class: 'hl' }, 'Lyzr-hosted')),
      h('div', { class: 'nm' }, x.title || 'Untitled'),
      h('div', { class: 'wh' }, [x.city, FMT[x.format] || 'Our event', r && r.label].filter(Boolean).join(' · ')),
      h('div', { class: 'ins' }, anc ? h('span', null, 'Around ' + anc.name) : null, x.cohost ? h('span', null, 'With ' + x.cohost) : null, x.guests ? h('span', null, x.guests + ' guests') : null),
      h('div', { class: 'st' }, statusTag(x.status), h('span', null, x.owner ? 'Owner: ' + People.label(x.owner) : 'No owner yet'), (x.going || []).length ? avStack(x.going, 3) : null));
    blk.addEventListener('click', () => openHosted(x.id));
    blk.addEventListener('keydown', (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); openHosted(x.id); } });
    return blk;
  }
  function closeQuick() { /* the old single-click picker is gone; kept so older calls are harmless */ }

  // ---------- people picker ----------
  // Search the team list and the Microsoft directory. A typed @lyzr.com address works too.
  async function pickPeople(anchor, selected, multiple, onDone, title) {
    const pop = $('#pop'); curPop = 'people';
    let sel = selected.slice(), seq = 0;
    const inp = h('input', { class: 'inp', placeholder: 'Type a name or email', autocomplete: 'off', 'aria-label': 'Search people' });
    const list = h('div', { class: 'plist' });
    const note = h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' });
    const finish = () => { closePop(); for (const k of sel) if (!S.people.has(k)) Store.savePerson({ email: k, name: People.label(k) }).catch(() => {}); onDone(sel); };
    const doneBtn = h('button', { class: 'btn sm', type: 'button', onclick: finish }, 'Done');
    async function fill() {
      const my = ++seq, q = inp.value.trim();
      put(list, h('div', { class: 'muted', style: 'padding:6px;font-size:13px' }, q.length >= 2 && !Auth.dev ? 'Searching the Lyzr directory…' : ''));
      const found = await People.search(q);
      if (my !== seq) return;
      const keys = uniq((q ? [] : sel).concat(found));
      const typed = canonEmailC(q);
      put(list, keys.map((k) => {
        const c = h('input', { type: multiple ? 'checkbox' : 'radio', name: 'pp' }); c.checked = sel.includes(k);
        c.addEventListener('change', () => {
          if (multiple) { sel = c.checked ? uniq(sel.concat(k)) : sel.filter((x) => x !== k); }
          else { sel = c.checked ? [k] : []; finish(); }
        });
        const p = People.get(k);
        return h('label', { class: 'opt' }, c, People.av(k, 24), h('span', { class: 'pn' }, People.label(k), h('small', null, k + (p && p.is_owner ? ' · main owner' : ''))));
      }), typed && isLyzrC(typed) && !keys.includes(typed) ? h('button', { class: 'link', type: 'button', onclick: () => {
        People.remember(typed, '');
        if (multiple) { sel = uniq(sel.concat(typed)); inp.value = ''; fill(); } else { sel = [typed]; finish(); }
      } }, 'Add ' + typed) : null,
      !keys.length && q && !(typed && isLyzrC(typed)) ? h('div', { class: 'muted', style: 'padding:6px;font-size:13px' }, 'Nobody found. Type their full @lyzr.com email to add them.') : null);
      note.textContent = People.needConsent ? '' : '';
      if (People.needConsent && !Auth.dev) put(note, 'Directory search needs one-time permission. ', h('button', { class: 'link', type: 'button', onclick: async () => {
        try { await Auth.token(DIR_SCOPES, true); People.needConsent = false; People.cache.clear(); fill(); } catch (e) { toast('Microsoft did not allow directory search. Type the email instead, or ask IT to grant it.'); }
      } }, 'Allow'));
    }
    let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(fill, 220); });
    inp.addEventListener('keydown', (k) => { if (k.key === 'Enter') { const typed = canonEmailC(inp.value); if (typed && isLyzrC(typed)) { People.remember(typed, ''); sel = multiple ? uniq(sel.concat(typed)) : [typed]; if (multiple) { inp.value = ''; fill(); } else finish(); } } });
    put(pop, h('h4', null, title || (multiple ? 'Pick people' : 'Pick one person')), inp, list, note, multiple ? h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { class: 'muted', style: 'font-size:12px' }, 'Anyone at Lyzr'), doneBtn) : null);
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 380)) + 'px';
    pop.style.left = Math.max(8, Math.min(r.left - 200, window.innerWidth - 336)) + 'px';
    await fill(); inp.focus();
  }

  // ---------- drawer ----------
  const drawer = { kind: null, id: null, dirty: false, form: null, base: null, view: 'overview', conflict: null, noteFilter: 'all' };
  function openDrawer(kind, id, viewName) {
    if (drawer.dirty) saveForm(true);
    Object.assign(drawer, { kind, id, dirty: false, form: null, base: null, conflict: null, view: viewName || 'overview', noteFilter: 'all' });
    $('#drawer').hidden = false; $('#shade').hidden = false; closePop(); $('#delBtn').hidden = true;
    reDrawer(); $('#dBody').scrollTop = 0;
    if (kind === 'event') { history.replaceState(null, '', '#event/' + id); const ids = [...S.notifs.values()].filter((n) => !n.read_at && n.event_id === id).map((n) => n.id); if (ids.length) Store.readNotifs(ids); }
    if (kind === 'hosted') { const ids = [...S.notifs.values()].filter((n) => !n.read_at && n.event_id === id).map((n) => n.id); if (ids.length) Store.readNotifs(ids); }
  }
  function reDrawer() { if (drawer.kind === 'event') renderEventDrawer(); else if (drawer.kind === 'partner') renderPartnerDrawer(); else if (drawer.kind === 'hosted') renderHostedDrawer(); else if (drawer.kind === 'xevent') renderXEventDrawer(); }
  // Re-render after a background change, keeping the scroll position and any typing in progress.
  function reDrawerKeep() {
    if (!drawer.kind) return;
    const a = document.activeElement;
    if (a && $('#drawer').contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'radio'))) return;
    const sc = $('#dBody').scrollTop; reDrawer(); $('#dBody').scrollTop = sc;
  }
  async function closeDrawer() {
    if (drawer.dirty) { const ok = await saveForm(true); if (ok === false) return; }
    $('#drawer').hidden = true; $('#shade').hidden = true; Object.assign(drawer, { kind: null, id: null, dirty: false, form: null, base: null, conflict: null });
    if (/^#event\//.test(location.hash)) history.replaceState(null, '', '#' + tab);
  }
  const openEvent = (id, viewName) => { if (EV.has(id)) openDrawer('event', id, viewName); else if (S.items.hosted[id]) openHosted(id); else toast('That event is no longer in the list.'); };
  const openPartner = (id) => openDrawer('partner', id);
  function openHosted(id, seed) {
    openDrawer('hosted', id || newHostedId(), 'plan');
    if (seed) { renderHostedDrawer(seed); drawer.dirty = true; $('#saveState').textContent = 'Not saved yet'; }
  }
  const field = (label, input, cls) => h('label', { class: 'f' + (cls ? ' ' + cls : '') }, h('span', null, label), input);
  function selectOf(options, value, first) {
    const s = h('select', { class: 'inp' }, first != null ? h('option', { value: '' }, first) : null, options.map((o) => h('option', { value: o.v ?? o }, o.l ?? o)));
    s.value = value || ''; return s;
  }
  function peopleField(keys, multiple, onChange, title) {
    const box = h('div', { class: 'ppl' });
    const draw = () => put(box, keys.map((k) => h('span', { class: 'pp' }, People.av(k), People.label(k),
      canWrite() ? h('button', { type: 'button', 'aria-label': 'Remove ' + People.label(k), onclick: () => { keys = keys.filter((x) => x !== k); onChange(keys); draw(); } }, '✕') : null)),
      canWrite() ? h('button', { class: 'add', type: 'button', 'aria-label': 'Add person', onclick: (x) => pickPeople(x.currentTarget, keys, multiple, (sel) => { keys = sel; onChange(keys); draw(); }, title) }, '+') : null,
      !keys.length ? h('span', { class: 'muted', style: 'font-size:13px' }, multiple ? 'Nobody yet' : 'Not assigned') : null);
    draw(); return box;
  }
  function drawerTabs(items) {
    put($('#dTabs'), items.map(([k, l]) => h('button', { type: 'button', role: 'tab', class: drawer.view === k ? 'on' : '', 'aria-selected': drawer.view === k ? 'true' : 'false', onclick: () => { drawer.view = k; reDrawer(); $('#dBody').scrollTop = 0; } }, l)));
    $('#dTabs').hidden = !items.length;
  }
  // Values that only differ in emptiness are the same (matches the server's rule).
  function canon(v) {
    if (v == null || v === '' || v === false) return undefined;
    if (Array.isArray(v)) { const a = v.map(canon).filter((x) => x !== undefined); return a.length ? a : undefined; }
    if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) { const c = canon(v[k]); if (c !== undefined) o[k] = c; } return Object.keys(o).length ? o : undefined; }
    return v;
  }
  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  const FIELD_LABEL = { status: 'stage', owner: 'owner', activities: 'what we do', objective: 'objective', outcome: 'expected outcome', notes: 'description', sponsor: 'sponsor details', booth: 'booth details',
    speaker: 'speaker details', panel: 'panel details', side: 'side event details', campaign: 'campaign ask', partners: 'partners to work with', interest: 'interest', suggest: 'suggestions', thought: 'note', role: 'role', task: "what they'll do" };
  function short(k, v) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '(empty)';
    if (k === 'status') return STAGE[v] || v;
    if (k === 'owner' || (typeof v === 'string' && /@/.test(v) && !/\s/.test(v))) return People.label(v);
    if (k === 'activities' || k === 'suggest') return v.map((x) => ACT[x] || x).join(', ');
    if (k === 'interest') return INTEREST_LABEL[v] || v;
    if (k === 'role') return ROLE[v] || v;
    if (Array.isArray(v)) return v.map((x) => (/@/.test(x) ? People.label(x) : x)).join(', ');
    if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x !== '' && x != null && !(Array.isArray(x) && !x.length) && x !== false).map(([a, x]) => a + ': ' + (Array.isArray(x) ? x.map((y) => (/@/.test(y) ? People.label(y) : y)).join(', ') : x)).join(' · ') || '(empty)';
    const s = String(v); return s.length > 140 ? s.slice(0, 140) + '…' : s;
  }
  const commentsOf = (id) => [...S.comments.values()].filter((c) => c.event_id === id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  function formFrom(p) {
    const f = {
      status: p.status || '', owner: p.owner || '', activities: (p.activities || []).slice(), objective: p.objective || '', outcome: p.outcome || '', notes: p.notes || '',
      sponsor: Object.assign({ level: '', budget: '', status: '', contact: '' }, p.sponsor),
      booth: Object.assign({ size: '', staff: [], notes: '' }, p.booth),
      speaker: Object.assign({ format: '', who: [], topic: '', deadline: '', status: '' }, p.speaker),
      panel: Object.assign({ who: [], topic: '', moderator: '', status: '' }, p.panel),
      side: Object.assign({ format: '', what: '', date: '', venue: '', cohost: '', guests: '', status: '' }, p.side),
      campaign: Object.assign({ on: false, goal: '', channels: [], start: '', budget: '', assets: '', owner: '', status: '', requestedBy: '' }, p.campaign),
      partners: (p.partners || []).slice()
    };
    if (typeof f.speaker.who === 'string') f.speaker.who = f.speaker.who ? [f.speaker.who] : [];
    if (f.campaign.on && !f.activities.includes('campaign')) f.activities.push('campaign');
    return clone(f);
  }
  function markDirty() { drawer.dirty = true; $('#saveState').textContent = 'Unsaved changes'; $('#saveState').className = 'muted warn'; }

  function renderEventDrawer() {
    const e = EV.get(drawer.id); if (!e) return;
    const p = plan(e.id);
    if (!drawer.form || !drawer.dirty) { drawer.form = formFrom(p); drawer.base = clone(drawer.form); }
    const u = safeUrl(e.url), nNotes = commentsOf(e.id).length;
    put($('#dHead'), h('div', null,
      h('h2', { id: 'dTitle' }, e.name),
      h('div', { class: 'meta' }, fmtRange(e.start, e.end) + ' 2027', !e.custom && e.dateStatus !== 'Confirmed' ? ' (' + (e.dateStatus === 'Projected' ? 'estimated' : 'month only') + ')' : '', e.city ? [h('span', { class: 'dotsep' }), e.city + (e.country ? ', ' + e.country : '')] : null, h('span', { class: 'dotsep' }), e.type),
      h('div', { class: 'ins', style: 'margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px' }, accPill(e), h('span', { class: 'muted' }, e.access),
        u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, 'Official page ↗') : null,
        h('button', { class: 'link', type: 'button', onclick: () => downloadIcs([e.id], e.name) }, 'Add to calendar'),
        h('button', { class: 'link', type: 'button', onclick: () => copyText(location.origin + BASE + '#event/' + e.id, 'Link to this event copied') }, 'Copy link'),
        e.custom ? h('button', { class: 'link', type: 'button', onclick: () => openXEvent(e.id) }, 'Edit event details') : null)));
    drawerTabs([['overview', 'Overview'], ['plan', 'Plan'], ['notes', 'Notes & discussion' + (nNotes ? ' (' + nNotes + ')' : '')], ['insight', 'Insight'], ['history', 'History']]);
    const foot = drawer.view === 'overview' || drawer.view === 'plan';
    $('#dFoot').hidden = !foot;
    $('#saveBtn').textContent = 'Save';
    if (!drawer.dirty) { $('#saveState').textContent = p.updatedBy ? 'Saved · last change by ' + People.first(p.updatedBy) + ', ' + ago(p.updatedAt) : 'Nothing saved yet'; $('#saveState').className = 'muted'; }
    if (drawer.view === 'insight') return renderInsight(e);
    if (drawer.view === 'notes') return renderNotes(e);
    if (drawer.view === 'history') return renderHistory(e);
    if (drawer.view === 'plan') return renderPlanTab(e, p, drawer.form);
    return renderOverview(e, p, drawer.form);
  }

  function conflictBox(e) {
    const c = drawer.conflict; if (!c || !c.fields.length) return null;
    const theirs = (c.plan && c.plan.data) || {}, who = c.plan && c.plan.updated_by;
    const resolve = (k, useTheirs) => {
      if (useTheirs) drawer.form[k] = clone(theirs[k] === undefined ? '' : theirs[k]);
      drawer.base[k] = clone(theirs[k] === undefined ? '' : theirs[k]);
      c.fields = c.fields.filter((x) => x !== k);
      if (!c.fields.length) drawer.conflict = null;
      markDirty(); reDrawer();
    };
    return h('div', { class: 'box conflict' }, h('h3', null, (who ? People.first(who) : 'Someone') + ' changed this while you were editing'),
      h('p', { class: 'muted', style: 'margin:0 0 8px;font-size:13.5px' }, 'Nothing was overwritten. Choose what to keep for each field, then press Save.'),
      c.fields.map((k) => h('div', { class: 'cf' }, h('b', null, FIELD_LABEL[k] || k),
        h('div', { class: 'cfv' }, h('span', { class: 'muted' }, 'Theirs: '), short(k, theirs[k])),
        h('div', { class: 'cfv' }, h('span', { class: 'muted' }, 'Yours: '), short(k, drawer.form[k])),
        h('div', { class: 'row', style: 'justify-content:flex-start;gap:8px;margin-top:6px' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => resolve(k, true) }, 'Use theirs'), h('button', { class: 'btn sm', type: 'button', onclick: () => resolve(k, false) }, 'Keep mine')))));
  }

  function renderOverview(e, p, f) {
    const ta = (key, ph, rows) => { const t = h('textarea', { class: 'inp', placeholder: ph, rows: rows || 3 }); t.value = f[key] || ''; t.addEventListener('input', () => { f[key] = t.value; markDirty(); }); return t; };
    const stageSel = selectOf(STAGES.map((s) => ({ v: s.key, l: s.label })), f.status); stageSel.addEventListener('change', () => { f.status = stageSel.value; markDirty(); });
    const objNotes = commentsOf(e.id).filter((c) => c.section === 'objective').length;
    const summary = h('div', { class: 'box' }, h('h3', null, 'Objective & plan', p.owner ? h('span', { class: 'muted' }, 'Owner: ' + People.label(p.owner)) : null),
      h('div', { class: 'grid' },
        field('Objective / goal: why we go', ta('objective', 'e.g. Meet the Accenture and Infosys alliance leads; get on the AI partner panel', 3), 'full'),
        field('Expected outcome: what success looks like', ta('outcome', 'e.g. 12 partner meetings, 2 co-sell plays, 1 joint case study', 2), 'full'),
        field('Description', ta('notes', 'Context, logistics, links, who to meet…', 3), 'full'),
        field('Stage', stageSel),
        field('Event owner', peopleField(f.owner ? [f.owner] : [], false, (k) => { f.owner = k[0] || ''; markDirty(); }, 'Event owner'))),
      h('div', { style: 'margin-top:8px' }, h('button', { class: 'link', type: 'button', onclick: () => { drawer.view = 'notes'; drawer.noteFilter = 'objective'; reDrawer(); } }, objNotes ? objNotes + (objNotes === 1 ? ' note' : ' notes') + ' on the objective →' : 'Add a note on the objective →')));
    put($('#dBody'), conflictBox(e), summary, renderYourTake(e), renderPeopleBox(e), renderTeamTake(e));
  }

  function renderYourTake(e) {
    const t = myTake(e.id) || {};
    const ib = (v, label, cls) => h('button', { class: cls + (t.interest === v ? ' on' : ''), type: 'button', 'aria-pressed': t.interest === v ? 'true' : 'false', onclick: () => setInterest(e, v) }, label);
    const chips = h('div', { class: 'chips' }, ACTS.map((a) => h('button', { class: 'chip' + ((t.suggest || []).includes(a.key) ? ' on' : ''), type: 'button', title: a.hint, onclick: () => toggleSuggest(e.id, a.key) }, a.label)));
    const thought = h('input', { class: 'inp', placeholder: 'Your note, e.g. "Worth a booth: 6 of our GSIs exhibit"', value: t.thought || '' });
    const saveThought = async () => { if ((t.thought || '') === thought.value.trim()) return; try { await Store.setTake(e.id, Store.me, { thought: thought.value.trim() }); toast('Note saved'); render(); } catch (x) { toast(x.message); } };
    thought.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); thought.blur(); } });
    thought.addEventListener('blur', saveThought);
    let mine;
    if (t.status === 'assigned') {
      const role = selectOf(ROLES.map(([v, l]) => ({ v, l })), t.role || 'attendee');
      role.addEventListener('change', () => Store.setTake(e.id, Store.me, { role: role.value }).then(render).catch((x) => toast(x.message)));
      const task = h('input', { class: 'inp', placeholder: "What I'll do there, e.g. run 1:1s with the AWS partner team", value: t.task || '' });
      task.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); task.blur(); } });
      task.addEventListener('blur', () => { if ((t.task || '') !== task.value.trim()) Store.setTake(e.id, Store.me, { task: task.value.trim() }).then(() => { toast('Saved'); render(); }).catch((x) => toast(x.message)); });
      mine = h('div', { class: 'going-me' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', null, "✓ You're going"), h('button', { class: 'link', type: 'button', onclick: () => setStatus(e.id, Store.me, '') }, 'Leave this event')),
        h('div', { class: 'grid', style: 'margin-top:8px' }, field('My role', role), field("What I'll do", task)));
    } else if (t.status === 'requested') {
      mine = h('div', { class: 'going-me req' }, h('b', null, 'You asked to go'), h('span', { class: 'muted' }, ' · the owners have been told. '), h('button', { class: 'link', type: 'button', onclick: () => setStatus(e.id, Store.me, '') }, 'Withdraw'));
    } else {
      mine = h('div', { class: 'row', style: 'justify-content:flex-start;gap:8px;flex-wrap:wrap' },
        t.status === 'declined' ? h('span', { class: 'muted', style: 'flex:none' }, 'Your last request was declined.') : null,
        h('button', { class: 'btn sm', type: 'button', onclick: () => setStatus(e.id, Store.me, 'requested') }, t.status === 'declined' ? 'Ask again' : 'Ask to go'),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus(e.id, Store.me, 'assigned') }, "Sign me up, I'm going"));
    }
    return h('div', { class: 'box you' }, h('h3', null, 'Your take', h('span', { class: 'muted' }, 'Only you can set this; everyone sees it')),
      h('div', { class: 'three' }, ib('yes', '★ Interested', 'yesbtn'), ib('maybe', 'Maybe', 'mbtn2'), ib('no', 'Not for us', 'nobtn')),
      h('div', { class: 'f', style: 'margin-top:12px' }, h('span', null, 'What do you think we should do here? (pick any)'), chips),
      h('div', { class: 'f', style: 'margin-top:10px' }, h('span', null, 'Your note'), thought),
      h('div', { style: 'margin-top:12px' }, mine));
  }

  function renderTeamTake(e) {
    const ts = takesOf(e.id).filter((t) => t.interest || (t.suggest || []).length || t.thought).sort((a, b) => ({ yes: 0, maybe: 1, '': 2, no: 3 }[a.interest] - { yes: 0, maybe: 1, '': 2, no: 3 }[b.interest]) || People.label(a.email).localeCompare(People.label(b.email)));
    const iv = interestOf(e.id), sug = teamSuggest(e.id), max = Math.max(1, ...sug.map((x) => x[1].length));
    return h('div', { class: 'box' }, h('h3', null, "The team's take", h('span', { class: 'muted' }, ts.length ? ts.length + (ts.length === 1 ? ' person has' : ' people have') + ' weighed in' : '')),
      ts.length ? [
        h('div', { class: 'tcounts' }, h('span', { class: 'tc y' }, h('b', null, String(iv.yes)), 'interested'), h('span', { class: 'tc m' }, h('b', null, String(iv.maybe)), 'maybe'), h('span', { class: 'tc n' }, h('b', null, String(iv.no)), 'not for us')),
        sug.length ? h('div', { class: 'sbars' }, h('div', { class: 'muted', style: 'font-size:12.5px;margin-bottom:4px' }, 'What people think we should do'),
          sug.map(([k, ems]) => h('div', { class: 'sbar' }, h('span', { class: 'sl' }, ACT[k]), h('span', { class: 'tr' }, h('i', { style: 'width:' + Math.round(100 * ems.length / max) + '%' })), h('span', { class: 'sc' }, String(ems.length)), avStack(ems, 4)))) : null,
        h('ul', { class: 'takes' }, ts.map((t) => h('li', null, People.av(t.email, 24),
          h('div', null, h('div', null, h('b', null, People.label(t.email)), t.interest ? h('span', { class: 'tag ' + (t.interest === 'yes' ? 'g' : t.interest === 'maybe' ? 'a' : '') }, INTEREST_LABEL[t.interest]) : null,
            t.status === 'assigned' ? h('span', { class: 'tag on' }, 'Going') : t.status === 'requested' ? h('span', { class: 'tag a' }, 'Asked to go') : null,
            (t.suggest || []).map((k) => h('span', { class: 'tag' }, ACT[k]))),
            t.thought ? h('div', { class: 'thought' }, '“' + t.thought + '”') : null))))]
        : h('p', { class: 'muted', style: 'margin:0;font-size:13.5px' }, 'Nobody has weighed in yet. Mark your interest above and pick what you think we should do.'));
  }

  function renderPeopleBox(e) {
    const ts = takesOf(e.id);
    const going = ts.filter((t) => t.status === 'assigned').sort((a, b) => People.label(a.email).localeCompare(People.label(b.email)));
    const req = ts.filter((t) => t.status === 'requested');
    const intr = ts.filter((t) => !t.status && (t.interest === 'yes' || t.interest === 'maybe'));
    const addBtn = h('button', { class: 'btn ghost sm', type: 'button', onclick: (x) => pickPeople(x.currentTarget, [], true, (sel) => { for (const k of sel) if (!going.some((g) => g.email === k)) setStatus(e.id, k, 'assigned'); }, 'Who is going?') }, '+ Add people');
    const row = (t) => {
      const role = selectOf(ROLES.map(([v, l]) => ({ v, l })), t.role || 'attendee');
      role.addEventListener('change', () => Store.setTake(e.id, t.email, { role: role.value }, { name: People.label(t.email) }).then(render).catch((x) => toast(x.message)));
      const task = h('input', { class: 'inp', placeholder: "What they'll do", value: t.task || '' });
      task.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); task.blur(); } });
      task.addEventListener('blur', () => { if ((t.task || '') !== task.value.trim()) Store.setTake(e.id, t.email, { task: task.value.trim() }).then(() => toast('Saved')).catch((x) => toast(x.message)); });
      return h('div', { class: 'prow' }, h('span', { class: 'pp' }, People.av(t.email), People.label(t.email)), role, task,
        h('button', { class: 'x', type: 'button', title: 'Take ' + People.first(t.email) + ' off this event', 'aria-label': 'Remove ' + People.label(t.email), onclick: () => setStatus(e.id, t.email, '') }, '✕'));
    };
    return h('div', { class: 'box' }, h('h3', null, "Who's going", addBtn),
      going.length ? h('div', { class: 'prows' }, going.map(row)) : h('p', { class: 'muted', style: 'margin:0 0 4px;font-size:13.5px' }, 'Nobody yet. Add people, or approve someone below.'),
      req.length ? [h('h4', { class: 'sub' }, 'Asked to go'), req.map((t) => h('div', { class: 'prow req' }, h('span', { class: 'pp' }, People.av(t.email), People.label(t.email)),
        h('span', { class: 'muted', style: 'font-size:13px' }, t.thought ? '“' + t.thought + '”' : (t.suggest || []).map((k) => ACT[k]).join(', ')),
        h('span', { class: 'right' }, h('button', { class: 'btn sm', type: 'button', onclick: () => setStatus(e.id, t.email, 'assigned') }, 'Approve'), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus(e.id, t.email, 'declined') }, 'Decline'))))] : null,
      intr.length ? [h('h4', { class: 'sub' }, 'Interested, not going yet'), intr.map((t) => h('div', { class: 'prow req' }, h('span', { class: 'pp' }, People.av(t.email), People.label(t.email)),
        h('span', { class: 'muted', style: 'font-size:13px' }, (t.interest === 'maybe' ? 'Maybe' : 'Interested') + ((t.suggest || []).length ? ' · ' + t.suggest.map((k) => ACT[k]).join(', ') : '')),
        h('span', { class: 'right' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus(e.id, t.email, 'assigned') }, 'Assign'))))] : null);
  }

  function renderPlanTab(e, p, f) {
    const inp = (obj, key, ph, type) => { const i = h('input', { class: 'inp', type: type || 'text', placeholder: ph || '', value: obj[key] || '' }); i.addEventListener('input', () => { obj[key] = i.value; markDirty(); }); return i; };
    const sel = (obj, key, options, first) => { const s = selectOf(options, obj[key], first); s.addEventListener('change', () => { obj[key] = s.value; markDirty(); }); return s; };
    const detailWrap = h('div', { class: 'det' });
    const sug = Object.fromEntries(teamSuggest(e.id));
    const tiles = h('div', { class: 'tiles' }, ACTS.map((a) => {
      const on = f.activities.includes(a.key), possible = e.possible.includes(a.key), n = (sug[a.key] || []).length;
      const t = h('button', { class: 'tile' + (on ? ' on' : '') + (possible ? '' : ' off') + (a.key === 'attend' ? ' main' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false' },
        h('b', null, a.label, n ? h('span', { class: 'vote', title: n + ' teammates suggest this' }, n + ' ★') : null), h('span', null, possible ? a.hint : 'Not usually offered here. Check with the organiser.'));
      t.addEventListener('click', () => {
        const now = !f.activities.includes(a.key);
        f.activities = now ? uniq(f.activities.concat(a.key)) : f.activities.filter((x) => x !== a.key);
        if (a.key === 'campaign') { f.campaign.on = now; if (now && !f.campaign.status) f.campaign.status = 'Requested'; if (now && !f.campaign.requestedBy) f.campaign.requestedBy = Store.me; }
        if (now && !f.status) f.status = 'considering';
        t.classList.toggle('on', now); t.setAttribute('aria-pressed', now ? 'true' : 'false'); markDirty(); drawDetails();
      });
      return t;
    }));
    const chans = () => h('div', { class: 'chips' }, (CFG.campaignChannels || []).map((c) => {
      const b = h('button', { class: 'chip' + (f.campaign.channels.includes(c) ? ' on' : ''), type: 'button' }); b.textContent = c;
      b.addEventListener('click', () => { const i = f.campaign.channels.indexOf(c); if (i >= 0) f.campaign.channels.splice(i, 1); else f.campaign.channels.push(c); b.classList.toggle('on'); markDirty(); });
      return b;
    }));
    const box = (title, ...kids) => h('div', { class: 'box' }, h('h3', null, title), h('div', { class: 'grid' }, kids));
    const DETAIL = {
      attend: () => h('div', { class: 'box' }, h('h3', null, 'Just attend'), h('p', { class: 'muted', style: 'margin:0;font-size:13.5px' }, "Add who is going on the Overview tab, with what each person will do.")),
      meetings: () => h('div', { class: 'box' }, h('h3', null, '1:1 meetings'), h('p', { class: 'muted', style: 'margin:0;font-size:13.5px' }, 'Tick the partners to meet under "Partners to work with" below; put target names in the description or a note.')),
      sponsor: () => box('Sponsor', field('Package / level', inp(f.sponsor, 'level', 'e.g. Silver, AI zone partner')), field('Budget', inp(f.sponsor, 'budget', 'e.g. $25,000')),
        field('Status', sel(f.sponsor, 'status', CFG.sponsorStatuses || [], 'Choose')), field('Organiser contact', inp(f.sponsor, 'contact', 'Name / email'))),
      booth: () => box('Booth', field('Size / location', inp(f.booth, 'size', 'e.g. 3x3 m, partner pavilion')),
        field('Booth staff', peopleField(f.booth.staff || [], true, (k) => { f.booth.staff = k; markDirty(); }, 'Booth staff')), field('What we demo', inp(f.booth, 'notes', 'e.g. Agent Studio, Office Reimaginer'), 'full')),
      speaker: () => box('Speaker', field('Format', sel(f.speaker, 'format', CFG.speakerFormats || [], 'Choose')), field('Status', sel(f.speaker, 'status', CFG.speakerStatuses || [], 'Choose')),
        field('Speaker(s)', peopleField(f.speaker.who, true, (k) => { f.speaker.who = k; markDirty(); }, 'Speakers'), 'full'),
        field('Talk title / topic', inp(f.speaker, 'topic', 'e.g. From pilot to production with agents'), 'full'), field('Application deadline', inp(f.speaker, 'deadline', '', 'date'))),
      panel: () => box('Panel speaker', field('Panellist(s)', peopleField(f.panel.who, true, (k) => { f.panel.who = k; markDirty(); }, 'Panellists'), 'full'),
        field('Panel topic', inp(f.panel, 'topic', 'e.g. GSIs and agentic AI in BFSI'), 'full'), field('Moderator / organiser contact', inp(f.panel, 'moderator', 'Name')),
        field('Status', sel(f.panel, 'status', CFG.speakerStatuses || [], 'Choose'))),
      side: () => box('Side event', field('Format', sel(f.side, 'format', CFG.sideFormats || [], 'Choose')), field('Status', sel(f.side, 'status', CFG.sideStatuses || [], 'Choose')),
        field('What is it', inp(f.side, 'what', 'e.g. CXO dinner, 20 BFSI leaders'), 'full'), field('Date', inp(f.side, 'date', '', 'date')), field('Venue', inp(f.side, 'venue', 'Venue')),
        field('Co-host partner', inp(f.side, 'cohost', 'e.g. Infosys, AWS')), field('Guests (target)', inp(f.side, 'guests', 'e.g. 20'))),
      campaign: () => box('Marketing campaign ask', field('The ask / goal', inp(f.campaign, 'goal', 'e.g. Book 15 meetings with GSI alliance leads before the event'), 'full'),
        field('Channels', chans(), 'full'), field('Campaign starts', inp(f.campaign, 'start', '', 'date')), field('Budget', inp(f.campaign, 'budget', 'e.g. $5,000')),
        field('Assets needed', inp(f.campaign, 'assets', 'e.g. LinkedIn ads, landing page, invite email'), 'full'),
        field('Campaign owner', peopleField(f.campaign.owner ? [f.campaign.owner] : [], false, (k) => { f.campaign.owner = k[0] || ''; markDirty(); }, 'Campaign owner')),
        field('Status', sel(f.campaign, 'status', CFG.campaignStatuses || [], 'Choose')),
        f.campaign.requestedBy ? h('p', { class: 'muted full', style: 'margin:0;font-size:13px' }, 'Asked by ' + People.label(f.campaign.requestedBy)) : null)
    };
    function drawDetails() { put(detailWrap, ACTS.filter((a) => f.activities.includes(a.key) && DETAIL[a.key]).map((a) => DETAIL[a.key]())); }
    drawDetails();
    const names = uniq((LBE.get(e.id) || []).map((l) => AC.get(l.a).name));
    const pchips = h('div', { class: 'chips' }, names.map((n) => {
      const b = h('button', { class: 'chip' + (f.partners.includes(n) ? ' on' : ''), type: 'button' }); b.textContent = n;
      b.addEventListener('click', () => { const i = f.partners.indexOf(n); if (i >= 0) f.partners.splice(i, 1); else f.partners.push(n); b.classList.toggle('on'); markDirty(); });
      return b;
    }));
    put($('#dBody'), conflictBox(e),
      h('div', { class: 'box' }, h('h3', null, 'What we will do here', h('span', { class: 'muted' }, 'The agreed plan · ★ = teammates who suggest it')), tiles),
      detailWrap,
      names.length ? h('div', { class: 'box' }, h('h3', null, 'Partners to work with here'), pchips) : null);
  }

  // ---------- notes & discussion ----------
  function mentionText(c) {
    const names = (c.mentions || []).map((m) => People.label(m)).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!names.length) return [c.body];
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(@(?:' + names.map((n) => esc(n) + '|' + esc(n.split(/\s+/)[0])).join('|') + '))', 'gi');
    return c.body.split(re).map((part, i) => (i % 2 ? h('span', { class: 'mention' }, part) : part));
  }
  function renderNotes(e) {
    const all = commentsOf(e.id), filt = drawer.noteFilter || 'all';
    const SEC = { general: 'General', notes: 'Notes', objective: 'Objective' };
    const cs = all.filter((c) => filt === 'all' || c.section === filt);
    const chips = h('div', { class: 'chips' }, [['all', 'All'], ['general', 'General'], ['notes', 'Notes'], ['objective', 'Objective']].map(([k, l]) =>
      h('button', { class: 'chip' + (filt === k ? ' on' : ''), type: 'button', onclick: () => { drawer.noteFilter = k; reDrawer(); } }, l + ' ' + (k === 'all' ? all.length : all.filter((c) => c.section === k).length))));
    const p = plan(e.id);
    const list = cs.length ? h('ul', { class: 'cmts' }, cs.map((c) => {
      const mine = c.author === Store.me;
      const li = h('li', null, People.av(c.author, 28), h('div', { class: 'cb' },
        h('div', { class: 'ch' }, h('b', null, People.label(c.author)), h('span', { class: 'tag' + (c.section === 'objective' ? ' or' : '') }, SEC[c.section] || c.section), h('span', { class: 'muted' }, ago(c.created_at) + (c.edited_at ? ' · edited' : ''))),
        h('div', { class: 'cbody' }, mentionText(c)),
        mine || People.isOwner(Store.me) ? h('div', { class: 'cact' }, mine ? h('button', { class: 'link', type: 'button', onclick: () => editNote(li, c, e) }, 'Edit') : null,
          h('button', { class: 'link', type: 'button', onclick: async () => { if (!confirm('Delete this note?')) return; try { await Store.comment({ id: c.id, delete: true, eventId: e.id }); S.comments.delete(c.id); reDrawer(); } catch (x) { toast(x.message); } } }, 'Delete')) : null));
      return li;
    })) : h('p', { class: 'muted', style: 'margin:0' }, filt === 'objective' ? 'No notes on the objective yet.' : 'No notes yet. Start the conversation below.');
    const secSel = selectOf([{ v: 'general', l: 'General' }, { v: 'notes', l: 'Notes' }, { v: 'objective', l: 'On the objective' }], filt === 'all' ? 'general' : filt);
    const composer = noteComposer(e, secSel);
    put($('#dBody'),
      p.objective ? h('div', { class: 'box objq' }, h('div', { class: 'muted', style: 'font-size:12.5px' }, 'Objective'), h('div', null, p.objective), p.outcome ? [h('div', { class: 'muted', style: 'font-size:12.5px;margin-top:6px' }, 'Expected outcome'), h('div', null, p.outcome)] : null) : null,
      h('div', { class: 'box' }, h('h3', null, 'Notes & discussion', h('span', { class: 'muted' }, 'Type @ to mention someone; they get notified')), chips, h('div', { style: 'margin-top:12px' }, list)),
      h('div', { class: 'box' }, h('h3', null, 'Add a note'), composer));
  }
  // A textarea with @mention suggestions. Returns the composer element.
  function noteComposer(e, secSel, existing, onSaved) {
    const ta = h('textarea', { class: 'inp', placeholder: 'Write a note. Type @ and a name to mention a teammate.', rows: 3 });
    if (existing) ta.value = existing.body;
    const mentions = new Set(existing ? existing.mentions || [] : []);
    const sug = h('div', { class: 'msug', hidden: true });
    let seq = 0;
    ta.addEventListener('input', async () => {
      const upto = ta.value.slice(0, ta.selectionStart), m = upto.match(/@([\w.-]{0,30})$/);
      if (!m) { sug.hidden = true; return; }
      const my = ++seq, ks = (await People.search(m[1])).slice(0, 6);
      if (my !== seq) return;
      if (!ks.length) { sug.hidden = true; return; }
      put(sug, ks.map((k) => h('button', { type: 'button', class: 'opt', onmousedown: (x) => {
        x.preventDefault();
        const name = People.label(k), start = upto.length - m[0].length;
        ta.value = ta.value.slice(0, start) + '@' + name + ' ' + ta.value.slice(ta.selectionStart);
        mentions.add(k); sug.hidden = true; ta.focus();
        const pos = start + name.length + 2; ta.setSelectionRange(pos, pos);
        if (!S.people.has(k)) Store.savePerson({ email: k, name }).catch(() => {});
      } }, People.av(k, 20), People.label(k))));
      sug.hidden = false;
    });
    ta.addEventListener('blur', () => setTimeout(() => { sug.hidden = true; }, 150));
    const post = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      const body = ta.value.trim(); if (!body) return;
      post.disabled = true;
      try {
        if (existing) await Store.comment({ id: existing.id, body, mentions: [...mentions], eventId: e.id });
        else await Store.comment({ eventId: e.id, section: secSel ? secSel.value : 'general', body, mentions: [...mentions] });
        ta.value = ''; mentions.clear(); toast(existing ? 'Note updated' : 'Note added'); if (onSaved) onSaved(); else reDrawer();
      } catch (x) { toast(x.message); } finally { post.disabled = false; }
    } }, existing ? 'Save' : 'Post');
    ta.addEventListener('keydown', (k) => { if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) post.click(); });
    return h('div', { class: 'composer' }, h('div', { class: 'mwrap' }, ta, sug), h('div', { class: 'row', style: 'margin-top:8px;justify-content:space-between' }, secSel ? h('label', { class: 'inl' }, 'Section', secSel) : h('span'), h('span', { class: 'right', style: 'flex:none' }, existing ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => reDrawer() }, 'Cancel') : null, post)));
  }
  function editNote(li, c, e) { put(li, noteComposer(e, null, c)); }

  // ---------- history ----------
  function renderHistory(e) {
    const ls = [...S.log.values()].filter((l) => l.event_id === e.id).sort((a, b) => b.id - a.id);
    put($('#dBody'), h('div', { class: 'box' }, h('h3', null, 'History', h('span', { class: 'muted' }, 'Every change, with undo')),
      ls.length ? h('ul', { class: 'hist' }, ls.map((l) => {
        const undoable = ['plan', 'take', 'item'].includes(l.kind) && !l.undone_at && !/^undid/.test(l.what);
        let detail = null;
        if (l.kind === 'plan') detail = h('div', { class: 'hd' }, h('span', { class: 'muted' }, (FIELD_LABEL[l.target] || l.target) + ': '), h('s', null, short(l.target, l.before)), ' → ', short(l.target, l.after));
        if (l.kind === 'take') detail = h('div', { class: 'hd' }, h('span', { class: 'muted' }, People.label(l.target) + ': '), Object.keys(l.after || {}).map((k) => (FIELD_LABEL[k] || k) + ' ' + short(k, (l.before || {})[k]) + ' → ' + short(k, l.after[k])).join('; '));
        return h('li', { class: l.undone_at ? 'undone' : '' }, People.av(l.actor, 24), h('div', null,
          h('div', null, h('b', null, People.label(l.actor)), ' ', l.kind === 'take' && l.target !== l.actor && !/someone/.test(l.what) ? l.what + ' (' + People.label(l.target) + ')' : l.what.replace('someone', People.label(l.target)), h('span', { class: 'muted' }, ' · ' + ago(l.at))),
          detail, l.undone_at ? h('div', { class: 'muted', style: 'font-size:12px' }, 'Undone by ' + People.label(l.undone_by) + ', ' + ago(l.undone_at)) : null),
          undoable ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { await Store.undo(l.id); toast('Undone'); drawer.form = null; drawer.dirty = false; reDrawer(); render(); } catch (x) { toast(x.message); } } }, 'Undo') : null);
      })) : h('p', { class: 'muted', style: 'margin:0' }, 'No changes yet.')));
  }

  function renderInsight(e) {
    const ls = LBE.get(e.id) || [];
    const sourced = ls.filter((l) => !l.basis.startsWith('Inferred')).length;
    const tiers = uniq(ls.map((l) => AC.get(l.a).tier)).sort((a, b) => tierN(a) - tierN(b));
    put($('#dBody'),
      h('div', { class: 'kv' },
        h('div', null, h('b', null, String(ls.length)), h('span', null, 'partners likely there')),
        h('div', null, h('b', null, ls.length ? String(ls[0].score) : '—'), h('span', null, 'best possibility score')),
        h('div', null, h('b', null, String(sourced)), h('span', null, 'backed by a source link')),
        h('div', null, h('b', null, String(interestOf(e.id).yes)), h('span', null, 'teammates interested'))),
      h('div', { class: 'box' }, h('h3', null, 'How we get in'), h('p', { style: 'margin:0' }, e.play),
        e.note ? h('p', { class: 'muted', style: 'margin:8px 0 0;font-size:13.5px' }, e.note) : null,
        h('div', { class: 'facts', style: 'margin-top:10px' }, h('span', null, (e.host && e.host !== e.org ? 'Hosted by ' : 'Run by '), h('b', null, e.host || e.org || '—')), e.hostList ? h('span', null, h('b', null, e.hostList)) : null,
          h('span', null, 'Industry ', h('b', null, e.industry)), h('span', null, 'Region ', h('b', null, e.region))),
        h('div', { style: 'margin-top:10px' }, h('span', { class: 'muted', style: 'font-size:13px' }, 'What this event allows: '), e.possible.map((k) => h('span', { class: 'tag' }, ACT[k])))),
      h('div', { class: 'box' }, h('h3', null, 'Partner map', h('span', { class: 'muted' }, 'Possibility each partner is there · click for their events')),
        ls.length ? h('div', { class: 'pmap' }, tiers.map((t) => [h('div', { class: 'pmh' }, tierLabel(t)), ls.filter((l) => AC.get(l.a).tier === t).map((l) => {
          const a = AC.get(l.a);
          return h('div', { class: 'pm', tabindex: 0, title: l.role + ' · ' + l.basis, onclick: () => openPartner(a.id), onkeydown: (k) => { if (k.key === 'Enter') openPartner(a.id); } },
            h('span', { class: 'nm2' }, a.name), h('span', { class: 'tr' }, h('i', { class: l.band, style: 'width:' + l.score + '%' })), h('span', { class: 'sc' }, String(l.score)));
        })])) : h('p', { class: 'muted', style: 'margin:0' }, e.custom ? 'Added by the team, so no partner research yet.' : 'No target partner mapped. Treat it as a client / industry room: our buyers attend.')),
      ls.length ? h('div', { class: 'box' }, h('h3', null, 'Evidence'), h('div', { class: 'scroll' }, h('table', null,
        h('thead', null, h('tr', null, ['Partner', 'Their role', 'Evidence', 'First move'].map((t) => h('th', null, t)))),
        h('tbody', null, ls.map((l) => { const a = AC.get(l.a), su = safeUrl(l.src);
          return h('tr', { class: 'click', onclick: () => openPartner(a.id) },
            h('td', null, h('b', { style: 'font-weight:500' }, a.name), h('div', { class: 'muted', style: 'font-size:12px' }, 'Owner: ' + a.owner)),
            h('td', null, l.role), h('td', null, l.basis + ' — ' + l.evidence, su ? [' ', h('a', { href: su, target: '_blank', rel: 'noopener', onclick: (x) => x.stopPropagation() }, 'source ↗')] : null),
            h('td', null, l.play)); }))))) : null);
  }

  // Save the drawer's plan: only the fields that changed, with what the editor saw before.
  // Returns false when nothing was saved (so the drawer stays open).
  async function saveForm(quiet) {
    if (drawer.kind === 'hosted') return saveHosted(quiet);
    if (drawer.kind === 'xevent') return saveXEvent(quiet);
    if (drawer.kind !== 'event' || !drawer.form) return true;
    const id = drawer.id, f = clone(drawer.form), b = drawer.base || {};
    const patch = {}, base = {};
    for (const k of Object.keys(f)) if (!same(f[k], b[k])) { patch[k] = f[k]; base[k] = b[k]; }
    if (!Object.keys(patch).length) { drawer.dirty = false; reDrawer(); return true; }
    $('#saveState').textContent = 'Saving…';
    try {
      await Store.savePlan(id, patch, base);
      drawer.dirty = false; drawer.conflict = null; drawer.form = null;
      render(); if (drawer.id === id) reDrawerKeep();
      toast(quiet ? 'Saved your changes to ' + eventName(id) : 'Saved');
      return true;
    } catch (x) {
      if (x.status === 409 && x.body && x.body.conflicts) {
        if (x.body.plan) S.plans[id] = x.body.plan;
        // fields that did not clash keep what you typed; the clashing ones wait for your choice
        drawer.conflict = { fields: x.body.conflicts, plan: x.body.plan };
        if (drawer.id === id) { if (drawer.view !== 'overview' && drawer.view !== 'plan') drawer.view = 'overview'; reDrawer(); $('#dBody').scrollTop = 0; }
        toast('Not saved yet: someone else changed ' + x.body.conflicts.map((k) => FIELD_LABEL[k] || k).join(', ') + '. Choose what to keep.');
      } else { toast(x.message); $('#saveState').textContent = 'Not saved: ' + x.message; }
      return false;
    }
  }

  // ---------- drawer: Lyzr-hosted event ----------
  function renderHostedDrawer(seed) {
    const id = drawer.id, cur = S.items.hosted[id], isNew = !cur;
    const f = drawer.form = clone(Object.assign({ title: '', format: '', hr: '', city: '', date: '', anchor: '', cohost: '', audience: '', guests: '', budget: '', venue: '',
      owner: '', going: [], stage: 'considering', status: 'Idea', campaign: false, campaignGoal: '', notes: '', objective: '', source: 'manual', createdBy: '', createdAt: '' }, cur, seed || (drawer.dirty ? drawer.form : null)));
    const ro = !canWrite();
    drawerTabs([]);
    put($('#dHead'), h('div', null, h('div', { class: 'hl-tag' }, 'Lyzr-hosted'),
      h('h2', { id: 'dTitle' }, f.title || 'New Lyzr-hosted event'),
      h('div', { class: 'meta' }, f.date ? fmtD(f.date) + ' 2027' : 'No date yet', f.city ? [h('span', { class: 'dotsep' }), f.city] : null, FMT[f.format] ? [h('span', { class: 'dotsep' }), FMT[f.format]] : null,
        f.createdBy ? [h('span', { class: 'dotsep' }), 'Added by ' + People.label(f.createdBy)] : null)));
    const dirty = () => { drawer.dirty = true; $('#saveState').textContent = 'Unsaved changes'; };
    const inp = (key, ph, type) => { const i = h('input', { class: 'inp', type: type || 'text', placeholder: ph || '', value: f[key] || '', disabled: ro || null }); i.addEventListener('input', () => { f[key] = i.value; dirty(); }); return i; };
    const sel = (key, options, first, after) => { const s = selectOf(options, f[key], first); s.disabled = ro; s.addEventListener('change', () => { f[key] = s.value; dirty(); if (after) after(); }); return s; };
    const titleI = inp('title', 'e.g. Lyzr sunset sail · New York');
    const cityI = inp('city', 'City');
    const dateI = inp('date', '', 'date'); dateI.min = '2027-01-01'; dateI.max = '2027-12-31';
    const fmtHint = h('div', { class: 'muted', style: 'font-size:12.5px' });
    const drawHint = () => { const x = FMTS.find((a) => a.key === f.format); fmtHint.textContent = x ? x.hint : ''; };
    const fmtS = sel('format', FMTS.map((a) => ({ v: a.key, l: a.label })), 'Choose a format', drawHint); drawHint();
    const ancWrap = h('div');
    function drawAnchor() {
      const m = (f.date || '').slice(0, 7);
      const evs = m ? D.events.filter((e) => e.month === m).sort((a, b) => (b.hr === f.hr) - (a.hr === f.hr) || a.start.localeCompare(b.start)) : [];
      const s = selectOf(evs.map((e) => ({ v: e.id, l: e.name + ' · ' + fmtRange(e.start, e.end) + ', ' + e.city })), f.anchor, m ? 'None: a stand-alone event' : 'Pick a date first');
      if (f.anchor && !evs.some((e) => e.id === f.anchor) && EV.get(f.anchor)) s.append(h('option', { value: f.anchor }, EV.get(f.anchor).name));
      s.value = f.anchor || ''; s.disabled = ro || !m;
      s.addEventListener('change', () => { f.anchor = s.value; dirty(); });
      put(ancWrap, s);
    }
    dateI.addEventListener('change', drawAnchor);
    const hrS = sel('hr', HR.map((r) => ({ v: r.key, l: r.label })), 'Choose a region', drawAnchor);
    drawAnchor();
    const useBook = h('button', { class: 'btn ghost sm', type: 'button', disabled: ro || null, onclick: () => {
      if (!f.hr || !f.date) { toast('Pick a region and a date first'); return; }
      const sg = suggestionsFor(f.date.slice(0, 7), HRK[f.hr])[0];
      Object.assign(f, { format: sg.format, city: sg.city, title: f.title || sg.title });
      if (sg.note && !f.notes.includes(sg.note)) f.notes = (f.notes ? f.notes + '\n' : '') + sg.note;
      dirty(); renderHostedDrawer(f);
    } }, 'Fill from the playbook');
    const camp = h('input', { type: 'checkbox', disabled: ro || null }); camp.checked = !!f.campaign;
    const campGoal = inp('campaignGoal', 'e.g. LinkedIn invite ads to 200 BFSI CXOs in Mumbai');
    camp.addEventListener('change', () => { f.campaign = camp.checked; campGoal.closest('.f').hidden = !camp.checked; dirty(); });
    const notes = h('textarea', { class: 'inp', placeholder: 'Guest list ideas, agenda, logistics, links…', disabled: ro || null }); notes.value = f.notes || '';
    notes.addEventListener('input', () => { f.notes = notes.value; dirty(); });
    const objI = h('textarea', { class: 'inp', rows: 2, placeholder: 'Why we host it and what success looks like', disabled: ro || null }); objI.value = f.objective || '';
    objI.addEventListener('input', () => { f.objective = objI.value; dirty(); });
    const coI = inp('cohost', 'e.g. Infosys, AWS'); coI.setAttribute('list', 'hplist');
    const goalF = field('Campaign ask', campGoal, 'full'); goalF.hidden = !f.campaign;
    put($('#dBody'),
      h('div', { class: 'box' }, h('h3', null, 'The event', useBook),
        h('div', { class: 'grid' }, field('Title', titleI, 'full'), field('Region', hrS), field('City', cityI), field('Date', dateI), field('Format', h('div', null, fmtS, fmtHint)),
          field('Around a conference? (side event)', ancWrap, 'full'))),
      h('div', { class: 'box' }, h('h3', null, 'Guests and partners'),
        h('div', { class: 'grid' }, field('Co-host partner', h('div', null, coI, h('datalist', { id: 'hplist' }, D.accounts.map((a) => h('option', { value: a.name }))))), field('Guests (target)', inp('guests', 'e.g. 16')),
          field('Who we invite', inp('audience', 'e.g. BFSI CIOs and GSI alliance heads'), 'full'), field('Venue', inp('venue', 'Boat, restaurant, club…')), field('Budget', inp('budget', 'e.g. $6,000')))),
      h('div', { class: 'box' }, h('h3', null, 'Who and where we are', cur && cur.updatedBy ? h('span', { class: 'muted' }, 'Last change by ' + People.label(cur.updatedBy) + ', ' + ago(cur.updatedAt)) : null),
        h('div', { class: 'grid' }, field('Stage', sel('stage', STAGES.filter((x) => x.key).map((x) => ({ v: x.key, l: x.label })))), field('Status', sel('status', H_STATUSES)),
          field('Owner', peopleField(f.owner ? [f.owner] : [], false, (k) => { f.owner = k[0] || ''; dirty(); })),
          field('Lyzr team going', peopleField(f.going || [], true, (k) => { f.going = k; dirty(); })),
          h('label', { class: 'opt full', style: 'padding-left:0' }, camp, 'Ask marketing for a campaign around it'), goalF)),
      h('div', { class: 'box' }, h('h3', null, 'Objective & notes'), h('div', { class: 'grid' }, field('Objective / goal', objI, 'full'), field('Notes', notes, 'full'))));
    $('#dFoot').hidden = ro;
    $('#saveBtn').textContent = isNew ? 'Add to the plan' : 'Save';
    $('#saveState').textContent = ro ? '' : drawer.dirty ? (isNew ? 'Not saved yet' : 'Unsaved changes') : 'Saved';
    const del = $('#delBtn'); del.hidden = ro || isNew; del.textContent = 'Delete';
    titleI.addEventListener('input', () => { $('#dTitle').textContent = f.title || 'New Lyzr-hosted event'; });
  }
  async function saveHosted(quiet) {
    if (!drawer.form) return;
    if (!canWrite()) { needWrite(); return false; }
    const f = clone(drawer.form);
    f.title = String(f.title || '').trim();
    if (!f.title || !f.date) { toast(quiet ? 'Not saved: a hosted event needs a title and a date.' : 'Add a title and a date first.'); return false; }
    const cur = S.items.hosted[drawer.id];
    try {
      await Store.saveItem('hosted', drawer.id, f, cur ? cur.version : null);
      drawer.dirty = false;
      render();
      if (!quiet) { toast('Saved. It shows on the event plan in orange.'); await closeDrawer(); }
      return true;
    } catch (x) { toast(x.status === 409 ? 'Someone else changed this event while you were editing. Close it and open it again to see their version.' : x.message); return false; }
  }
  async function deleteHosted() {
    const del = $('#delBtn');
    if (!del.dataset.arm) { del.dataset.arm = '1'; del.textContent = 'Click again to delete'; setTimeout(() => { delete del.dataset.arm; del.textContent = 'Delete'; }, 3000); return; }
    delete del.dataset.arm;
    try { const cur = S.items.hosted[drawer.id]; await Store.saveItem('hosted', drawer.id, null, cur ? cur.version : null); drawer.dirty = false; toast('Deleted'); await closeDrawer(); render(); } catch (x) { toast('Could not delete. Try again.'); }
  }

  // ---------- Lyzr-hosted tab ----------
  let hostedMonth = '';
  function renderHosted() {
    const all = hostedAll(), live = all.filter(liveH), shown = hostedView();
    const rows = HR.filter((r) => !F.region.length || hrRegions(r).some((g) => F.region.includes(g)));
    const cellItems = (r, m) => live.filter((x) => x.hr === r.key && x.date.slice(0, 7) === m);
    const need = CFG.hostedPerMonth || 1;
    const covered = rows.reduce((n, r) => n + MONTHS.filter((m) => cellItems(r, m).length >= need).length, 0);
    const today = new Date().toISOString().slice(0, 7);
    if (!hostedMonth) hostedMonth = MONTHS.find((m) => m >= today && rows.some((r) => !cellItems(r, m).length)) || MONTHS.find((m) => rows.some((r) => !cellItems(r, m).length)) || MONTHS[0];
    put($('#hostedSummary'),
      stat(live.length, 'Lyzr-hosted events planned'),
      stat(covered + ' / ' + rows.length * 12, 'region-months covered'),
      stat(rows.length * 12 - covered, 'gaps to fill', () => $('#sugBox').scrollIntoView({ behavior: 'smooth' })),
      stat(live.filter((x) => x.anchor).length, 'side events at conferences'),
      stat(live.filter((x) => x.campaign).length, 'with a campaign ask'));
    // coverage matrix
    put($('#cov'), h('table', { class: 'cov' },
      h('thead', null, h('tr', null, h('th', null, 'Region'), MONTHS.map((m, i) => h('th', { class: m === hostedMonth ? 'sel' : '' }, h('button', { class: 'mbtn', type: 'button', onclick: () => { hostedMonth = m; renderHosted(); $('#sugBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, MON[i]))))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', { class: 'rl' }, r.label, h('span', null, uniq((r.months || []).map((x) => x[1])).slice(0, 3).join(' · '))),
        MONTHS.map((m) => {
          const xs = cellItems(r, m);
          if (xs.length) return h('td', null, h('div', { class: 'cell ok' }, xs.map((x) => h('button', { class: 'hchip', type: 'button', title: x.title + ' · ' + fmtD(x.date) + (x.status ? ' · ' + x.status : ''), onclick: () => openHosted(x.id) }, (FMT_SHORT[x.format] || 'Event') + (x.city ? ' · ' + x.city : '')))));
          const sg = suggestionsFor(m, r)[0];
          return h('td', null, h('div', { class: 'cell gap' }, h('button', { class: 'sug', type: 'button', title: 'Suggested: ' + sg.title + ' (' + fmtD(sg.date) + '). Click to review and add.', onclick: () => addSuggestion(sg, true) },
            h('b', null, '+ ' + (FMT_SHORT[sg.format] || 'Event')), sg.city)));
        }))))));
    // suggestions for the chosen month
    const mi = MONTHS.indexOf(hostedMonth);
    const gaps = rows.filter((r) => !cellItems(r, hostedMonth).length);
    put($('#sugBox'),
      h('div', { class: 'phead' }, h('h3', null, 'Suggestions for ' + MONTH_FULL[mi] + ' 2027'),
        h('div', { class: 'right' }, h('div', { class: 'chips mchips' }, MONTHS.map((m, i) => h('button', { class: 'chip' + (m === hostedMonth ? ' on' : ''), type: 'button', onclick: () => { hostedMonth = m; renderHosted(); } }, MON[i]))))),
      h('div', { class: 'sbody' },
        h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap;gap:8px' },
          h('p', { class: 'muted', style: 'margin:0;font-size:13.5px' }, gaps.length ? gaps.length + ' of ' + rows.length + ' regions have nothing hosted this month. Add a suggestion as it is, or open it to change it first.' : 'Every region has at least one Lyzr-hosted event this month.'),
          gaps.length ? h('button', { class: 'btn sm', type: 'button', onclick: async () => {
            if (!canWrite()) return needWrite();
            try { for (const r of gaps) await Store.saveItem('hosted', newHostedId(), Object.assign((({ kind, ...rest }) => rest)(suggestionsFor(hostedMonth, r)[0]), { stage: 'considering', status: 'Idea', source: 'playbook', going: [], owner: '', notes: suggestionsFor(hostedMonth, r)[0].note || '', createdBy: Store.me, createdAt: new Date().toISOString() }));
              toast(gaps.length + ' suggestions added to the event plan'); render(); } catch (e) { toast(e.message); }
          } }, 'Fill all ' + gaps.length + ' gaps in ' + MON[mi]) : null),
        rows.map((r) => {
          const have = cellItems(r, hostedMonth), sgs = suggestionsFor(hostedMonth, r).filter((sg) => !(have.length && sg.kind === 'playbook'));
          return h('div', { class: 'sreg' }, h('div', { class: 'rgh' }, h('b', null, r.label), have.length ? h('span', { class: 'tag or' }, have.length + ' planned') : h('span', { class: 'tag a' }, 'Gap')),
            h('div', { class: 'sgrid' }, have.map((x) => h('div', { class: 'scard have', tabindex: 0, onclick: () => openHosted(x.id), onkeydown: (k) => { if (k.key === 'Enter') openHosted(x.id); } },
              h('div', { class: 's' }, 'Planned · ' + fmtD(x.date) + ' · ' + (x.status || '')), h('div', { class: 't' }, x.title), h('div', { class: 's' }, (FMT[x.format] || '') + (x.owner ? ' · Owner ' + People.label(x.owner) : '')))),
            sgs.map((sg) => h('div', { class: 'scard' + (sg.kind === 'side' ? ' side' : '') },
              h('div', { class: 's' }, (sg.kind === 'side' ? 'Side event · ' : 'Playbook · ') + fmtD(sg.date) + ' · ' + sg.city),
              h('div', { class: 't' }, sg.title), sg.note ? h('div', { class: 's' }, sg.note) : null,
              h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => addSuggestion(sg, false) }, 'Add to plan'), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => addSuggestion(sg, true) }, 'Edit first'))))));
        })));
    // list
    put($('#hostedList'), tbl(['Date', 'Event', 'Format', 'Region', 'Around', 'Owner', 'Status'], shown.map((x) => h('tr', { class: 'click' + (x.status === 'Dropped' ? ' dim' : ''), onclick: () => openHosted(x.id) },
      h('td', null, fmtD(x.date)), h('td', null, h('b', { style: 'font-weight:500' }, x.title), x.cohost ? h('div', { class: 'muted', style: 'font-size:12px' }, 'With ' + x.cohost) : null), h('td', null, FMT[x.format] || '—'),
      h('td', null, (HRK[x.hr] || {}).label || '—', h('div', { class: 'muted', style: 'font-size:12px' }, x.city || '')), h('td', null, x.anchor && EV.get(x.anchor) ? EV.get(x.anchor).name : '—'),
      h('td', null, People.label(x.owner) || '—'), h('td', null, statusTag(x.status)))), all.length ? 'No Lyzr-hosted events match these filters.' : 'Nothing hosted yet. Click any dashed cell above, or add a suggestion.'));
  }
  function exportHosted() {
    const head = ['date', 'title', 'format', 'region', 'city', 'around_event', 'cohost', 'who_we_invite', 'guests', 'budget', 'venue', 'owner', 'team_going', 'stage', 'status', 'campaign_ask', 'notes', 'added_by'];
    const rows = hostedView().map((x) => [x.date, x.title, FMT[x.format] || x.format, (HRK[x.hr] || {}).label || x.hr, x.city, x.anchor && EV.get(x.anchor) ? EV.get(x.anchor).name : '', x.cohost, x.audience, x.guests, x.budget, x.venue,
      People.label(x.owner), (x.going || []).map((k) => People.label(k)).join('; '), STAGE[x.stage || ''], x.status, x.campaign ? x.campaignGoal || 'yes' : '', x.notes, People.label(x.createdBy)]);
    const text = csv([head, ...rows]);
    download('lyzr-hosted-2027.csv', text, 'text/csv');
  }

  // ---------- Media & newsletters tab ----------
  const PUBS = (D.pubs || []).map((p) => { let re = null; try { re = new RegExp(p.match, 'i'); } catch (e) { re = null; } return Object.assign({}, p, { re }); });
  const pubOf = (e) => PUBS.find((p) => p.re && (p.re.test(e.org || '') || p.re.test(e.host || '')));
  const PUB_REGIONS = ['India', 'Middle East', 'North America', 'Europe & UK', 'APAC', 'Japan', 'ANZ', 'Global'];
  function renderMedia(v) {
    const ids = new Set(v.evs.map((e) => e.id));
    const byPub = new Map(), matched = new Set();
    for (const e of D.events) { const p = pubOf(e); if (!p) continue; matched.add(e.id); if (ids.has(e.id)) { if (!byPub.has(p.name)) byPub.set(p.name, []); byPub.get(p.name).push(e); } }
    for (const arr of byPub.values()) arr.sort((a, b) => a.start.localeCompare(b.start));
    const other = v.evs.filter((e) => /^Publication/.test(e.type) && !matched.has(e.id)).sort((a, b) => a.start.localeCompare(b.start));
    const last = PUBS.map((p) => p.checked).filter(Boolean).sort().pop() || '';
    const next = last ? (() => { const d = new Date(last + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); })() : '';
    const q = lc(F.q);
    const showPub = (p) => (!F.region.length || F.region.includes(p.region) || p.region === 'Global') && (!q || lc(p.name + ' ' + p.hosts).includes(q) || (byPub.get(p.name) || []).length);
    const nEv = [...byPub.values()].reduce((n, a) => n + a.length, 0) + other.length;
    const fmtDay = (s) => s ? (+s.slice(8)) + ' ' + MON[+s.slice(5, 7) - 1] + ' ' + s.slice(0, 4) : '';
    put($('#mediaHead'),
      stat(PUBS.filter(showPub).length, 'media brands that host events'),
      stat(nEv, 'of their 2027 events in view'),
      stat(v.evs.filter((e) => /^Publication/.test(e.type) && accessOf(e) === 'invite').length, 'invite-only rooms'),
      last ? h('span', { class: 'checked' }, 'Last checked ' + fmtDay(last) + ' · next check due ' + fmtDay(next)) : null);
    const evLine = (e) => {
      const iv = interestOf(e.id), p = plan(e.id), acts = planActs(p);
      return h('li', { tabindex: 0, onclick: () => openEvent(e.id), onkeydown: (k) => { if (k.key === 'Enter') openEvent(e.id); } },
        h('span', { class: 'd' }, fmtRange(e.start, e.end)),
        h('span', null, h('span', { class: 'n' }, e.name), h('span', { class: 'x' }, accPill(e), h('span', null, e.city), e.dateStatus !== 'Confirmed' ? h('span', { class: 'est' }, e.dateStatus === 'Projected' ? 'date estimated' : 'month only') : null,
          acts.length ? h('span', { class: 'tag on' }, acts.map((k) => ACT[k]).join(', ')) : iv.yes ? h('span', { class: 'tag g' }, '★ ' + iv.yes + ' interested') : null)));
    };
    put($('#mediaBody'), PUB_REGIONS.map((rg) => {
      const ps = PUBS.filter((p) => p.region === rg && showPub(p));
      if (!ps.length) return null;
      return h('section', { class: 'mreg' }, h('h2', null, rg),
        h('div', { class: 'pgrid' }, ps.map((p) => {
          const evs = byPub.get(p.name) || [], u = safeUrl(p.url);
          return h('div', { class: 'pc media' }, h('div', { class: 'muted', style: 'font-size:12.5px' }, p.kind), h('h3', null, p.name),
            h('p', { class: 'hosts' }, h('span', { class: 'muted' }, 'Runs: '), p.hosts),
            u ? h('a', { href: u, target: '_blank', rel: 'noopener', style: 'font-size:13px' }, 'Their events page ↗') : null,
            evs.length ? h('ul', { class: 'mlist' }, evs.map(evLine)) : h('p', { class: 'muted', style: 'font-size:13px;margin:10px 0 0' }, 'No 2027 event of theirs in view yet. Check their page this month.'));
        })));
    }), other.length ? h('section', { class: 'mreg' }, h('h2', null, 'Other publication events'), h('div', { class: 'pc media' }, h('ul', { class: 'mlist', style: 'border-top:0;margin-top:0' }, other.map(evLine)))) : null);
    renderTips();
  }
  function renderTips() {
    const tips = Object.values(S.items.media).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const ro = !canWrite();
    const t = { publication: h('input', { class: 'inp', placeholder: 'Publication or newsletter, e.g. Mint' }), event: h('input', { class: 'inp', placeholder: 'Event, e.g. Mint Digital Innovation Summit' }),
      region: selectOf(PUB_REGIONS, '', 'Region'), date: h('input', { class: 'inp', type: 'date', min: '2027-01-01', max: '2027-12-31' }), url: h('input', { class: 'inp', placeholder: 'https://…' }), note: h('input', { class: 'inp', placeholder: 'Why it matters, who attends, how to get in' }) };
    const add = h('button', { class: 'btn sm', type: 'button', disabled: ro || null, onclick: async () => {
      const item = Object.fromEntries(Object.entries(t).map(([k, el]) => [k, el.value.trim()]));
      if (!item.publication && !item.event) { toast('Add the publication or the event name'); return; }
      if (item.url && !/^https:\/\//.test(item.url)) { toast('Links must start with https://'); return; }
      try { await Store.saveItem('media', 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), Object.assign(item, { createdBy: Store.me, createdAt: new Date().toISOString() })); toast('Tip added. It goes into the next monthly refresh.'); render(); }
      catch (e) { toast('Could not save. Try again.'); }
    } }, 'Add tip');
    put($('#tips'), h('div', { class: 'phead' }, h('h3', null, 'Found one we are missing?'), h('span', { class: 'muted', style: 'font-size:13px' }, 'Team tips are folded into the data at the next monthly check')),
      h('div', { class: 'sbody' }, ro ? h('p', { class: 'muted', style: 'margin:0 0 10px' }, 'You can read tips but not add them.') : h('div', { class: 'tipform' }, t.publication, t.event, t.region, t.date, t.url, t.note, add),
        tips.length ? h('ul', { class: 'mlist' }, tips.map((x) => { const u = safeUrl(x.url);
          return h('li', { class: 'tip' }, h('span', { class: 'd' }, x.date ? fmtD(x.date) : 'no date'),
            h('span', null, h('span', { class: 'n' }, [x.publication, x.event].filter(Boolean).join(' · ')), h('span', { class: 'x' }, x.region ? h('span', null, x.region) : null, x.note ? h('span', null, x.note) : null,
              u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, 'link ↗') : null, h('span', null, 'by ' + (People.label(x.createdBy) || 'someone') + ', ' + ago(x.createdAt)),
              !ro && x.createdBy === Store.me ? h('button', { class: 'link', type: 'button', onclick: async () => { try { await Store.saveItem('media', x.id, null, x.version); render(); } catch (e) { toast(e.message); } } }, 'Remove') : null)));
        })) : h('p', { class: 'muted', style: 'margin:10px 0 0;font-size:13.5px' }, 'No tips yet.')));
  }

  // ---------- drawer: partner ----------
  function renderPartnerDrawer() {
    const a = AC.get(drawer.id); if (!a) return;
    drawerTabs([]);
    put($('#dHead'), h('div', null, h('h2', { id: 'dTitle' }, a.name), h('div', { class: 'meta' }, tierLabel(a.tier), h('span', { class: 'dotsep' }), a.segment, h('span', { class: 'dotsep' }), 'Lyzr owner: ' + a.owner)));
    const ls = (LBA.get(a.id) || []).slice().sort((x, y) => EV.get(x.e).start.localeCompare(EV.get(y.e).start));
    put($('#dBody'),
      h('div', { class: 'box' }, h('div', { class: 'facts' },
        h('span', null, 'HQ ', h('b', null, a.hq)), h('span', null, 'Revenue ≈ ', h('b', null, a.revenue == null ? '—' : '$' + a.revenue + 'B')),
        h('span', null, 'Employees ≈ ', h('b', null, a.employees == null ? '—' : a.employees.toLocaleString('en-US'))), h('span', null, 'From ', h('b', null, a.source))),
        a.note ? h('p', { class: 'muted', style: 'margin:8px 0 0' }, a.note) : null,
        h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { F = Object.assign(BLANK(), { partner: a.name }); closeDrawer(); setTab('timeline'); changed(); } }, 'Show only ' + a.name + "'s events on the timeline"))),
      h('div', { class: 'box' }, h('h3', null, '2027 events', h('span', { class: 'muted' }, ls.length + ' mapped · ★ suggested pick')),
        ls.length ? h('div', { class: 'scroll' }, h('table', null,
          h('thead', null, h('tr', null, ['When', 'Event', 'Their role', 'Score', 'Our plan'].map((t) => h('th', null, t)))),
          h('tbody', null, ls.map((l) => { const e = EV.get(l.e), p = plan(e.id);
            return h('tr', { class: 'click', onclick: () => openEvent(e.id) },
              h('td', null, (l.pick ? '★ ' : '') + fmtRange(e.start, e.end)), h('td', null, e.name, h('div', { class: 'muted', style: 'font-size:12px' }, e.city + ' · ' + ACCESS_LABEL[accessOf(e)])),
              h('td', null, l.role), h('td', null, h('span', { class: 'bd b-' + l.band }), String(l.score)), h('td', null, planActs(p).map((k) => ACT[k]).join(', ') || STAGE[p.status || ''])); }))))
          : h('p', { class: 'muted' }, 'No 2027 events mapped yet.')));
    $('#dFoot').hidden = true;
  }

  // ---------- team plan ----------
  function tbl(head, rows, empty) {
    if (!rows.length) return h('p', { class: 'muted', style: 'padding:14px 16px;margin:0' }, empty);
    return h('table', null, h('thead', null, h('tr', null, head.map((t) => h('th', null, t)))), h('tbody', null, rows));
  }
  const pl = (keys) => (keys || []).map((k) => People.label(k)).join(', ');
  function renderPlan(v) {
    const P = v.evs.map((e) => ({ e, p: plan(e.id) })).sort((a, b) => a.e.start.localeCompare(b.e.start));
    const HS = hostedView();
    const cnt = (k) => P.filter((x) => planActs(x.p).includes(k)).length;
    put($('#planSummary'), h('button', { class: 'stat or', type: 'button', onclick: () => setTab('hosted') }, h('b', null, String(HS.filter(liveH).length)), 'Lyzr-hosted'),
      stat(P.filter((x) => x.p.status).length, 'reviewed'), stat(P.filter((x) => ['going', 'booked'].includes(x.p.status)).length, 'going / booked'),
      stat(cnt('attend'), 'just attend'), stat(cnt('sponsor'), 'sponsorships'), stat(cnt('booth'), 'booths'), stat(cnt('speaker') + cnt('panel'), 'speaker / panel'), stat(cnt('side'), 'side events'), stat(cnt('campaign'), 'campaign asks'));
    put($('#stageBoard'), STAGES.filter((s) => s.key).map((s) => {
      const items = P.filter((x) => (x.p.status || '') === s.key).map((x) => ({ d: x.e.start, x, hosted: false }))
        .concat(HS.filter((x) => (x.stage || 'considering') === s.key).map((x) => ({ d: x.date, x, hosted: true }))).sort((a, b) => a.d.localeCompare(b.d));
      return h('div', { class: 'col' }, h('div', { class: 'colh' }, h('span', null, h('span', { class: 'sdot ' + s.key }), s.label), h('span', null, String(items.length))),
        items.map((it) => {
          if (it.hosted) {
            const x = it.x;
            return h('div', { class: 'card hosted' + (x.status === 'Dropped' ? ' dim' : ''), tabindex: 0, onclick: () => openHosted(x.id), onkeydown: (k) => { if (k.key === 'Enter') openHosted(x.id); } },
              h('div', { class: 'k' }, 'Lyzr-hosted'), h('div', { class: 't' }, x.title), h('div', { class: 's' }, fmtD(x.date) + ' · ' + (x.city || '') + (FMT[x.format] ? ' · ' + FMT[x.format] : '')),
              h('div', { class: 's' }, (x.owner ? 'Owner: ' + People.label(x.owner) : 'No owner') + ((x.going || []).length ? ' · ' + x.going.length + ' going' : '') + (x.status ? ' · ' + x.status : '')));
          }
          const { e, p } = it.x;
          return h('div', { class: 'card', tabindex: 0, onclick: () => openEvent(e.id), onkeydown: (k) => { if (k.key === 'Enter') openEvent(e.id); } },
            h('div', { class: 't' }, e.name), h('div', { class: 's' }, fmtRange(e.start, e.end) + ' · ' + e.city),
            planActs(p).length ? h('div', { style: 'margin-top:5px' }, planActs(p).map((k) => h('span', { class: 'tag on' }, ACT[k]))) : null,
            h('div', { class: 's' }, (p.owner ? 'Owner: ' + People.label(p.owner) : 'No owner') + ((p.going || []).length ? ' · ' + p.going.length + ' going' : '')));
        }),
        items.length ? null : h('p', { class: 'muted', style: 'margin:4px 2px;font-size:13px' }, 'Nothing here yet'));
    }));
    put($('#planHosted'), tbl(['Date', 'Lyzr-hosted event', 'Format', 'Around', 'Owner', 'Going', 'Status'], HS.map((x) => h('tr', { class: 'click' + (x.status === 'Dropped' ? ' dim' : ''), onclick: () => openHosted(x.id) },
      h('td', null, fmtD(x.date)), h('td', null, h('b', { style: 'font-weight:500' }, x.title), h('div', { class: 'muted', style: 'font-size:12px' }, ((HRK[x.hr] || {}).label || '') + (x.cohost ? ' · with ' + x.cohost : ''))),
      h('td', null, FMT[x.format] || '—'), h('td', null, x.anchor && EV.get(x.anchor) ? EV.get(x.anchor).name : '—'), h('td', null, People.label(x.owner) || '—'), h('td', null, pl(x.going) || '—'), h('td', null, statusTag(x.status)))),
      'Nothing hosted yet. The Lyzr-hosted tab suggests one per region per month.'));
    const row = (e, cells) => h('tr', { class: 'click', onclick: () => openEvent(e.id) }, h('td', null, h('b', { style: 'font-weight:500' }, e.name), h('div', { class: 'muted', style: 'font-size:12px' }, fmtRange(e.start, e.end) + ' · ' + e.city)), cells.map((c) => h('td', null, c || '—')));
    const tagS = (s) => s ? h('span', { class: 'tag' + (/Live|Done|Confirmed|Signed|Paid|Approved|Venue/.test(s) ? ' g' : /Requested|Applied|Planning|Negotiating|Quote|Invited/.test(s) ? ' a' : '') }, s) : null;
    put($('#campList'), tbl(['Event', 'The ask', 'Channels', 'Starts', 'Owner', 'Status'], P.filter((x) => planActs(x.p).includes('campaign')).map(({ e, p }) => { const c = p.campaign || {}; return row(e, [c.goal, (c.channels || []).join(', '), c.start ? fmtD(c.start) : '', People.label(c.owner), tagS(c.status)]); }), 'No campaign asks yet. Tick "Marketing campaign" on any event.'));
    const spk = [];
    for (const { e, p } of P) {
      const a = planActs(p);
      if (a.includes('speaker')) { const s = p.speaker || {}; spk.push(row(e, [s.format || 'Talk', pl(Array.isArray(s.who) ? s.who : s.who ? [s.who] : []), s.topic, tagS(s.status)])); }
      if (a.includes('panel')) { const s = p.panel || {}; spk.push(row(e, ['Panel', pl(s.who), s.topic, tagS(s.status)])); }
    }
    put($('#speakList'), tbl(['Event', 'Format', 'Who', 'Topic', 'Status'], spk, 'No speaker or panel slots yet.'));
    put($('#sponList'), tbl(['Event', 'What', 'Package', 'Budget', 'Status'], P.filter((x) => planActs(x.p).some((k) => k === 'sponsor' || k === 'booth')).map(({ e, p }) => { const s = p.sponsor || {}, a = planActs(p); return row(e, [[a.includes('sponsor') ? 'Sponsor' : '', a.includes('booth') ? 'Booth' : ''].filter(Boolean).join(' + '), s.level || (p.booth || {}).size, s.budget, tagS(s.status)]); }), 'No sponsorships or booths yet.'));
    put($('#sideList'), tbl(['Event', 'Format', 'What', 'Date', 'Co-host', 'Status'], P.filter((x) => planActs(x.p).includes('side')).map(({ e, p }) => { const s = p.side || {}; return row(e, [s.format, s.what, s.date ? fmtD(s.date) : '', s.cohost, tagS(s.status)]); }), 'No side events yet.'));
    const ppl = allPeopleKeys();
    const prow = ppl.map((k) => {
      const go = P.filter((x) => x.p.going.includes(k)).map((x) => x.e.name).concat(HS.filter((x) => (x.going || []).includes(k)).map((x) => x.title));
      const own = P.filter((x) => x.p.owner === k).map((x) => x.e.name).concat(HS.filter((x) => x.owner === k).map((x) => x.title));
      const sp2 = P.filter((x) => { const w = (x.p.speaker || {}).who, w2 = (x.p.panel || {}).who || []; return (Array.isArray(w) ? w.includes(k) : w === k) || w2.includes(k); }).map((x) => x.e.name);
      if (!go.length && !own.length && !sp2.length) return null;
      return h('tr', null, h('td', null, h('span', { class: 'pp' }, People.av(k), People.label(k))), h('td', null, go.join(', ') || '—'), h('td', null, own.join(', ') || '—'), h('td', null, sp2.join(', ') || '—'));
    }).filter(Boolean);
    put($('#peopleList'), tbl(['Person', 'Going to', 'Owns', 'Speaking at'], prow, 'Nobody is assigned yet.'));
    // objectives: why we go to each event and what we expect
    put($('#objList'), tbl(['Event', 'Objective', 'Expected outcome', 'Owner', 'Going'], P.filter((x) => x.p.objective || x.p.outcome || x.p.going.length || x.p.owner).map(({ e, p }) =>
      row(e, [p.objective, p.outcome, p.owner ? People.label(p.owner) : '', p.going.length ? avStack(p.going, 5) : ''])).concat(HS.filter((x) => x.objective).map((x) =>
      h('tr', { class: 'click', onclick: () => openHosted(x.id) }, h('td', null, h('b', { style: 'font-weight:500' }, x.title), h('div', { class: 'muted', style: 'font-size:12px' }, fmtD(x.date) + ' · Lyzr-hosted')), h('td', null, x.objective), h('td', null, '—'), h('td', null, People.label(x.owner) || '—'), h('td', null, (x.going || []).length ? avStack(x.going, 5) : '—')))),
      'No objectives yet. Open an event and fill in "Objective / goal" on its Overview.'));
    renderLogFeed($('#logList'), [...S.log.values()].sort((a, b) => b.id - a.id).slice(0, 80));
    const fi = h('input', { type: 'file', accept: 'application/json', style: 'display:none' });
    fi.addEventListener('change', async () => {
      const file = fi.files[0]; if (!file) return;
      try { const r = await Api.write('import', { state: JSON.parse(await file.text()) }); toast('Imported ' + r.plans + ' plans' + (r.unmatched.length ? '. Not matched: ' + r.unmatched.join(', ') : '')); await Store.poll(); render(); }
      catch (x) { toast(x.message || 'That file is not a planner backup'); }
      fi.value = '';
    });
    put($('#backupBtns'), h('button', { class: 'btn ghost sm', type: 'button', onclick: exportAll }, 'Export everything'),
      People.isOwner(Store.me) ? [fi, h('button', { class: 'btn ghost sm', type: 'button', title: 'Bring in a backup from the old planner (owners only)', onclick: () => fi.click() }, 'Import old backup')] : null);
  }
  // A list of changes: who did what, on which event, with undo where it can be undone.
  function renderLogFeed(el, ls) {
    put(el, h('ul', { class: 'log' }, ls.map((l) => {
      const name = l.event_id ? eventName(l.event_id) : '';
      const undoable = ['plan', 'take', 'item'].includes(l.kind) && !l.undone_at && !/^undid/.test(l.what);
      return h('li', { class: l.undone_at ? 'undone' : '' }, h('b', null, People.label(l.actor) || 'Someone'), ' ', l.kind === 'plan' ? 'changed ' + (FIELD_LABEL[l.target] || l.target) : l.what.replace('someone', People.label(l.target)),
        name && l.event_id ? [' on ', h('a', { href: '#event/' + l.event_id, onclick: (x) => { x.preventDefault(); openEvent(l.event_id); } }, name)] : '',
        h('span', { class: 'muted' }, ' · ' + ago(l.at) + (l.undone_at ? ' · undone' : '')),
        undoable ? h('button', { class: 'link', type: 'button', onclick: async () => { try { await Store.undo(l.id); toast('Undone'); render(); } catch (x) { toast(x.message); } } }, 'Undo') : null);
    }), ls.length ? null : h('li', { class: 'muted' }, 'No changes yet.')));
  }
  async function exportAll() {
    try {
      const headers = Auth.dev ? { 'X-Dev-User': Auth.dev } : { Authorization: 'Bearer ' + await Auth.token() };
      const r = await fetch(API + 'export', { headers, cache: 'no-store' });
      if (!r.ok) throw new Error('Export failed (' + r.status + ')');
      download('partner-events-2027-' + new Date().toISOString().slice(0, 10) + '.json', await r.text(), 'application/json');
    } catch (x) { toast(x.message); }
  }

  // ---------- partners ----------
  function renderPartners(v) {
    const ids = new Set(v.evs.map((e) => e.id));
    let rows = D.accounts.map((a) => {
      const ls = (LBA.get(a.id) || []).filter((l) => ids.has(l.e) && (!linkFilterOn() || linkPass(l, v.pids)));
      return { a, ls, planned: ls.filter((l) => { const s = plan(l.e).status; return s && s !== 'skipped'; }).length, best: ls.reduce((m, l) => Math.max(m, l.score), 0) };
    });
    if (!isBlank()) rows = rows.filter((x) => x.ls.length);
    const sorters = {
      tier: (x, y) => tierN(x.a.tier) - tierN(y.a.tier) || (y.a.revenue || 0) - (x.a.revenue || 0),
      revenue: (x, y) => (y.a.revenue || 0) - (x.a.revenue || 0), employees: (x, y) => (y.a.employees || 0) - (x.a.employees || 0),
      events: (x, y) => y.ls.length - x.ls.length, planned: (x, y) => y.planned - x.planned || y.ls.length - x.ls.length
    };
    rows.sort(sorters[acSort] || sorters.tier);
    put($('#acSummary'), stat(rows.length, 'partners'));
    put($('#acGrid'), rows.length ? rows.map((x) => h('div', { class: 'pc', tabindex: 0, onclick: () => openPartner(x.a.id), onkeydown: (k) => { if (k.key === 'Enter') openPartner(x.a.id); } },
      h('div', { class: 'muted', style: 'font-size:12.5px' }, tierLabel(x.a.tier) + ' · ' + x.a.hq), h('h3', null, x.a.name),
      h('div', { class: 'muted', style: 'font-size:13px;margin-top:2px' }, 'Lyzr owner: ' + x.a.owner),
      h('div', { class: 'k' }, h('span', null, h('b', null, String(x.ls.length)), '2027 events'), h('span', null, h('b', null, String(x.planned)), 'we plan'), h('span', null, h('b', null, x.best ? String(x.best) : '—'), 'best score'),
        h('span', null, h('b', null, x.a.revenue == null ? '—' : '$' + x.a.revenue + 'B'), 'revenue ≈'))))
      : h('div', { class: 'empty' }, 'No partners match these filters.'));
  }

  // ---------- guide ----------
  function renderGuide() {
    const sec2 = (t, ...kids) => [h('h2', null, t), ...kids];
    put($('#sec-guide'),
      sec2('What this is', h('p', null, 'One place for every partner event Lyzr might go to in 2027: ' + D.events.length + ' events where our GSIs, SIs, consultancies, hyperscalers, analysts and publications will be, plus the events we host ourselves. Everyone at Lyzr signs in with their Microsoft account, sees the same plan, and can change it. Every change is kept in History and can be undone.')),
      sec2('Your space', h('p', null, h('b', null, 'My space'), ' opens first: what needs your attention, the events you are going to (with the objective and what you will do there), the ones you are interested in or asked to go to, and a button to add them all to your Outlook calendar.')),
      sec2('How an event gets decided', h('ol', null,
        h('li', null, h('b', null, 'Anyone weighs in. '), 'Open an event. Under "Your take", mark ★ Interested, Maybe or Not for us, pick what you think we should do there (attend, 1:1 meetings, sponsor, booth, speaker, panel, side event, campaign) and add a short note. Each person has their own take, so the event shows the whole team\'s view: "4 interested · Booth 3 · Speaker 1".'),
        h('li', null, h('b', null, 'Ask to go, or sign up. '), '"Ask to go" tells the main owners (Anju, Ankita, Rohit and Kailash). They, or anyone, can approve it. "Sign me up" adds you straight away.'),
        h('li', null, h('b', null, 'Set the goal. '), 'On the Overview: the objective (why we go), the expected outcome (what success looks like), a description, the stage and the event owner. Notes on the objective go in Notes & discussion.'),
        h('li', null, h('b', null, 'Plan it. '), 'The Plan tab holds the agreed plan: what we will do and the details for each (sponsor package, booth staff, speakers, side event, campaign ask). Teammates\' suggestions show as ★ on each option.'),
        h('li', null, h('b', null, 'Who does what. '), 'Under "Who\'s going", each person has a role and a line for what they will do there. They are notified when they are added.'))),
      sec2('Notifications', h('p', null, 'The bell shows what changed for you: you were assigned or made owner, someone mentioned you with @, your request was approved, or the objective or stage of one of your events changed. Owners also hear when someone asks to go or shows interest.')),
      sec2('When two people edit at once', h('p', null, 'Saving only sends the fields you changed. If someone else changed the same field while you were editing, nothing is overwritten: you see both versions and choose. The page refreshes every ' + (CFG.pollSeconds || 20) + ' seconds.')),
      sec2('Lyzr-hosted events (orange)', h('p', null, 'Besides going to other people\'s events, we host our own: at least one every month in every region. The Lyzr-hosted tab shows a region × month grid with suggestions for each gap (sunset sails, closed-door roundtables, CXO dinners, iftar majlis evenings) and side-event ideas at the biggest conferences that month.')),
      sec2('Adding an event', h('p', null, 'Not in the list? Press "+ Add event" on All events. It joins the timeline, filters and exports like any other.')),
      sec2('Possibility score (0–100)', h('p', null, 'For each partner at each event: 60% how likely the partner is to be there plus 40% how easily Lyzr can get in. High is 75+, Medium 58–74, Low under 58. "Estimated" dates are projected from the 2026 edition; re-check before booking. Researched 10–17 December 2026.')));
  }

  // ---------- export ----------
  function csv(rows) {
    const esc = (x) => { const s = String(x == null ? '' : x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return rows.map((r) => r.map(esc).join(',')).join('\n');
  }
  function download(name, text, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob(['\uFEFF' + text], { type })), download: name });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { toast('Copy was blocked by the browser.'); }
  }
  const HEAD = ['event_id', 'start', 'end', 'date_status', 'event', 'host', 'type', 'industry', 'region', 'city', 'access', 'url', 'partners_there', 'best_score', 'could_do',
    'access_group', 'stage', 'owner', 'going', 'activities', 'sponsor_package', 'sponsor_budget', 'sponsor_status', 'booth', 'booth_staff', 'speaker_format', 'speakers', 'talk_topic', 'speaker_status', 'cfp_deadline', 'panellists', 'panel_topic', 'panel_status',
    'side_event', 'side_format', 'side_date', 'side_venue', 'side_cohost', 'side_status', 'campaign_ask', 'campaign_channels', 'campaign_start', 'campaign_budget', 'campaign_assets', 'campaign_owner', 'campaign_status',
    'partners_to_work_with', 'interested', 'maybe', 'not_for_us', 'notes', 'last_changed_by', 'last_changed_at'];
  function planRow(e) {
    const p = plan(e.id), vs = votes(e.id), s = p.sponsor || {}, b = p.booth || {}, sp = p.speaker || {}, pn = p.panel || {}, sd = p.side || {}, c = p.campaign || {};
    const who = (v) => Object.keys(vs).filter((k) => vs[k].v === v).map((k) => People.label(k)).join('; ');
    return [e.id, e.start, e.end, e.dateStatus, e.name, e.host || e.org, e.type, e.industry, e.region, e.city, e.access, e.url,
      (LBE.get(e.id) || []).map((l) => AC.get(l.a).name).join('; '), e.best || '', e.possible.map((k) => ACT[k]).join('; '),
      ACCESS_LABEL[accessOf(e)], STAGE[p.status || ''], People.label(p.owner), (p.going || []).map((k) => People.label(k)).join('; '), planActs(p).map((k) => ACT[k]).join('; '),
      s.level, s.budget, s.status, b.size, (b.staff || []).map((k) => People.label(k)).join('; '), sp.format, (Array.isArray(sp.who) ? sp.who : sp.who ? [sp.who] : []).map((k) => People.label(k)).join('; '), sp.topic, sp.status, sp.deadline, (pn.who || []).map((k) => People.label(k)).join('; '), pn.topic, pn.status,
      sd.what, sd.format, sd.date, sd.venue, sd.cohost, sd.status, c.goal || c.name, (c.channels || []).join('; '), c.start, c.budget, c.assets, People.label(c.owner), c.status,
      (p.partners || []).join('; '), who('yes'), who('maybe'), who('no'), p.notes, People.label(p.updatedBy), p.updatedAt];
  }
  function exportRows(evs, name) {
    const text = csv([HEAD, ...evs.map(planRow)]);
    download(name, text, 'text/csv');
  }

  // ---------- sign-in screen + header ----------
  function showSignIn(msg) {
    $('#signin').hidden = false;
    $('#signinMsg').textContent = msg || 'Use your Lyzr Microsoft account.';
    $('#signinBtn').hidden = false; $('#signinBtn').disabled = false;
    $$('[data-signin]').forEach((b) => { b.hidden = false; });
    // When sign-in did not complete, what happened, for whoever has to fix it.
    let d = $('#signinDetails');
    if (!d) { d = h('details', { id: 'signinDetails', class: 'sdetails' }); $('#signinMsg').after(d); }
    put(d, h('summary', null, 'Details for support'), h('pre', { class: 'slog' }, ['page: ' + location.href, 'time: ' + new Date().toISOString(), 'browser: ' + navigator.userAgent].concat(msalLog.lines).join('\n')),
      h('button', { class: 'link', type: 'button', onclick: () => copyText($('#signinDetails pre').textContent, 'Copied. Paste it to Kailash.') }, 'Copy details'));
    d.hidden = !msg;
  }
  // Microsoft sent an answer, but this tab had no sign-in in progress (a new tab, cleared storage).
  // Try once more by itself; the second time, ask the person to click.
  async function lostSignIn() {
    history.replaceState(null, '', location.pathname + location.search);
    const last = +(lsGet(LS_RETRY) || 0);
    if (Date.now() - last > 120000) {
      lsSet(LS_RETRY, String(Date.now()));
      $('#signinMsg').textContent = 'Microsoft signed you in, but this tab lost track of it. Trying once more…';
      try { await Auth.signIn(); return; } catch (e) { showSignIn(signInError(e)); return; }
    }
    showSignIn('Microsoft signed you in, but this browser did not keep the sign-in state. Click Sign in once more.');
  }
  // Turn an MSAL error into something a person can act on.
  function signInError(e) {
    const code = String((e && e.errorCode) || ''), msg = String((e && (e.errorMessage || e.message)) || e || '');
    const aad = (msg.match(/AADSTS\d+/) || [''])[0];
    if (aad === 'AADSTS50011') return 'Microsoft does not know this page yet (AADSTS50011). An Entra admin needs to add ' + location.origin + BASE + ' as a single-page-app redirect URI on the "Lyzr MS UI" app.';
    if (aad === 'AADSTS50020') return 'That account is not in the Lyzr Microsoft directory. Sign in with your @lyzr.com account.';
    if (aad === 'AADSTS65001' || /consent/i.test(msg)) return 'Your organisation needs to approve this app first: an Entra admin can grant consent for "Lyzr MS UI".';
    if (code === 'user_cancelled' || /AADSTS65004/.test(msg)) return 'Sign-in was cancelled. Try again.';
    if (code === 'interaction_in_progress') return 'A previous sign-in got stuck. Click Sign in again.';
    if (code === 'no_cached_authority_error' || code === 'state_not_found' || /state_mismatch|hash_does_not_contain/.test(code)) return 'That sign-in link was stale. Click Sign in to start again.';
    return 'Sign-in failed' + (aad ? ' (' + aad + ')' : code ? ' (' + code + ')' : '') + ': ' + msg.split(/\n|Trace ID/)[0].slice(0, 220);
  }
  // The public landing page: the charter in numbers, from the research data.
  function renderLanding() {
    $('#lsEvents').textContent = String(D.events.length);
    $('#lsPartners').textContent = String(D.accounts.length);
    $('#lsRegions').textContent = String(uniq(D.events.map((e) => e.region)).length);
    const per = MONTHS.map((m) => D.events.filter((e) => e.month === m).length), max = Math.max(1, ...per);
    put($('#lsMonths'), per.map((n, i) => h('div', { class: 'lm', title: MONTH_FULL[i] + ': ' + n + ' events' }, h('i', { style: 'height:' + Math.max(6, Math.round(100 * n / max)) + '%' }), h('span', null, MON[i][0]))));
  }
  function renderSync() {
    const s = $('#sync');
    const set = (cls, txt, title) => { s.className = 'sync ' + cls; s.textContent = txt; s.title = title || ''; };
    if (!S.ready) set('', 'Connecting…');
    else if (Api.pending) set('busy', 'Saving…', 'Your change is on its way.');
    else if (Api.offline) set('local', 'Offline · retrying', 'Could not reach the server. Changes you make now will not save until you are back online.');
    else if (Api.lastError) set('err', 'Last change not saved', Api.lastError);
    else set('ok', 'All changes saved', 'Everyone sees the same plan. It refreshes every ' + (CFG.pollSeconds || 20) + ' seconds.');
    if (!S.me) return;
    const a = People.av(Store.me); a.id = 'meAv'; $('#meAv').replaceWith(a);
    $('#meName').textContent = People.first(Store.me);
    const nReq = allRequests().length;
    $('#reqN').textContent = String(nReq); $('#reqN').hidden = !nReq;
  }
  const unreadList = () => [...S.notifs.values()].filter((n) => !n.read_at).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  function renderBell() {
    const n = unreadList().length;
    $('#bellN').textContent = n > 9 ? '9+' : String(n); $('#bellN').hidden = !n;
    $('#bellBtn').setAttribute('aria-label', n ? n + ' new notifications' : 'Notifications');
    if (!$('#npanel').hidden) fillBell();
  }
  const NOTE_ICON = { assigned: '＋', approved: '✓', declined: '✕', unassigned: '−', owner: '★', owner_removed: '★', mention: '@', comment: '✎', request: '?', interest: '★', plan: '◆', task: '✎' };
  function fillBell() {
    const all = [...S.notifs.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 60);
    put($('#npanel'), h('div', { class: 'nph' }, h('b', null, 'Notifications'), unreadList().length ? h('button', { class: 'link', type: 'button', onclick: () => Store.readNotifs('all') }, 'Mark all read') : null),
      all.length ? h('ul', { class: 'nlist' }, all.map((n) => h('li', { class: n.read_at ? '' : 'unread', tabindex: 0, onclick: () => { closeBell(); if (!n.read_at) Store.readNotifs([n.id]); if (n.event_id) openEvent(n.event_id, n.kind === 'mention' || n.kind === 'comment' ? 'notes' : 'overview'); },
        onkeydown: (k) => { if (k.key === 'Enter') k.currentTarget.click(); } },
        h('span', { class: 'ni' }, NOTE_ICON[n.kind] || '•'), h('div', null, h('div', null, h('b', null, People.label(n.actor)), ' ', n.text), h('div', { class: 'muted', style: 'font-size:12px' }, ago(n.created_at))))))
        : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, 'Nothing yet. You will hear here when you are assigned, mentioned or your request is answered.'));
  }
  function openBell() { closeMenu(); fillBell(); $('#npanel').hidden = false; }
  function closeBell() { $('#npanel').hidden = true; }
  function openMenu() {
    closeBell();
    const me = S.people.get(Store.me) || {};
    put($('#meMenu'), h('div', { class: 'mh' }, People.av(Store.me, 36), h('div', null, h('b', null, People.label(Store.me)), h('div', { class: 'muted', style: 'font-size:12px' }, Store.me + (me.is_owner ? ' · main owner' : '')))),
      h('button', { type: 'button', onclick: () => { closeMenu(); setTab('me'); } }, 'My space'),
      h('button', { type: 'button', onclick: () => { closeMenu(); copyText(personalLink(Store.me), 'Your personal link is copied'); } }, 'Copy my personal link'),
      h('button', { type: 'button', onclick: () => { closeMenu(); downloadIcs(myEventIds(), 'my-partner-events-2027'); } }, 'Add my events to Outlook (.ics)'),
      h('button', { type: 'button', onclick: () => { closeMenu(); exportAll(); } }, 'Export everything (JSON)'),
      h('button', { type: 'button', onclick: () => { closeMenu(); setTab('guide'); } }, 'How it works'),
      h('button', { type: 'button', class: 'so', onclick: () => Auth.signOut() }, 'Sign out'));
    $('#meMenu').hidden = false;
  }
  function closeMenu() { $('#meMenu').hidden = true; }
  const personalLink = (email) => location.origin + BASE + '?u=' + encodeURIComponent(String(email).split('@')[0]);
  function changedRemote() {
    render();
    if (drawer.kind && !drawer.dirty) reDrawerKeep();
  }

  // ---------- my space ----------
  const daysTo = (d) => Math.round((new Date(d + 'T00:00:00Z') - new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 864e5);
  const whenChip = (d) => { const n = daysTo(d); return n < 0 ? 'done' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 60 ? 'in ' + n + ' days' : 'in ' + Math.round(n / 30) + ' months'; };
  function myEventIds(k = Store.me) {
    return D.events.filter((e) => goingOf(e.id).includes(k) || plan(e.id).owner === k).map((e) => e.id).concat(hostedAll().filter((x) => x.owner === k || (x.going || []).includes(k)).map((x) => x.id));
  }
  function evCard(id, k = Store.me) {
    const e = EV.get(id), x = !e && S.items.hosted[id];
    if (!e && !x) return null;
    const start = e ? e.start : x.date, p = e ? plan(id) : x, t = (S.takes[id] || {})[k];
    const roleTxt = p.owner === k ? 'Owner' + (t && t.status === 'assigned' ? ' · ' + (ROLE[t.role] || 'attendee') : '') : t && t.status === 'assigned' ? ROLE[t.role] || 'Attendee' : (x && (x.going || []).includes(k)) ? 'Going' : '';
    return h('div', { class: 'ecard' + (x ? ' hosted' : ''), tabindex: 0, onclick: () => (e ? openEvent(id, 'overview') : openHosted(id)), onkeydown: (ev) => { if (ev.key === 'Enter') ev.currentTarget.click(); } },
      h('div', { class: 'ed' }, h('b', null, String(+start.slice(8))), h('span', null, MON[+start.slice(5, 7) - 1])),
      h('div', { class: 'eb' },
        h('div', { class: 'et' }, e ? e.name : x.title, unreadFor(id) ? h('span', { class: 'udot in' }) : null),
        h('div', { class: 'es' }, [e ? fmtRange(e.start, e.end) : fmtD(x.date), e ? e.city : x.city, x ? 'Lyzr-hosted' : e.type].filter(Boolean).join(' · ')),
        p.objective ? h('div', { class: 'eo' }, h('span', { class: 'muted' }, 'Goal: '), p.objective) : h('div', { class: 'eo muted' }, 'No objective yet'),
        t && t.task ? h('div', { class: 'eo' }, h('span', { class: 'muted' }, k === Store.me ? "You'll: " : 'Will: '), t.task) : null,
        h('div', { class: 'ef' }, roleTxt ? h('span', { class: 'tag on' }, roleTxt) : null, h('span', { class: 'tag' }, whenChip(start)), e && goingOf(id).length ? avStack(goingOf(id), 5) : null)));
  }
  function popularIds() {
    return D.events.filter((e) => !involved(e.id) && daysTo(e.end) >= 0).map((e) => ({ e, n: interestOf(e.id).yes })).filter((x) => x.n).sort((a, b) => b.n - a.n || a.e.start.localeCompare(b.e.start)).slice(0, 6).map((x) => x.e);
  }
  function renderMe() {
    const me = Store.me; if (!me) return;
    const hr = new Date().getHours();
    const mine = myEventIds().map((id) => ({ id, d: EV.get(id) ? EV.get(id).start : S.items.hosted[id].date })).sort((a, b) => a.d.localeCompare(b.d));
    const upcoming = mine.filter((x) => daysTo(x.d) >= 0);
    const asked = D.events.filter((e) => { const t = myTake(e.id); return t && t.status === 'requested'; });
    const intd = D.events.filter((e) => { const t = myTake(e.id); return t && (t.interest === 'yes' || t.interest === 'maybe') && t.status !== 'assigned' && t.status !== 'requested' && plan(e.id).owner !== me; }).sort((a, b) => a.start.localeCompare(b.start));
    const unread = unreadList();
    const owner = People.isOwner(me), reqs = allRequests();
    put($('#sec-me'),
      h('div', { class: 'hero' }, h('div', null, h('h2', null, (hr < 12 ? 'Good morning, ' : hr < 17 ? 'Good afternoon, ' : 'Good evening, ') + People.first(me)),
        h('p', { class: 'muted' }, owner ? 'Main owner · you hear about every request and new interest.' : 'Your partner events for 2027, and what the team is planning.')),
        h('div', { class: 'tools' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => downloadIcs(myEventIds(), 'my-partner-events-2027'), disabled: !mine.length || null, title: 'Download a calendar file with all your events' }, 'Add to Outlook'), h('button', { class: 'btn', type: 'button', onclick: () => setTab('timeline') }, 'Browse all events'))),
      h('div', { class: 'sum' },
        stat(upcoming.length, upcoming.length === 1 ? 'event I\'m on' : 'events I\'m on', () => { F = Object.assign(BLANK(), { mine: 'assigned' }); setTab('timeline'); changed(); }),
        stat(D.events.filter((e) => plan(e.id).owner === me).length, 'I own', () => { F = Object.assign(BLANK(), { owner: [me] }); setTab('timeline'); changed(); }),
        stat(intd.length, 'interested', () => { F = Object.assign(BLANK(), { interest: 'me' }); setTab('timeline'); changed(); }),
        stat(asked.length, 'asked to go'),
        owner ? h('button', { class: 'stat or', type: 'button', onclick: () => setTab('requests') }, h('b', null, String(reqs.length)), 'requests to review') : null),
      h('div', { class: 'megrid' },
        h('div', { class: 'col1' },
          h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'My events'), h('span', { class: 'muted', style: 'font-size:13px' }, 'Assigned to me or owned by me')),
            upcoming.length ? h('div', { class: 'ecards' }, upcoming.map((x) => evCard(x.id))) : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, 'You are not on any event yet. Browse All events, mark what interests you, and ask to go.'))),
          h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Interested & asked to go')),
            asked.length || intd.length ? h('ul', { class: 'mlist pad' }, asked.map((e) => meLine(e, 'Asked to go', 'a')).concat(intd.map((e) => meLine(e, myTake(e.id).interest === 'yes' ? 'Interested' : 'Maybe', 'g'))))
              : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, 'Nothing yet. On any event, mark ★ Interested and say what you think we should do.')))),
        h('div', { class: 'col2' },
          h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Needs your attention'), unread.length ? h('button', { class: 'link', type: 'button', onclick: () => Store.readNotifs('all') }, 'Mark all read') : null),
            unread.length ? h('ul', { class: 'nlist' }, unread.slice(0, 10).map((n) => h('li', { class: 'unread', tabindex: 0, onclick: () => { Store.readNotifs([n.id]); if (n.event_id) openEvent(n.event_id, n.kind === 'mention' || n.kind === 'comment' ? 'notes' : 'overview'); } },
              h('span', { class: 'ni' }, NOTE_ICON[n.kind] || '•'), h('div', null, h('div', null, h('b', null, People.label(n.actor)), ' ', n.text), h('div', { class: 'muted', style: 'font-size:12px' }, ago(n.created_at))))))
              : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, 'All caught up.'))),
          owner && reqs.length ? h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Requests to review'), h('a', { href: '#requests', class: 'small-link', onclick: (x) => { x.preventDefault(); setTab('requests'); } }, 'All requests →')),
            h('ul', { class: 'mlist pad' }, reqs.slice(0, 5).map(({ id, t }) => h('li', { class: 'tip' }, h('span', { class: 'd' }, fmtD(evStart(id))), h('span', null, h('span', { class: 'n' }, People.label(t.email) + ' → ' + eventName(id)),
              h('span', { class: 'x' }, h('button', { class: 'btn sm', type: 'button', onclick: () => setStatus(id, t.email, 'assigned') }, 'Approve'), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus(id, t.email, 'declined') }, 'Decline'), h('button', { class: 'link', type: 'button', onclick: () => openEvent(id) }, 'Open'))))))) : null,
          popularIds().length ? h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Popular with the team'), h('span', { class: 'muted', style: 'font-size:13px' }, 'You have not weighed in yet')),
            h('ul', { class: 'mlist pad' }, popularIds().map((e) => meLine(e, interestOf(e.id).yes + ' interested', 'g')))) : null)));
  }
  function meLine(e, label, cls) {
    return h('li', { tabindex: 0, onclick: () => openEvent(e.id), onkeydown: (k) => { if (k.key === 'Enter') openEvent(e.id); } },
      h('span', { class: 'd' }, fmtRange(e.start, e.end)), h('span', null, h('span', { class: 'n' }, e.name), h('span', { class: 'x' }, h('span', { class: 'tag ' + cls }, label), h('span', null, e.city), goingOf(e.id).length ? h('span', null, goingOf(e.id).length + ' going') : null)));
  }
  const evStart = (id) => (EV.get(id) ? EV.get(id).start : (S.items.hosted[id] || {}).date || '2027-01-01');

  // ---------- team ----------
  let teamPerson = '';
  function teamKeys() {
    const ks = new Set(People.roster());
    for (const id of Object.keys(S.takes)) for (const t of takesOf(id)) if (t.status === 'assigned' || t.status === 'requested' || t.interest === 'yes') ks.add(t.email);
    for (const id of Object.keys(S.plans)) { const o = plan(id).owner; if (o) ks.add(o); }
    return [...ks].sort((a, b) => (People.isOwner(b) - People.isOwner(a)) || People.label(a).localeCompare(People.label(b)));
  }
  function personStats(k) {
    const going = D.events.filter((e) => goingOf(e.id).includes(k)), owns = D.events.filter((e) => plan(e.id).owner === k);
    const intd = D.events.filter((e) => { const t = (S.takes[e.id] || {})[k]; return t && t.interest === 'yes'; });
    const asked = D.events.filter((e) => { const t = (S.takes[e.id] || {})[k]; return t && t.status === 'requested'; });
    const next = going.concat(owns).filter((e) => daysTo(e.end) >= 0).sort((a, b) => a.start.localeCompare(b.start))[0];
    return { going, owns, intd, asked, next };
  }
  function renderTeam() {
    if (teamPerson) return renderPerson(teamPerson);
    const ks = teamKeys();
    const addBtn = h('button', { class: 'btn ghost sm', type: 'button', onclick: (x) => pickPeople(x.currentTarget, [], true, async (sel) => {
      for (const k of sel) { try { await Store.savePerson({ email: k, name: People.label(k), core: true }); } catch (e) { toast(e.message); } }
      render();
    }, 'Add to the events team') }, '+ Add teammate');
    const goingPeople = ks.filter((k) => D.events.some((e) => goingOf(e.id).includes(k) || plan(e.id).owner === k));
    put($('#sec-team'),
      h('div', { class: 'sumrow' }, h('div', null, h('h2', { class: 'sh2' }, 'The events team'), h('p', { class: 'muted', style: 'margin:2px 0 0' }, 'Everyone\'s events, interests and requests. Click a person for their page; each has a link to share.')), addBtn),
      h('div', { class: 'tgrid' }, ks.map((k) => {
        const st = personStats(k), p = S.people.get(k) || {};
        return h('div', { class: 'tcard' + (p.is_owner ? ' owner' : ''), tabindex: 0, onclick: () => setTab('team/' + k.split('@')[0]), onkeydown: (x) => { if (x.key === 'Enter') x.currentTarget.click(); } },
          h('div', { class: 'th' }, People.av(k, 40), h('div', null, h('b', null, People.label(k)), h('div', { class: 'muted', style: 'font-size:12px' }, p.is_owner ? 'Main owner' : p.title || k))),
          h('div', { class: 'k' }, h('span', null, h('b', null, String(st.going.length)), 'going'), h('span', null, h('b', null, String(st.owns.length)), 'owns'), h('span', null, h('b', null, String(st.intd.length)), 'interested'), st.asked.length ? h('span', null, h('b', null, String(st.asked.length)), 'asked') : null),
          h('div', { class: 'muted nx' }, st.next ? 'Next: ' + st.next.name + ' · ' + fmtRange(st.next.start, st.next.end) : 'No upcoming event yet'));
      })),
      h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, "Who's going where"), h('span', { class: 'muted', style: 'font-size:13px' }, 'By month · owners and people assigned')),
        goingPeople.length ? h('div', { class: 'covwrap flat' }, h('table', { class: 'wgrid' }, h('thead', null, h('tr', null, h('th', null, 'Person'), MON.map((m) => h('th', null, m)))),
          h('tbody', null, goingPeople.map((k) => h('tr', null, h('td', { class: 'rl' }, h('span', { class: 'pp' }, People.av(k), People.first(k))),
            MONTHS.map((m) => h('td', null, D.events.filter((e) => e.month === m && (goingOf(e.id).includes(k) || plan(e.id).owner === k)).map((e) =>
              h('button', { class: 'wchip' + (plan(e.id).owner === k ? ' own' : ''), type: 'button', title: e.name + ' · ' + fmtRange(e.start, e.end) + (plan(e.id).owner === k ? ' · owner' : ''), onclick: () => openEvent(e.id) }, e.name.replace(/ 2027\b/, ''))))))))))
          : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, 'Nobody is assigned to an event yet.'))));
  }
  function renderPerson(k) {
    const p = S.people.get(k) || { email: k }, st = personStats(k), meOwner = People.isOwner(Store.me);
    const hosted = hostedAll().filter((x) => x.owner === k || (x.going || []).includes(k));
    const acts = [...S.log.values()].filter((l) => l.actor === k).sort((a, b) => b.id - a.id).slice(0, 15);
    const list = (title, evs, extra) => h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, title + ' (' + evs.length + ')')),
      evs.length ? h('div', { class: 'ecards' }, evs.map((e) => evCard(e.id || e, k))) : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, extra)));
    const takeLine = (e) => { const t = (S.takes[e.id] || {})[k] || {}; return h('li', { tabindex: 0, onclick: () => openEvent(e.id) }, h('span', { class: 'd' }, fmtRange(e.start, e.end)),
      h('span', null, h('span', { class: 'n' }, e.name), h('span', { class: 'x' }, t.status === 'requested' ? h('span', { class: 'tag a' }, 'Asked to go') : h('span', { class: 'tag g' }, 'Interested'), (t.suggest || []).map((x) => h('span', { class: 'tag' }, ACT[x])), t.thought ? h('span', null, '“' + t.thought + '”') : null))); };
    put($('#sec-team'),
      h('div', null, h('button', { class: 'link', type: 'button', style: 'padding:0', onclick: () => setTab('team') }, '← Everyone')),
      h('div', { class: 'phero' }, People.av(k, 56), h('div', { style: 'flex:1' }, h('h2', null, People.label(k), p.is_owner ? h('span', { class: 'tag or', style: 'margin-left:8px;vertical-align:4px' }, 'Main owner') : null), h('div', { class: 'muted' }, k + (p.last_seen ? ' · last here ' + ago(p.last_seen) : ' · has not signed in yet'))),
        h('div', { class: 'tools', style: 'flex-wrap:wrap' },
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => copyText(personalLink(k), 'Link to ' + People.first(k) + '\'s page copied') }, 'Copy link'),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => downloadIcs(myEventIds(k), People.first(k) + '-partner-events-2027') }, 'Calendar (.ics)'),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { await Store.savePerson({ email: k, name: People.label(k), core: !p.core }); render(); } catch (e) { toast(e.message); } } }, p.core ? 'Remove from team list' : 'Add to team list'),
          meOwner && k !== Store.me ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { await Store.savePerson({ email: k, isOwner: !p.is_owner }); render(); } catch (e) { toast(e.message); } } }, p.is_owner ? 'Remove as main owner' : 'Make main owner') : null)),
      h('div', { class: 'megrid' },
        h('div', { class: 'col1' }, list('Going to', st.going.concat(st.owns.filter((e) => !st.going.includes(e))).sort((a, b) => a.start.localeCompare(b.start)), 'Not on any event yet.'),
          hosted.length ? h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Lyzr-hosted (' + hosted.length + ')')), h('div', { class: 'ecards' }, hosted.map((x) => evCard(x.id, k)))) : null),
        h('div', { class: 'col2' },
          h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Interested & asked to go')),
            st.asked.length || st.intd.length ? h('ul', { class: 'mlist pad' }, uniq(st.asked.concat(st.intd)).sort((a, b) => a.start.localeCompare(b.start)).map(takeLine)) : h('div', { class: 'sbody' }, h('p', { class: 'muted', style: 'margin:0' }, 'Nothing yet.'))),
          h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Recent activity')), h('div', { class: 'scroll' }, h('div', { id: 'personLog' }))))));
    renderLogFeed($('#personLog'), acts);
  }

  // ---------- requests ----------
  function allRequests() {
    const out = [];
    for (const id of Object.keys(S.takes)) for (const t of takesOf(id)) if (t.status === 'requested' && (EV.has(id) || S.items.hosted[id])) out.push({ id, t });
    return out.sort((a, b) => evStart(a.id).localeCompare(evStart(b.id)));
  }
  function renderRequests() {
    const reqs = allRequests();
    const byEvent = D.events.map((e) => ({ e, ts: takesOf(e.id).filter((t) => (t.interest === 'yes' || t.interest === 'maybe') && t.status !== 'assigned') })).filter((x) => x.ts.length && daysTo(x.e.end) >= -1)
      .sort((a, b) => a.e.start.localeCompare(b.e.start));
    put($('#sec-requests'),
      h('div', null, h('h2', { class: 'sh2' }, 'Requests & interest'), h('p', { class: 'muted', style: 'margin:2px 0 0' }, 'People who asked to go, and who is interested in what. Anyone can approve; the main owners are notified of each request.')),
      h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Asked to go (' + reqs.length + ')')),
        tbl(['Event', 'Person', 'What they think we should do', 'Asked', ''], reqs.map(({ id, t }) => h('tr', null,
          h('td', null, h('a', { href: '#event/' + id, onclick: (x) => { x.preventDefault(); openEvent(id); } }, eventName(id)), h('div', { class: 'muted', style: 'font-size:12px' }, fmtD(evStart(id)))),
          h('td', null, h('span', { class: 'pp' }, People.av(t.email), People.label(t.email))),
          h('td', null, (t.suggest || []).map((k) => h('span', { class: 'tag' }, ACT[k])), t.thought ? h('div', { class: 'muted', style: 'font-size:12.5px' }, '“' + t.thought + '”') : null),
          h('td', null, ago(t.updated_at)),
          h('td', null, h('span', { class: 'right' }, h('button', { class: 'btn sm', type: 'button', onclick: () => setStatus(id, t.email, 'assigned') }, 'Approve'), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus(id, t.email, 'declined') }, 'Decline'))))),
          'No open requests.')),
      h('div', { class: 'panel' }, h('div', { class: 'phead' }, h('h3', null, 'Interest by event (' + byEvent.length + ')'), h('span', { class: 'muted', style: 'font-size:13px' }, 'Interested or maybe, not going yet')),
        tbl(['Event', 'Interested', 'The team suggests', 'Going', ''], byEvent.map(({ e, ts }) => h('tr', null,
          h('td', null, h('a', { href: '#event/' + e.id, onclick: (x) => { x.preventDefault(); openEvent(e.id); } }, e.name), h('div', { class: 'muted', style: 'font-size:12px' }, fmtRange(e.start, e.end) + ' · ' + e.city)),
          h('td', null, h('div', { class: 'ppl' }, ts.map((t) => h('span', { class: 'pp', title: t.thought || '' }, People.av(t.email), People.first(t.email) + (t.interest === 'maybe' ? ' (maybe)' : ''))))),
          h('td', null, teamSuggest(e.id).slice(0, 3).map(([k, v]) => h('span', { class: 'tag' }, ACT[k] + ' ' + v.length))),
          h('td', null, goingOf(e.id).length ? avStack(goingOf(e.id), 4) : '—'),
          h('td', null, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => openEvent(e.id) }, 'Open')))),
          'Nobody has marked interest yet.')));
  }

  // ---------- add / edit a team event ----------
  function openXEvent(id) { openDrawer('xevent', id || 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), 'overview'); }
  function renderXEventDrawer() {
    const cur = S.items.event[drawer.id], isNew = !cur;
    if (!drawer.form) drawer.form = Object.assign({ name: '', org: '', type: 'Team-added', industry: 'Cross-industry', region: '', country: '', city: '', start: '', end: '', url: '', access: 'Open / paid ticket', note: '' },
      cur ? Object.fromEntries(ITEM_KEYS.event.map((k) => [k, cur[k] || ''])) : {});
    const f = drawer.form;
    drawerTabs([]);
    put($('#dHead'), h('div', null, h('h2', { id: 'dTitle' }, isNew ? 'Add an event' : 'Edit ' + (cur.name || 'event')), h('div', { class: 'meta' }, isNew ? 'It joins the timeline, filters and exports for everyone.' : 'Added by ' + People.label(cur.createdBy) + ', ' + ago(cur.createdAt))));
    const inp = (key, ph, type) => { const i = h('input', { class: 'inp', type: type || 'text', placeholder: ph || '', value: f[key] || '' }); i.addEventListener('input', () => { f[key] = i.value; markDirty(); }); return i; };
    const sel = (key, options) => { const s = selectOf(options, f[key]); s.addEventListener('change', () => { f[key] = s.value; markDirty(); }); return s; };
    const types = uniq(['Team-added'].concat(D.events.filter((e) => !e.custom).map((e) => e.type))).sort();
    const start = inp('start', '', 'date'), end = inp('end', '', 'date');
    for (const d of [start, end]) { d.min = '2027-01-01'; d.max = '2027-12-31'; }
    const note = h('textarea', { class: 'inp', placeholder: 'Why it matters and how we get in', rows: 3 }); note.value = f.note || ''; note.addEventListener('input', () => { f.note = note.value; markDirty(); });
    put($('#dBody'), h('div', { class: 'box' }, h('div', { class: 'grid' },
      field('Event name *', inp('name', 'e.g. Infosys Confluence 2027'), 'full'), field('Organiser', inp('org', 'e.g. Infosys')), field('Type', sel('type', types)),
      field('Start date *', start), field('End date', end), field('City', inp('city', 'e.g. Bengaluru')), field('Country', inp('country', 'e.g. India')),
      field('Region', sel('region', uniq(D.events.map((e) => e.region)).sort())), field('Industry', sel('industry', uniq(D.events.map((e) => e.industry)).sort())),
      field('Who can attend', sel('access', uniq(D.events.map((e) => e.access)).sort())), field('Official link', inp('url', 'https://…')),
      field('Why it matters / how we get in', note, 'full'))));
    $('#dFoot').hidden = false; $('#saveBtn').textContent = isNew ? 'Add event' : 'Save';
    $('#saveState').textContent = isNew ? 'Not saved yet' : 'Saved';
    const del = $('#delBtn'); del.hidden = isNew; del.textContent = 'Delete';
  }
  async function saveXEvent(quiet) {
    const f = drawer.form; if (!f) return true;
    if (!String(f.name).trim() || !/^2027-/.test(f.start || '')) { toast('Add a name and a start date in 2027.'); return false; }
    if (f.url && !/^https:\/\//.test(f.url)) { toast('The link must start with https://'); return false; }
    const id = drawer.id, cur = S.items.event[id];
    try {
      await Store.saveItem('event', id, Object.assign({}, f, { name: f.name.trim() }), cur ? cur.version : null);
      drawer.dirty = false; render();
      toast(cur ? 'Saved' : 'Event added for everyone');
      if (!quiet) openEvent(id, 'overview');
      return true;
    } catch (x) { toast(x.message); return false; }
  }
  async function deleteXEvent() {
    const del = $('#delBtn');
    if (!del.dataset.arm) { del.dataset.arm = '1'; del.textContent = 'Click again to delete'; setTimeout(() => { delete del.dataset.arm; del.textContent = 'Delete'; }, 3000); return; }
    delete del.dataset.arm;
    try { const cur = S.items.event[drawer.id]; await Store.saveItem('event', drawer.id, null, cur ? cur.version : null); drawer.dirty = false; toast('Deleted. Undo it from the event plan\'s Recent changes.'); await closeDrawer(); render(); } catch (x) { toast(x.message); }
  }

  // ---------- calendar (.ics) ----------
  function downloadIcs(ids, name) {
    ids = ids.filter((id) => EV.has(id) || S.items.hosted[id]);
    if (!ids.length) { toast('No events to add yet.'); return; }
    const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (m) => '\\' + m);
    const ymd = (s) => s.replace(/-/g, '');
    const after = (s) => { const x = new Date(s + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return ymd(x.toISOString().slice(0, 10)); };
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const fold = (line) => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lyzr//Partner Events 2027//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const id of ids) {
      const e = EV.get(id), x = !e && S.items.hosted[id];
      const p = e ? plan(id) : x, t = myTake(id);
      const desc = [p.objective ? 'Objective: ' + p.objective : '', p.outcome ? 'Expected outcome: ' + p.outcome : '', t && t.status === 'assigned' ? 'My role: ' + (ROLE[t.role] || 'Attendee') : '', t && t.task ? "What I'll do: " + t.task : '',
        'Going: ' + (e ? goingOf(id) : x.going || []).map((k) => People.label(k)).join(', '), location.origin + BASE + '#event/' + id].filter(Boolean).join('\n');
      lines.push('BEGIN:VEVENT', 'UID:' + id + '@partner-events-2027.lyzr', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd(e ? e.start : x.date), 'DTEND;VALUE=DATE:' + after(e ? e.end || e.start : x.date),
        fold('SUMMARY:' + esc(e ? e.name : x.title)), fold('LOCATION:' + esc([e ? e.city : x.city, e ? e.country : ''].filter(Boolean).join(', '))), fold('DESCRIPTION:' + esc(desc)), 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    const a = h('a', { href: URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' })), download: name.replace(/[^\w-]+/g, '-') + '.ics' });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast(ids.length === 1 ? 'Calendar file downloaded: open it to add to Outlook' : ids.length + ' events in one calendar file: open it to add them to Outlook');
  }

  // ---------- tabs + routing ----------
  const TABS = ['me', 'timeline', 'team', 'plan', 'requests', 'hosted', 'media', 'partners', 'guide'];
  const FILTER_TABS = new Set(['timeline', 'plan', 'hosted', 'media', 'partners']);
  function findPerson(q) {
    q = lc(decodeURIComponent(q || '')).trim(); if (!q) return '';
    const all = [...S.people.values()];
    const hit = all.find((p) => p.email.split('@')[0] === q) || all.find((p) => lc(p.name) === q) || all.find((p) => lc(p.name).split(/\s+/)[0] === q) || all.find((p) => p.email.startsWith(q));
    return hit ? hit.email : '';
  }
  function setTab(t) {
    t = String(t || '');
    if (t.startsWith('event/')) { const id = t.slice(6); if (!TABS.includes(tab)) tab = 'me'; showTab(tab); openEvent(id, 'overview'); return; }
    let person = '';
    if (t.startsWith('team/')) { person = findPerson(t.slice(5)); t = 'team'; }
    tab = TABS.includes(t) ? t : 'me';
    teamPerson = tab === 'team' ? person : '';
    showTab(tab);
    const hash = '#' + tab + (teamPerson ? '/' + teamPerson.split('@')[0] : '');
    if (location.hash !== hash && !(drawer.kind === 'event' && /^#event\//.test(location.hash))) history.replaceState(null, '', hash);
    render();
    window.scrollTo({ top: 0 });
  }
  function showTab(t) {
    $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $$('.sec').forEach((s) => { s.hidden = s.id !== 'sec-' + t; });
    $('.fbar').hidden = !FILTER_TABS.has(t);
  }
  function wire() {
    $('#title').textContent = CFG.title || 'Partner Events 2027';
    $('#subtitle').textContent = CFG.subtitle || '';
    $$('.tab').forEach((a) => a.addEventListener('click', (x) => { x.preventDefault(); setTab(a.dataset.tab); }));
    window.addEventListener('hashchange', () => { if (S.ready) setTab(location.hash.slice(1)); });
    let t; $('#q').addEventListener('input', (x) => { clearTimeout(t); t = setTimeout(() => { F.q = x.target.value.trim(); changed(); }, 200); });
    $('#clearAll').addEventListener('click', () => { F = BLANK(); closePop(); changed(); });
    $('#acSort').addEventListener('change', (x) => { acSort = x.target.value; render(); });
    $('#exportEvents').addEventListener('click', () => exportRows(view().evs, 'events-2027.csv'));
    $('#addEvent').addEventListener('click', () => openXEvent());
    $('#exportPlan').addEventListener('click', () => exportRows(D.events.filter((e) => plan(e.id).status || planActs(plan(e.id)).length || takesOf(e.id).length), 'event-plan-2027.csv'));
    $('#dClose').addEventListener('click', closeDrawer);
    $('#shade').addEventListener('click', closeDrawer);
    $('#saveBtn').addEventListener('click', () => saveForm(false));
    $('#delBtn').addEventListener('click', () => (drawer.kind === 'xevent' ? deleteXEvent() : deleteHosted()));
    $('#newHosted').addEventListener('click', () => openHosted(null, { date: thirdThu(hostedMonth || MONTHS[0]) }));
    $('#exportHosted').addEventListener('click', exportHosted);
    $('#bellBtn').addEventListener('click', (x) => { x.stopPropagation(); if ($('#npanel').hidden) openBell(); else closeBell(); });
    $('#meBtn').addEventListener('click', (x) => { x.stopPropagation(); if ($('#meMenu').hidden) openMenu(); else closeMenu(); });
    $('#signinBtn').addEventListener('click', async () => {
      $('#signinBtn').disabled = true; $('#signinMsg').textContent = 'Taking you to Microsoft to sign in…';
      try { await Auth.signIn(); }
      catch (e) { $('#signinBtn').disabled = false; $('#signinMsg').textContent = signInError(e); }
    });
    document.addEventListener('keydown', (x) => { if (x.key === 'Escape') { if (!$('#pop').hidden) closePop(); else if (!$('#npanel').hidden) closeBell(); else if (!$('#meMenu').hidden) closeMenu(); else if (!$('#drawer').hidden) closeDrawer(); } });
    document.addEventListener('click', (x) => {
      const pop = $('#pop'); if (!pop.hidden && !pop.contains(x.target) && !x.target.closest('.fb') && !x.target.closest('.add') && !x.target.closest('.btn')) closePop();
      if (!$('#npanel').hidden && !$('#npanel').contains(x.target)) closeBell();
      if (!$('#meMenu').hidden && !$('#meMenu').contains(x.target)) closeMenu();
    });
    window.addEventListener('resize', () => { closePop(); });
    window.addEventListener('scroll', () => { if (curPop === 'people') closePop(); }, { passive: true });
    window.addEventListener('beforeunload', (x) => { if (!Auth.redirecting && (drawer.dirty || Api.pending)) { x.preventDefault(); x.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) Store.poll(); });
    const fbar = $('.fbar');
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--fbh', fbar.offsetHeight + 'px'));
    ro.observe(fbar);
  }

  let started = false;
  async function start() {
    if (started) return;
    $('#signinBtn').hidden = true; $$('[data-signin]').forEach((b) => { b.hidden = true; }); $('#signinMsg').textContent = 'Loading the charter…';
    try { await Store.bootstrap(); }
    catch (e) {
      msalLog.add(0, 'loading the plan failed after sign-in: ' + (e.status || '') + ' ' + e.message);
      if (e.status === 401) { showSignIn(e.message); return; }
      $('#signinBtn').hidden = true;
      put($('#signinMsg'), 'Could not load the plan: ' + e.message + ' ', h('button', { class: 'link', type: 'button', onclick: () => start() }, 'Try again'));
      return;
    }
    started = true; lsSet(LS_RETRY, '');
    $('#signin').hidden = true; $('#app').hidden = false;
    document.title = CFG.title || 'Partner Events 2027';
    renderFilterBar();
    const u = new URLSearchParams(location.search).get('u');
    if (u) { history.replaceState(null, '', location.pathname + '#team/' + u); }
    setTab(location.hash.slice(1) || 'me');
    setInterval(() => Store.poll(), (CFG.pollSeconds || 20) * 1000);
  }
  async function boot() {
    if (!D) { document.body.textContent = 'data/data.js is missing. Run: node tools/build-data.js'; return; }
    wire(); renderLanding();
    $$('[data-signin]').forEach((b) => b.addEventListener('click', () => { window.scrollTo({ top: 0, behavior: 'smooth' }); $('#signinBtn').click(); }));
    if (hasAuthResponse()) $('#signinMsg').textContent = 'Finishing sign-in…';
    try {
      const signedIn = await Auth.init();
      if (signedIn === 'lost') await lostSignIn();
      else if (signedIn) await start(); else showSignIn();
    } catch (e) { msalLog.add(0, String((e && (e.errorCode || e.message)) || e)); showSignIn(signInError(e)); }
  }
  boot();
}
