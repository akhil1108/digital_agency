# Integrations API

One service for every platform connection, for every client the agency runs. The board, the Claude Code
agents and any future tool read each client's Meta Ads and Google Business Profile here, and propose changes
here. A change runs only after that client's owner approves it, which is the project's one rule (`CLAUDE.md`)
enforced in code.

- **Read**: Meta campaigns (month to date), ad-level delivery (14 days), GBP reviews and profile metrics,
  and the signals the board raises (stalled delivery, placeholder creative, fatigue, budget, bad reviews).
- **Change, after approval**: pause or resume a Meta ad, ad set or campaign; set a daily budget; reply to a
  Google review; publish a Business Profile post.
- **Clients**: read from `clients.json`, which `node scripts/build-clients.mjs` generates from
  `clients/*/profile.json` (name, industry packs, competitors, never-list, caps, account ids). No secrets in it.
- **Keys**: `API_KEY` (the agency's board and agents) can read and propose for every client. Each client's
  owner has `OWNER_KEY__<SLUG>`, which sees only that client and is the only key that approves or rejects its changes.
  Another client's slug answers 404, the same as one that doesn't exist.
- **Dry run on by default**: approved actions are recorded but not sent until you set `DRY_RUN=false`.
- **Voice gate on text**: review replies and posts are checked with the same rules as the board
  (`public/team-rules.js`), plus the client's industry packs (`packs/`), competitor names and never-list. Off-voice
  text is refused when proposed; anything that reads like a promise is flagged for the owner.

## Onboarding form

New businesses onboard themselves from a link: no account, nothing to install.

```bash
node scripts/team-api.mjs invite "Chai & Co"     # prints a link like https://<your-api>/onboard#<token>, valid 14 days
node scripts/team-api.mjs onboarding             # every invite: open, submitted, imported, revoked
node scripts/team-api.mjs import <id>            # writes clients/<slug>/profile.json from the answers
```

The business fills in the form at that link from any phone or laptop: the business, industry, products with
links, competitors with links, customers, channels, voice, promises, budget and contact. Answers save as they
type, so they can come back later with the same link. Sending checks every answer, including the full profile
validation, and points at anything that needs a fix. They can change and resend until you import it; after that
the form is read-only. Then run `/onboard --client <slug>` in Claude Code to research the website, products and
competitors and write the Brand OS.

The token in the link is the only credential. It's in the `#fragment`, so it never reaches logs; the server
stores only its hash. Only the agent key creates, lists or imports invites (owner keys can't), and an invite
can be revoked: `POST /v1/onboarding/:id/revoke`. Set `PUBLIC_URL` so links use your public address.

**Customise the form** (questions, wording, branding) in `forms/onboarding.json`, or point `ONBOARDING_FORM`
at your own file: see [`forms/README.md`](forms/README.md).

## Agency console

`https://<your-api>/admin` is the agency's screen. Each person signs in with **their own staff key**; an owner key
is refused.

**Team accounts.** The first time, sign in with the agency key (`API_KEY`), open **Team**, add yourself as an
admin, then sign in with the key it shows you (once) and use that from then on. Add everyone else the same way:

- **Admins**: everything, including activating clients, issuing owner keys, revoking links and managing the team.
- **Editors**: the day-to-day: the calendar, onboarding links, proposals. The API refuses them the admin actions,
  and the console hides them.

A staff key is stored only as a hash. **New key** replaces a lost one; **Remove** stops someone's key at once
without touching anyone else's. Admins can't demote or remove themselves (ask another admin; the agency key
always works). The **audit log** (Team tab, or `GET /v1/audit`) records who did what: posts, links, activations,
owner keys, team changes, proposals, and owners' decisions. Each post's history names who made each change.

Keep `API_KEY` for scripts and Claude Code's agents (`team-api.mjs`), and as the way back in; it shows as
"Agency key" in the log.

- **Clients**: every business, whether Meta and Google Business Profile are connected, and what is waiting for
  its owner. Read-only: only the owner approves, at `/approve`.
- **Onboarding**: create a link (copy it, or share it on WhatsApp), see who has started, sent or been imported,
  revoke a link, and open a submission to read it, **activate it as a client**, copy the import commands or
  download its `profile.json`.
- **Calendar**: each client's week (Monday to Sunday, India time). Add or edit a post (channel from the
  client's own channels, date, time, text, department, product, visual); the voice gate runs as you type and
  again on save. Colours show the status: held by the voice gate, waiting for the owner, approved, sent back,
  published. Mark an approved post published with its link once it's out.
- **Form**: the live onboarding form, section by section, with each question's type and where its answer is saved.

**Activating a client** needs no import and no redeploy: the business becomes a client at once, with its voice
rules, competitors and budget cap from the form, and the shared Meta and Google credentials if its account ids
were given. The console shows its **owner key once**; the server keeps only a hash. Give it to the owner directly
(the WhatsApp button sends the `/approve` link, never the key). A lost key can't be shown again: **New owner key**
on the Clients tab replaces it, and the old one stops at once. Owners whose key is set as `OWNER_KEY__<SLUG>` in
the environment keep using that.

Live clients are stored in `DATA_DIR`. To work on one's research and Brand OS, bring it into the repo with
`node scripts/team-api.mjs sync`, then `/onboard --client <slug>`. Once it is in the repo (and `clients.json`),
the repo's profile settings win on the next deploy, and the issued owner key keeps working.

The agent key reads every client, so only sign in on the agency's own devices ("Remember" keeps it in that
browser; otherwise it is gone when the tab closes).

## Content calendar

Every post goes on the client's calendar first, from the console or from the agents
(`node scripts/team-api.mjs --client <slug> post '<json>'`). The client's voice gate runs when it's saved:

| Status | Means |
|---|---|
| `held` | Failed the voice gate. The team rewrites it; the owner never sees it. |
| `awaiting_owner` | Passed. Waits for the owner on `/approve`, with any promise (price, timeline, result) flagged. |
| `approved` | The owner said yes. Publishing & Social posts it at its time, exactly as approved. |
| `rejected` | The owner sent it back with a note. Editing it sends it to them again. |
| `published` | Posted; the team records the link. Final. |
| `cancelled` | Taken off the calendar. |

Any edit runs the gate again and sends the post back to the owner, even after approval. The API never posts by
itself: only an approved post can be marked published.

## The owner's home

`/approve` is each business owner's home. After signing in with their owner key they see, for their business only:

- **Tiles**: what's waiting for them, posts this week, Meta spend against their monthly cap, and their Google rating
  (with low reviews that have no reply).
- **Needs your OK**: posts to approve, then changes to their accounts (below).
- **This week**: every post planned Monday to Sunday (India time) and where it stands.
- **Ads this month**: spend with a meter against the cap and the hold line, leads, cost per lead, active campaigns.
- **Reviews**: the latest five, with whether each has a reply.

It all comes from one call, `GET C/home`; a platform that isn't connected or is failing shows in its own panel.

## Approve from your phone

Each business owner opens `https://<your-api>/approve` and pastes their **owner key** once (tick "Remember on this device" on your own
phone), and gets their business's queue: the posts waiting for them, then each proposed change with what it does, why, the checks (budget, promise
flags) and the exact text for review replies and posts. Approve or Reject asks you to confirm and says
plainly whether it will change your live account or, in dry run, only record it.

