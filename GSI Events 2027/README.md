# Partner Events 2027 (Lyzr)

The team's single place for 2027 GSI and partner events: 259 researched events (plus any the team adds), who is going, why we go, and what each person will do there.

**Live:** https://lyzr.kailash-gm.com/gsi-events_2027/ (sign in with your Lyzr Microsoft account)

## What people do in it

| Where | What |
|---|---|
| **My space** (opens first) | What needs your attention, events you're on (with the objective and what you'll do), what you're interested in or asked to go to, and **Add to Outlook** (.ics). |
| **All events** | The month-by-month timeline with every filter, plus **My events** / **Assigned to me** views and **+ Add event**. |
| **An event** | **Overview** (objective, expected outcome, description, stage, owner, your take, who's going, the team's take), **Plan** (what we'll do and the details), **Notes & discussion** (@mentions, notes on the objective), **Insight** (partner map and evidence), **History** (every change, with undo). |
| **Team** | A card per person, each person's page (shareable link `?u=name`), and a "who's going where" grid by month. |
| **Requests** | Everyone who asked to go (approve / decline) and interest by event. |
| **Event plan, Lyzr-hosted, Media, Partners** | As before: stage board, objectives, campaign asks, speakers, sponsorships, side events, our own hosted events, publications and partners. |

**Each person's take is their own:** interest (Interested / Maybe / Not for us), what they think we should do (attend, 1:1s, sponsor, booth, speaker, panel, side event, campaign) and a note. So an event shows the whole team's view, e.g. "4 interested · Booth 3 · Speaker 1". The agreed plan is shared and anyone can edit it.

**Main owners** (Anju, Ankita, Rohit, Kailash) are notified of every request and new interest. Anyone can approve.

## How it is built

```
Browser (this folder, static)          Cloudflare Pages Function              Supabase (tracker project)
index.html, assets/app.js      ──►     functions/api/ev27/[[path]].js   ──►   ev27_* tables (migration 040)
MSAL popup → Graph token               checks the token with Graph /me        RLS on, no policies: only the
(assets/vendor, MSAL 5.22.0)           (_lib/lyzr-auth.js), Lyzr only         server (service_role) can read
```

- **Sign-in:** the "Lyzr MS UI" Entra app (single tenant), scope `User.Read`. Directory search in the people picker asks for `People.Read` and `User.ReadBasic.All` separately. If they're not granted, the picker still accepts a typed `@lyzr.com` address.
- **Safe saves:**
  - A save sends only the fields you changed, plus what you saw before. If someone changed the same field meanwhile, the server answers 409 and the page shows both versions. Nothing is silently overwritten.
  - Every change goes to `ev27_log` with its old and new value, so undo works from History or Recent changes.
  - Writes are queued in order and retried on network errors.
  - The page pulls changes every 20 s (`changes?since=`).
- **People** are keyed by email (`name@lyzr.ai` is the same person as `name@lyzr.com`). Someone tagged before they ever sign in finds their events and notifications waiting.

### API (`/api/ev27/…`, all need a Lyzr Microsoft token)

| Method | Path | Body |
|---|---|---|
| GET | `bootstrap` | Returns everything, plus your notifications. |
| GET | `changes?since=ISO` | Returns rows changed since that time. |
| POST | `plan` | `{eventId, patch, base, eventName}`. Returns 409 `{conflicts, plan}` on a clash. |
| POST | `take` | `{eventId, email?, set:{interest, suggest[], thought, status, role, task}, eventName}`. Only you can set your own interest, suggestions and note. |
| POST | `item` | `{coll:'event'\|'hosted'\|'media', id, item\|null, baseVersion}` |
| POST | `comment` | `{eventId, section, body, mentions[]}`, `{id, body}` (edit), or `{id, delete:true}` |
| POST | `read` | `{ids[]}` or `{all:true}` |
| POST | `undo` | `{logId}` |
| POST | `person` | `{email, name, title, core, isOwner}`. Only owners can change `isOwner`. |
| GET | `export` | Downloads the full JSON. |
| POST | `import` | `{state}`: an old planner backup (owners only). |

## Setup (one time)

1. **Entra** (entra.microsoft.com → App registrations → "Lyzr MS UI"):
   - Under Authentication → Single-page application, add `https://lyzr.kailash-gm.com/gsi-events_2027/` (and `http://localhost:8788/gsi-events_2027/` for local testing).
   - Under API permissions, add the delegated permissions `People.Read` and `User.ReadBasic.All`, then grant admin consent.
2. **Supabase:** run `GSI Tracker/tracker/supabase/migrations/040_partner_events_2027.sql` in the SQL editor of the tracker project.
3. **Cloudflare Pages:** nothing new. The function uses the `SUPABASE_JWT_SECRET` the deploy workflow already sets. `_redirects` maps `/gsi-events_2027/*` to this folder.

## Local testing

```bash
# from the repo root: in-memory database and test sign-in (localhost only)
npx wrangler pages dev . --port 8788 --binding EV27_STORE=memory --binding EV27_DEV_AUTH=1
open "http://127.0.0.1:8788/gsi-events_2027/?dev=kailash.gm@lyzr.com"

# API tests (the real function against the in-memory database)
node --test "GSI Events 2027/tests/api.test.mjs"
```

`EV27_STORE` and `EV27_DEV_AUTH` are ignored unless the request is to localhost.

## Updating the research data

The research lives in `data/*.csv` (`events_2027.csv`, `accounts.csv`, `account_event_map.csv`, `publications.csv`). Edit them, then run `node tools/build-data.js` to rebuild `data/data.js`. The team's plan is keyed by `event_id` and stored separately, so a rebuild never wipes it. Don't reuse an `event_id` for a different event.

Other settings (stages, activities, option lists, the Lyzr-hosted playbook) are in `config.js`.

## Limits

- The research list (`data/data.js`) is a static file like the rest of the site; the team's plan, notes and assignments are only served after sign-in.
- Notifications are in-app. Email and automatic Outlook invites are phase 2; until then, use the .ics download.
- "Estimated" dates are projected from the 2026 edition. "What this event allows" is an estimate. Data researched 10–17 December 2026.
