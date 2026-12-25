# Deploy and go live

Step by step, from nothing to a live server with your first admin, on Fly.io in Mumbai. About an hour, most of
it waiting. Run the commands on your own computer. You type every secret yourself: never paste a key into a chat,
a ticket or a commit.

## 0. Before you start

- A Fly.io account with billing, and the `fly` command installed (`fly auth login`).
- Your domain, with access to its DNS. The examples use `app.youragency.in`; use your own.
- Node 22 and this repository checked out.
- `api/forms/onboarding.json` with your agency's name and colour (`brand.name`, `brand.accent`).

## 1. Build the client list

From the repository root:

```bash
node scripts/build-clients.mjs        # writes api/clients.json; "No clients yet" is fine
```

Clients activated later in the console don't need this. Run it again (and redeploy) only after editing a
profile in `clients/`.

## 2. Create the app and its volume

```bash
cd api
fly launch --no-deploy --copy-config --name <your-app-name>   # keep region bom (Mumbai)
fly volumes create smat_data --size 1 --region bom
```

Fly keeps daily snapshots of the volume. Keep a month of them:

```bash
fly volumes list                                         # note the volume id
fly volumes update <volume-id> --snapshot-retention 30
```

## 3. Set the secrets

Make one key for the agency, and keep it in your password manager:

```bash
openssl rand -hex 24          # copy the output; this is API_KEY
```

```bash
fly secrets set API_KEY=<that value> PUBLIC_URL=https://app.youragency.in DRY_RUN=true
```

Leave `DRY_RUN=true` until the first live check (step 9). Meta and Google credentials come later, once their
approvals are through (see `api/README.md`, Credentials):

```bash
fly secrets set META_ACCESS_TOKEN=... GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GOOGLE_REFRESH_TOKEN=...
```

Owner keys are not set here: the console issues one to each client when you activate it.

## 4. Deploy

```bash
fly deploy
fly status                     # one machine, "started", health check passing
fly logs                       # "dry run: true; clients: ..."
```

## 5. Your domain

```bash
fly certs add app.youragency.in
fly certs show app.youragency.in      # shows the DNS records to add
```

Add those records at your DNS provider. When `fly certs show` says the certificate is issued,
`https://app.youragency.in/health` answers `{"ok":true,...}`.

## 6. Smoke test

From the repository root, with the agency key in `.env` (gitignored) or the environment:

```bash
API_URL=https://app.youragency.in API_KEY=<agency key> node scripts/smoke.mjs
```

All checks should pass. It creates one onboarding link labelled "smoke test" and revokes it at once.

## 7. Your team

1. Open `https://app.youragency.in/admin` and sign in with the agency key.
2. **Team** → add yourself as **admin**. Copy the key it shows (only once) into your password manager.
3. Sign out, sign in with your own key, and add everyone else (editors for the day-to-day).
4. From now on only Claude's agents and scripts use the agency key.

## 8. Backups

Fly's daily volume snapshots are the first line. Also take your own copy, at least weekly and before every
deploy:

```bash
node scripts/team-api.mjs backup      # writes backups/backup-<time>.json (gitignored, readable by you only)
```

Store it somewhere private: it holds every client's data and the hashes of every key.

**Restore drill** (do it once now, so you know it works):

```bash
node scripts/restore-backup.mjs backups/backup-<time>.json /tmp/restore-test
cd api && API_KEY=test-key-0123456789abcdefghij DATA_DIR=/tmp/restore-test node src/server.js
```

To restore the live server: stop it (`fly scale count 0`), copy the restored files onto the volume
(`fly ssh sftp shell` into `/data`, or restore a Fly snapshot with `fly volumes create --snapshot-id`), and
start it again (`fly scale count 1`).

## 9. First live check, then go live

1. Connect one client's Meta ad account and Business Profile (their ids in the onboarding form or profile,
   your credentials in step 3).
2. With dry run still on, compare `/approve` (ads this month, reviews) with Ads Manager and the Business Profile.
3. Propose one harmless change (pause an ad that is already paused, say), approve it as the owner, and check it
   was recorded and not sent.
4. When it all matches: `fly secrets set DRY_RUN=false`. From then on, approved changes run for real.

## 10. Every deploy after this

```bash
node scripts/team-api.mjs backup
cd api && fly deploy
cd .. && node scripts/smoke.mjs
```

## If something goes wrong

| Symptom | Check |
| --- | --- |
| Health check failing | `fly logs`: a missing or short `API_KEY` stops the server at start, and so does a broken onboarding form |
| Onboarding links point at the wrong address | `PUBLIC_URL` (step 3) |
| "Too many failed attempts" | 20 wrong keys from one address in 15 minutes; it clears on its own |
| Lost the agency key | Make a new one and `fly secrets set API_KEY=...`; staff and owner keys keep working |
| Lost your own staff key | Another admin, or the agency key, issues a new one under **Team** |