The page talks only to the API that serves it and loads nothing from anywhere else (strict
Content-Security-Policy, no inline scripts). The agent key can't sign in to it.

## Run it locally

```bash
cd api
npm install
node ../scripts/build-clients.mjs   # writes api/clients.json from clients/*/profile.json
cp .env.example .env        # fill in keys and credentials, see below
node --env-file=.env src/server.js
npm test                    # tests against fake Meta and Google endpoints
```

Then point the board at it: from the repo root,
`API_URL=http://localhost:8080 API_KEY=<API_KEY> node scripts/sync-live-data.mjs`, and reload `board/index.html`.

## Credentials

**Meta Marketing API.** In Business Settings → Users → System users, create a system user, give it your
ad account, and generate a token for your app with `ads_read` (plus `ads_management` if you want approved
changes to run). Put it in `META_ACCESS_TOKEN` (or `META_ACCESS_TOKEN__<SLUG>` for one client). The ad account
number goes in the client's `profile.json` (`accounts.meta.adAccountId`), and its monthly cap in `budget.meta.monthlyCap`.

**Google Business Profile.** The Business Profile APIs need access approval from Google first (request it
in the Google Cloud console for your project; it can take a while). Then create an OAuth client, sign in once
with the Google account that manages the profile using scope `https://www.googleapis.com/auth/business.manage`,
and store the refresh token in `GOOGLE_REFRESH_TOKEN` (or `GOOGLE_REFRESH_TOKEN__<SLUG>`). The account and location
numbers (from `accounts/…` and `locations/…`) go in the client's `profile.json` under `accounts.gbp`.

Keys: `openssl rand -hex 24` for `API_KEY`, and once more per client for `OWNER_KEY__<SLUG>`. The server refuses
to start if any is missing, short, or repeated. Give each owner key to that business's owner only; the agents never use one.

## Deploy

The full step-by-step, with the smoke test, first admin, backups and the go-live check, is in
[`DEPLOY.md`](DEPLOY.md). In short:

The image is plain Node (`Dockerfile`). Run `node scripts/build-clients.mjs` first: the image includes
`api/clients.json`, so redeploy after onboarding a client or editing a profile. Approved and proposed actions are stored in `DATA_DIR`, so the host
needs a persistent disk and a single instance.

**Fly.io** (config included, region Mumbai):

```bash
cd api
fly launch --no-deploy --copy-config
fly volumes create smat_data --size 1
fly secrets set API_KEY=... OWNER_KEY__CHAI_CO=... META_ACCESS_TOKEN=... \
  GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GOOGLE_REFRESH_TOKEN=...
fly deploy
```

**Render** or any container host works the same way: build the Dockerfile, mount a disk at `/data`,
set the variables from `.env.example` as secrets, health check `GET /health`.

