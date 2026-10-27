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

## Approve from your phone

Each business owner opens `https://<your-api>/approve` and pastes their **owner key** once (tick "Remember on this device" on your own
phone), and gets their business's queue: each proposed change with what it does, why, the checks (budget, promise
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

All `/v1` routes take `Authorization: Bearer <key>`. `C` is `/v1/clients/:client`.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | anyone | Up, dry-run state, number of clients (no names) |
| GET | `/approve` | anyone (signs in with an owner key) | The owner approvals page |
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
