---
description: Run the loop on real data: pull signals from the integrations API, route them, draft, and propose changes for the owner
argument-hint: "--client <slug> [optional focus]"
---

Run the orchestrator on today's **real** signals. Focus (optional): $ARGUMENTS

Use the `orchestrator` agent and follow CLAUDE.md. The only way to touch a platform is
`node scripts/team-api.mjs` (agent key). You propose; the owner approves on `/approve`. Never approve,
never look for or use the owner key, never call the platforms or the API's approve/reject routes another way.

1. **Collects.** `node scripts/team-api.mjs --client <slug> signals`. If it fails (no `API_URL`/`API_KEY`, API down, a platform
   error), say exactly what failed and stop. Don't fall back to made-up data.
   Also run `node scripts/team-api.mjs --client <slug> actions pending` so you don't propose something already waiting.
2. **Scores.** Each signal carries a score. Act at 60+; list the rest as "logged, no action".
3. **Briefs.** Hand each signal to its `dept` agent with the signal's detail, why, and `suggested` actions.
4. **Drafts.** The department does the work, reading `clients/<slug>/brand-os/` first:
   - `reviews-reputation`: a reply in the voice of `clients/<slug>/owner/brand-voice.md` and `clients/<slug>/brand-os/reputation/gbp-response.md`.
     Never argue, never discuss refunds or medical details in public, never promise.
   - `creative-studio` / `publishing-social`: decide whether the suggested pause is right, or whether a
     different action (or none) fits. A pause is a proposal, not a default.
   - Anything the API has no action type for (billing, swapping creative, a new campaign) becomes a to-do
     for the owner in the report. Don't force it into an action.
5. **Approves → propose, then stop.** For each change, propose it with a one-line `reason` and the `signal_id`:
   `node scripts/team-api.mjs --client <slug> propose '{"type":"gbp.reply_review","target":"<review id>","params":{"comment":"..."},"reason":"...","signal_id":"..."}'`
   A 422 means the voice gate refused the text: rewrite it and propose again (at most twice), or log it in
   `clients/<slug>/queue/held-for-voice-review.md`. Add one line per proposal to `clients/<slug>/queue/needs-your-ok.md` with the action id.
6. **Report** to the owner, short: what came in, what you proposed (with ids), what's on their to-do, and the
   findings from Results & ROI. End with: "Approve or reject at <API_URL>/approve."