## Endpoints

All `/v1` routes take `Authorization: Bearer <key>`. `C` is `/v1/clients/:client`. In the "Who" column, **agent**
means the agency key or any staff key, and **admin** means the agency key or an admin's staff key.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | anyone | Up, dry-run state, number of clients (no names) |
| GET | `/approve` | anyone (signs in with an owner key) | The owner approvals page |
| GET | `/onboard` | anyone (with an invite link) | The onboarding form |
| GET | `/admin` | anyone (signs in with the agent key) | The agency console |
| GET | `/v1/onboarding/form` | agent | The live onboarding form and the file it came from |
| GET | `/v1/staff` | admin | The team (never their keys) |
| POST | `/v1/staff` | admin | Add someone: `{ name, role: "admin" \| "editor", email? }`; returns their key once |
| POST | `/v1/staff/:id`, `/key`, `/remove` | admin | Change role or name; issue a new key (once); remove (key stops) |
| GET | `/v1/audit?client=&actor=&limit=` | admin | Who did what, newest first |
| GET | `/v1/backup` | admin | Everything the server stores, for `team-api.mjs backup` (holds clients' data and key hashes) |
| POST | `/v1/onboarding/:id/activate` | admin | Make a sent form a client now (`{ "slug" }` optional); returns its owner key once |
| POST | `C/owner-key` | admin | Replace an issued owner key; returns the new one once |
| GET | `C/home` | agent, owner | The owner's home: waiting items, this week's posts, ads against the cap, reviews |
| POST | `C/check` | agent, owner | Run the client's voice gate on `{ "text" }` without saving anything |
| GET | `C/posts?from=&to=&status=` | agent, owner | The calendar (dates in India time); owners don't see held or cancelled posts |
| POST | `C/posts` | agent | Add a post: `{ channel, text, scheduled_for, dept?, product?, media?, note? }` |
| POST | `C/posts/:id` | agent | Edit a post (the gate runs again; it goes back to the owner) |
| POST | `C/posts/:id/cancel`, `/published` | agent | Take it off the calendar; mark an approved post published (`{ "url" }`) |
| POST | `C/posts/:id/approve`, `/reject` | that client's owner | Decide on a post (`{ "note" }`) |
| GET | `C/profile` | agent, owner | The profile a live client was activated with (for `sync`) |
| GET, POST | `/onboard/api` | invite token | The form and saved answers; save a draft, or `{ "submit": true }` to send |
| POST | `/v1/onboarding/invites` | agent | New invite link (`{ "label", "days" }`, 1–60 days) |
| GET | `/v1/onboarding`, `/v1/onboarding/:id` | agent | Invites and their status; one with its answers and profile |
| POST | `/v1/onboarding/:id/imported`, `/revoke` | agent | Mark imported (read-only from then on); revoke the link |
| GET | `/v1/whoami` | agent, owner | The key's role, and the clients it can see |
| GET | `/v1/clients` | agent, owner | Clients and which platforms each has (an owner sees only theirs) |
| GET | `C/board-data` | agent, owner | Everything the board reads for that client (`?fresh=true` skips the 5-minute cache) |
| GET | `C/signals` | agent, owner | Signals with suggested actions, plus findings |
| GET | `C/meta/summary`, `C/meta/ads/daily` | agent, owner | Meta month to date; ad-level daily rows |
| GET | `C/gbp/reviews`, `C/gbp/metrics` | agent, owner | Reviews; daily profile metrics (28 days) |
| GET | `C/actions?status=pending` | agent, owner | Proposed and past actions with their history |
| POST | `C/actions` | agent, owner | Propose a change (below) |
| POST | `C/actions/:id/approve` | that client's owner | Run it (or record it, in dry run). Once only |
| POST | `C/actions/:id/reject` | that client's owner | Close it without running |

Action types (`GET C/actions/types` lists them with availability):

```json
{ "type": "meta.pause",            "target": "<ad, ad set or campaign id>", "reason": "Placeholder creative" }
{ "type": "meta.resume",           "target": "<id>", "reason": "..." }
{ "type": "meta.set_daily_budget", "target": "<ad set or campaign id>", "params": { "amount": 1500 }, "reason": "..." }
{ "type": "gbp.reply_review",      "target": "<review id>", "params": { "comment": "Thank you for telling us..." }, "reason": "..." }
{ "type": "gbp.create_post",       "params": { "summary": "...", "url": "https://..." }, "reason": "..." }
```

Budgets are in the ad account's currency (the API converts to Meta's minor units). Meta budget changes
carry a budget check against the client's `budget.meta.monthlyCap` for the owner to see before approving;
with no cap set, they say so.

## Limits worth knowing

- One instance only: the action store is a file. Moving to Postgres is a contained change in `src/store.js`.
- Signal rules exist here and in `board/index.html` (the board can't import modules from `file://`). Change both.
- Not yet run against live Meta or Google accounts: the tests use recorded-shape fakes. Run with `DRY_RUN=true`
  first and check `C/board-data` against Ads Manager and your profile before turning dry run off.
