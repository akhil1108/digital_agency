# Integrations API

One service for every platform connection. The board, the Claude Code agents and any future tool read
Meta Ads and Google Business Profile here, and propose changes here. Changes run only after the owner
approves them, which is the project's one rule (`CLAUDE.md`) enforced in code.

- **Read**: Meta campaigns (month to date), ad-level delivery (14 days), GBP reviews and profile metrics,
  and the signals the board raises (stalled delivery, placeholder creative, fatigue, budget, bad reviews).
- **Change, after approval**: pause or resume a Meta ad, ad set or campaign; set a daily budget; reply to a
  Google review; publish a Business Profile post.
- **Two keys**: `API_KEY` (board and agents) can read and propose. `OWNER_KEY` (you) can also approve and reject.
- **Dry run on by default**: approved actions are recorded but not sent until you set `DRY_RUN=false`.
- **Voice gate on text**: review replies and posts that break `brand-os/brand-brain/tone-rules.md` or the
  owner's never-list are refused when proposed. Anything that reads like a promise is flagged for you.

## Approve from your phone

Open `https://<your-api>/approve`, paste your **owner key** once (tick "Remember on this device" on your own
phone), and you get the queue: each proposed change with what it does, why, the checks (budget, promise
flags) and the exact text for review replies and posts. Approve or Reject asks you to confirm and says
plainly whether it will change your live account or, in dry run, only record it.

The page talks only to the API that serves it and loads nothing from anywhere else (strict
Content-Security-Policy, no inline scripts). The agent key can't sign in to it.

## Run it locally

```bash
cd api
npm install
cp .env.example .env        # fill in keys and credentials, see below
node --env-file=.env src/server.js
npm test                    # tests against fake Meta and Google endpoints
```

Then point the board at it: from the repo root,
`API_URL=http://localhost:8080 API_KEY=<API_KEY> node scripts/sync-live-data.mjs`, and reload `board/index.html`.

## Credentials

**Meta Marketing API.** In Business Settings → Users → System users, create a system user, give it your
ad account, and generate a token for your app with `ads_read` (plus `ads_management` if you want approved
changes to run). Put it in `META_ACCESS_TOKEN` and the ad account number in `META_AD_ACCOUNT_ID`.

**Google Business Profile.** The Business Profile APIs need access approval from Google first (request it
in the Google Cloud console for your project; it can take a while). Then create an OAuth client, sign in once
with the Google account that manages the profile using scope `https://www.googleapis.com/auth/business.manage`,
and store the refresh token in `GOOGLE_REFRESH_TOKEN`. `GBP_ACCOUNT_ID` and `GBP_LOCATION_ID` are the numbers
from `accounts/…` and `locations/…`.

Keys: `openssl rand -hex 24`, twice, for `API_KEY` and `OWNER_KEY`. The server refuses to start without both.

## Deploy

The image is plain Node (`Dockerfile`). Approved and proposed actions are stored in `DATA_DIR`, so the host
needs a persistent disk and a single instance.

**Fly.io** (config included, region Mumbai):

```bash
cd api
fly launch --no-deploy --copy-config
fly volumes create smat_data --size 1
fly secrets set API_KEY=... OWNER_KEY=... META_ACCESS_TOKEN=... META_AD_ACCOUNT_ID=... \
  GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GOOGLE_REFRESH_TOKEN=... GBP_ACCOUNT_ID=... GBP_LOCATION_ID=... \
  META_MONTHLY_CAP=... BANNED_WORDS="..."
fly deploy
```

**Render** or any container host works the same way: build the Dockerfile, mount a disk at `/data`,
set the variables from `.env.example` as secrets, health check `GET /health`.

## Endpoints

All `/v1` routes take `Authorization: Bearer <key>`.

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | anyone | Up, dry-run state, which platforms are configured |
| GET | `/approve` | anyone (signs in with the owner key) | The owner approvals page |
| GET | `/v1/whoami` | agent, owner | Which role the key has |
| GET | `/v1/board-data` | agent, owner | Everything the board reads, same shape as `board/data/live.js` (`?fresh=true` skips the 5-minute cache) |
| GET | `/v1/signals` | agent, owner | Signals with suggested actions, plus findings |
| GET | `/v1/meta/summary`, `/v1/meta/ads/daily` | agent, owner | Meta month to date; ad-level daily rows |
| GET | `/v1/gbp/reviews`, `/v1/gbp/metrics` | agent, owner | Reviews; daily profile metrics (28 days) |
| GET | `/v1/actions?status=pending` | agent, owner | Proposed and past actions with their history |
| POST | `/v1/actions` | agent, owner | Propose a change (below) |
| POST | `/v1/actions/:id/approve` | owner | Run it (or record it, in dry run). Once only |
| POST | `/v1/actions/:id/reject` | owner | Close it without running |

Action types (`GET /v1/actions/types` lists them with availability):

```json
{ "type": "meta.pause",            "target": "<ad, ad set or campaign id>", "reason": "Placeholder creative" }
{ "type": "meta.resume",           "target": "<id>", "reason": "..." }
{ "type": "meta.set_daily_budget", "target": "<ad set or campaign id>", "params": { "amount": 1500 }, "reason": "..." }
{ "type": "gbp.reply_review",      "target": "<review id>", "params": { "comment": "Thank you for telling us..." }, "reason": "..." }
{ "type": "gbp.create_post",       "params": { "summary": "...", "url": "https://..." }, "reason": "..." }
```

Budgets are in the ad account's currency (the API converts to Meta's minor units). Meta budget changes
carry a budget check against `META_MONTHLY_CAP` for you to see before approving.

## Limits worth knowing

- One instance only: the action store is a file. Moving to Postgres is a contained change in `src/store.js`.
- Signal rules exist here and in `board/index.html` (the board can't import modules from `file://`). Change both.
- Not yet run against live Meta or Google accounts: the tests use recorded-shape fakes. Run with `DRY_RUN=true`
  first and check `/v1/board-data` against Ads Manager and your profile before turning dry run off.
