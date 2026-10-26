---
description: Interrupt · One-Star Review Lands (GBP, Claude, Owner)
argument-hint: <the review text and where it was posted>
---

Interrupt from "What Interrupts The Loop": **One-Star Review Lands**.

Event: $ARGUMENTS

Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **GBP**: alerts; `reviews-reputation` pulls the review and any customer record from HubSpot
2. **Claude**: drafts the reply using `brand-os/reputation/gbp-response.md` and `review-flow.md`
3. **Owner**: approves. If the integrations API is set up, propose the reply with
   `node scripts/team-api.mjs propose` (type `gbp.reply_review`) so the owner can approve it on `/approve`;
   otherwise put the draft in `queue/needs-your-ok.md`. Text the owner one line. Never post it before an Approve

Run the voice and budget gates from CLAUDE.md before anything goes out.
