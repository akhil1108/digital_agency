# AI Native Social Media Agent Team

A Claude Code project that automatically runs the complete social media of a company: one orchestrator, eight departments,
eight interrupt playbooks, a shared Brand OS, and one owner who only approves.

## Open it

```bash
cd digital_agency
open board/index.html      # the full system: live view, how it runs, this project (xdg-open on Linux)
claude                     # start Claude Code in this project
```

The board is a self-contained web app (no build step, no server). It simulates the loop live:
signals stream in, the orchestrator scores and briefs, departments draft, and the voice and budget
gates decide what ships and what waits in **Needs your OK**. You can fire any of the eight interrupts,
edit the owner's levers, and approve or hold queued items. State is kept in your browser only.

The board's UI follows the VoltAgent design system in `board/DESIGN.md`: one near-black canvas,
hairline-bordered cards with no shadows, Inter with SF Mono (JetBrains Mono as the free fallback), and a
single electric-green accent for primary actions, live status, the active pipeline stage and the lightning
mark. One adaptation for an operations console: amber and red mark gate holds and over-budget meters,
since the guide leaves in-product status colours to the app. Dark only, as the guide asks.

## Connect real data (Meta Ads, Google Business Profile)

The board reads real account data from `board/data/live.js`, written by a sync script through
[Windsor.ai](https://windsor.ai). The file is gitignored, so your numbers stay on your machine.

```bash
echo "WINDSOR_API_KEY=your-key" > .env      # from onboard.windsor.ai, Account → API key
node scripts/sync-live-data.mjs            # rerun whenever you want fresh numbers
```

With data present, the Live tab shows a **Real data** panel (month-to-date spend, leads, cost per lead,
CTR, daily spend, campaigns) and real problems enter the orchestrator like any other event, tagged
**REAL**: delivery stalling on active campaigns, placeholder creative that is spending, creative fatigue
(frequency over 3 with CTR down 30%+), and spend at the hold line of the real Meta cap you set in
Owner levers. Campaigns with a cost per lead far above the account average are listed as findings.

The board only reads. Approving a real item puts it on your to-do; nothing is changed in Meta.

Google Business Profile: connect it in Windsor.ai first. Its fields only appear once an account is
connected, and the script leaves `gbp` empty until then.

Inside Claude Code:

- `/agents` lists the orchestrator and the eight department agents.
- `/search-demand-spikes "glass skin routine +340%"` runs one interrupt playbook.
- Ask "run the orchestrator on today's signals" to walk the pipeline: Collects → Scores → Briefs → Drafts → Schedules → Approves.

## What you fill in

| Part | Status |
|---|---|
| Orchestrator rules (`CLAUDE.md`), agents, slash commands, Brand OS tree | Ready |
| File contents in `brand-os/` and `owner/` | Templates. Write them for your brand |
| Tool connections (Semrush, Brand24, Metricool, HubSpot and the rest) | Not configured. See `TOOLS.md` |

## Layout

```
.claude/agents/     orchestrator + 8 department agents
.claude/commands/   the 8 interrupts as slash commands
brand-os/           the playbook every department reads before it writes
owner/              the owner's four levers (human-led, not counted as agents)
queue/              needs-your-ok.md and held-for-voice-review.md
logs/results.md     one line per published item; Results & ROI reads it
board/index.html    the live board
```
