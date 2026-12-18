-- =============================================================================
-- 040 · Partner Events 2027 (lyzr.kailash-gm.com/gsi-events_2027)
-- =============================================================================
-- A separate app that shares this Supabase project. Every table is prefixed
-- ev27_ and nothing here touches the tracker's own tables.
--
-- Who can read and write: nobody from the browser. Row-level security is on
-- with no policies, so the anon and authenticated roles see nothing. The site's
-- server code (functions/api/ev27, Cloudflare Pages) checks the Microsoft
-- sign-in, then talks to these tables as service_role.
--
-- People are keyed by email, lower case, on the Microsoft domain (@lyzr.com).
-- Safe to run more than once.
-- =============================================================================

-- People: the core events team plus anyone ever tagged or signed in.
create table if not exists public.ev27_people (
  email       text primary key check (email = lower(email) and position('@' in email) > 1),
  name        text not null default '',
  title       text not null default '',
  is_owner    boolean not null default false,   -- main owners: badge + request alerts
  core        boolean not null default false,   -- shown on the Team tab by default
  first_seen  timestamptz,
  last_seen   timestamptz,
  updated_at  timestamptz not null default now()
);

-- The shared plan, one row per event (research ids like E001, team-added x…, Lyzr-hosted h…).
-- data holds: status, owner, activities, objective, outcome, notes (description),
-- sponsor{}, booth{}, speaker{}, panel{}, side{}, campaign{}, partners[].
create table if not exists public.ev27_plans (
  event_id    text primary key check (length(event_id) between 1 and 60),
  data        jsonb not null default '{}'::jsonb,
  version     integer not null default 0,
  updated_by  text,
  updated_at  timestamptz not null default now()
);

-- One row per event x person: that person's own take (interest, what they think
-- we should do, a note) and their part in the plan (requested / assigned, role,
-- what they will do there).
create table if not exists public.ev27_takes (
  event_id    text not null check (length(event_id) between 1 and 60),
  email       text not null check (email = lower(email)),
  interest    text not null default '' check (interest in ('', 'yes', 'maybe', 'no')),
  suggest     text[] not null default '{}',
  thought     text not null default '',
  status      text not null default '' check (status in ('', 'requested', 'assigned', 'declined')),
  role        text not null default '',
  task        text not null default '',
  set_by      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (event_id, email)
);

-- Team-added events (coll 'event'), Lyzr-hosted events ('hosted') and media tips ('media').
create table if not exists public.ev27_items (
  coll        text not null check (coll in ('event', 'hosted', 'media')),
  id          text not null check (id ~ '^[A-Za-z0-9_-]{1,40}$'),
  data        jsonb not null default '{}'::jsonb,
  version     integer not null default 0,
  deleted     boolean not null default false,
  created_by  text,
  updated_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (coll, id)
);

create table if not exists public.ev27_comments (
  id          uuid primary key default gen_random_uuid(),
  event_id    text not null,
  section     text not null default 'general' check (section in ('general', 'notes', 'objective')),
  author      text not null,
  body        text not null check (length(body) between 1 and 8000),
  mentions    text[] not null default '{}',
  deleted     boolean not null default false,
  edited_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.ev27_notifications (
  id          bigint generated always as identity primary key,
  recipient   text not null,
  kind        text not null,
  event_id    text,
  actor       text,
  text        text not null default '',
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Every change, with the value before and after, so any edit can be undone.
create table if not exists public.ev27_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       text not null,
  event_id    text,
  kind        text not null,            -- plan | take | item | comment | person | undo
  target      text,                     -- plan field, person email, item key, comment id
  what        text not null default '',
  before      jsonb,
  after       jsonb,
  undone_at   timestamptz,
  undone_by   text,
  updated_at  timestamptz not null default now()
);

-- "What changed since my last look" reads by updated_at; per-event reads by event_id.
create index if not exists ev27_plans_updated_idx         on public.ev27_plans (updated_at);
create index if not exists ev27_takes_updated_idx         on public.ev27_takes (updated_at);
create index if not exists ev27_takes_email_idx           on public.ev27_takes (email);
create index if not exists ev27_items_updated_idx         on public.ev27_items (updated_at);
create index if not exists ev27_comments_event_idx        on public.ev27_comments (event_id, created_at);
create index if not exists ev27_comments_updated_idx      on public.ev27_comments (updated_at);
create index if not exists ev27_notifications_rcpt_idx    on public.ev27_notifications (recipient, created_at desc);
create index if not exists ev27_notifications_updated_idx on public.ev27_notifications (recipient, updated_at);
create index if not exists ev27_log_at_idx                on public.ev27_log (at desc);
create index if not exists ev27_log_updated_idx           on public.ev27_log (updated_at);
create index if not exists ev27_log_event_idx             on public.ev27_log (event_id, at desc);
create index if not exists ev27_people_updated_idx        on public.ev27_people (updated_at);

-- Browser roles get nothing; only service_role (the site's server code) can reach these tables.
do $$
declare t text;
begin
  foreach t in array array['ev27_people','ev27_plans','ev27_takes','ev27_items','ev27_comments','ev27_notifications','ev27_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- The core events team. The four main owners carry is_owner.
-- Emails from the tracker user list and the GSIEvents editor list (17 Dec 2026).
insert into public.ev27_people (email, name, is_owner, core) values
  ('kailash.gm@lyzr.com', 'Kailash G M', true, true),
  ('ankita@lyzr.com', 'Ankita Singh', true, true),
  ('anju@lyzr.com', 'Anju', true, true),
  ('ani@lyzr.com', 'Anirudh Narayan', false, true)
on conflict (email) do update set is_owner = excluded.is_owner or public.ev27_people.is_owner, core = true,
  name = case when public.ev27_people.name = '' then excluded.name else public.ev27_people.name end, updated_at = now();
-- The rest of the core team, matched against the Lyzr Microsoft directory (17 Dec 2026, confirmed by Kailash).
insert into public.ev27_people (email, name, is_owner, core) values
  ('rohit.mallavarapu@lyzr.com', 'Rohit Mallavarapu', true, true),
  ('praveen.sukumar@lyzr.com', 'Praveen Sukumar', false, true),
  ('bharath@lyzr.com', 'Bharath Bhat', false, true),
  ('shifa@lyzr.com', 'Shifa Afzal', false, true),
  ('kaushik.venkatesan@lyzr.com', 'Kaushik Venkatesan', false, true),
  ('pooja@lyzr.com', 'Pooja Mehta', false, true),
  ('aamir.shaikh@lyzr.com', 'Aamir Mushtaq Shaikh', false, true),
  ('arko@lyzr.com', 'Arkojit Kolay', false, true),
  ('sid@lyzr.com', 'Siddharth Asokan', false, true),
  ('ram.motipally@lyzr.com', 'Ram Motipally', false, true)
on conflict (email) do update set is_owner = excluded.is_owner or public.ev27_people.is_owner, core = true,
  name = case when public.ev27_people.name in ('', 'Anju') then excluded.name else public.ev27_people.name end, updated_at = now();
update public.ev27_people set name = 'Anju Chaudhary' where email = 'anju@lyzr.com' and name = 'Anju';
