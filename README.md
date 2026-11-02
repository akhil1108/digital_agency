# AI Native Social Media Agent Team

A Claude Code project that runs a complete social media and ad-management team for **any business in any
industry**, and for many businesses at once: one orchestrator, eight departments, eight interrupt playbooks,
a Brand OS per business, and one owner per business who only approves.

Built for India by default (₹, IST, Indian channels such as WhatsApp, ShareChat and Moj). **TikTok is never used.**

## Onboard a business

Everything the team does for a business is derived from one onboarding. Two ways in:

**The onboarding form** (the business fills it in). With the integrations API deployed:

```bash
node scripts/team-api.mjs invite "Business name"   # a link to send them
node scripts/team-api.mjs import <id>              # once they've sent it: writes clients/<slug>/profile.json
```

Or do it all from the browser: the agency console at `https://<your-api>/admin` creates links (with a WhatsApp
share), shows who has sent the form, and **activates** a sent form as a client on the spot, with no redeploy. It
shows the owner's key for `/approve` once. `node scripts/team-api.mjs sync` then brings live clients into the repo. Then `/onboard --client <slug>` in
Claude Code does the research and writes the Brand OS. The form's questions,
wording and branding live in one file your team can change: [`api/forms/`](api/forms/README.md).

**Or the interview** in Claude Code: `/onboard`. It interviews you about the business: what it does and which industry it is in, the products or services
with their links, the website, 3–5 competitors with their links, audiences, channels, voice, what counts as
a promise, and the budget. Then it reads the website, the product pages and the competitors' sites and public
social, saves what it read with sources in `clients/<slug>/research/`, and writes:

- `clients/<slug>/profile.json`: the business, industry packs, products, competitors, audiences, channels, voice, budgets
- `clients/<slug>/owner/`: the owner's four levers (voice, positioning, approval bar, budget cap)
- `clients/<slug>/brand-os/`: the whole playbook (voice, product catalogue, competitors, keyword map, hooks and the rest)

Facts come only from the owner or a cited source. Anything it couldn't confirm is marked *(confirm)* for the
owner. Then run `node scripts/build-clients.mjs` to validate the profile and refresh the board and the API.
Run `/onboard` again for the next business; `/competitor-scan --client <slug>` re-reads that client's competitors.

**Industry packs** (`api/packs/`) add the claims each industry must not make or must send to the owner, on top
of the base rules (urgency, fear, superlatives, competitor comparisons, prices, discounts, guarantees, timelines):
general, health-beauty-wellness, food-beverage, finance-insurance, education-coaching, real-estate-home,
retail-ecommerce, automotive, travel-hospitality, b2b-services. A business can use several.

## Open it

```bash
cd digital_agency
open board/index.html      # the full system: pick a client, live view, business profile, how it runs (xdg-open on Linux)
claude                     # start Claude Code in this project
```

The board is a self-contained web app (no server). With no clients yet it shows how to onboard one. With
clients, pick one at the top: the **Business** tab shows its profile (industry, products with links,
competitors, audiences, channels), and the loop runs on it live, drafted from its products and competitors and
checked with its industry rules: signals stream in, the orchestrator scores and briefs, departments draft, and the voice and budget
gates decide what ships and what waits in **Needs your OK**. You can fire any of the eight interrupts,
edit the owner's levers, and approve or hold queued items. State is kept in your browser only, per client.

The board's UI follows the VoltAgent design system in `board/DESIGN.md`: one near-black canvas,
hairline-bordered cards with no shadows, Inter with SF Mono (JetBrains Mono as the free fallback), and a
single electric-green accent for primary actions, live status, the active pipeline stage and the lightning
mark. One adaptation for an operations console: amber and red mark gate holds and over-budget meters,
since the guide leaves in-product status colours to the app. Dark only, as the guide asks.

## Connect real data (Meta Ads, Google Business Profile)

All platform connections go through the **integrations API** in [`api/`](api/README.md): it talks to the
Meta Marketing API and the Google Business Profile API directly for every client, serves the board and the
agents, and runs changes (pausing ads, budgets, review replies, posts) only after that client's owner approves
them with their own owner key. Deploy it once, then sync the board from it:

```bash
API_URL=https://your-api.example API_KEY=... node scripts/sync-live-data.mjs   # every client → board/data/live.js
```

The data file is gitignored, so your numbers stay on your machine. The same script can also read Meta
through Windsor.ai (`WINDSOR_API_KEY=... node scripts/sync-live-data.mjs --client <slug>`) if you haven't
deployed the API yet.

With data present, the Live tab shows a **Real data** panel for each connected platform, and real problems
enter the orchestrator like any other event, tagged **REAL**: delivery stalling on active campaigns,
placeholder creative that is spending, creative fatigue (frequency over 3 with CTR down 30%+), spend at the
hold line of the client's Meta cap, and 1–3 star reviews without a reply. Campaigns with
a cost per lead far above the account average, and positive reviews waiting for a reply, are listed as findings.

**Content calendar.** Every post for a client goes on its calendar, from the agency console (`/admin` →
Calendar) or from the agents (`team-api.mjs post`). The voice gate checks it on save; posts that pass wait for the
owner on `/approve`, posts that don't are held for a rewrite. Only approved posts go out.

The board itself only reads. Approving a real item on the board puts it on your to-do. Changes to a
platform are proposed through the API and approved by the business owner on its phone-friendly page at `/approve`.

Inside Claude Code:

- `/agents` lists the orchestrator and the eight department agents.
- `/search-demand-spikes --client <slug> "<search term> +340%"` runs one interrupt playbook for one business.
- Ask "run the orchestrator on today's signals for <business>" to walk the pipeline: Collects → Scores → Briefs → Drafts → Schedules → Approves.
- `node scripts/team-api.mjs --client <slug> check "<text>"` runs the voice gate on any draft, offline.
- `/run-signals --client <slug>` does the same on **real** data from the integrations API: the departments draft, and every
  platform change is proposed for the owner to approve on their phone. Needs `API_URL` and the agent `API_KEY` in `.env`.

## What you fill in

| Part | Status |
|---|---|
| Orchestrator rules (`CLAUDE.md`), agents, slash commands, industry packs, Brand OS templates | Ready |
| Each client's profile, owner levers and Brand OS | Drafted by `/onboard`; the owner reviews and approves them |
| Tool connections (Semrush, Brand24, Metricool, HubSpot and the rest) | Not configured. See `TOOLS.md` |

## Layout

```
.claude/agents/     orchestrator + 8 department agents
.claude/commands/   onboard, competitor-scan, run-signals, the 8 interrupts
clients/<slug>/     one folder per business: profile.json, research/, owner/, brand-os/, queue/, logs/
templates/          what /onboard copies for a new client, and profile.example.json
board/index.html    the live board (reads board/data/clients.js, generated)
api/                the integrations API (Meta Ads, Google Business Profile), packs/ = industry rules
scripts/            build-clients, team-api, sync-live-data
```
