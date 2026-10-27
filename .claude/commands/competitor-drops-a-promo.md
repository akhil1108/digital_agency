---
description: Interrupt · Competitor Drops A Promo (Brand24, Claude, Canva)
argument-hint: "--client <slug> <competitor and what they launched>"
---

Interrupt from "What Interrupts The Loop": **Competitor Drops A Promo**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Brand24**: `market-radar` flags the promo with evidence and threat level
2. **Claude**: re-briefs the plan (`content-engine`), leaning on `clients/<slug>/brand-os/brand-brain/positioning.md`, never matching the discount
3. **Canva**: `creative-studio` refreshes the creative
4. A reply to a competitor promo always waits for the owner: add it to `clients/<slug>/queue/needs-your-ok.md`

Run the voice and budget gates from CLAUDE.md before anything goes out.
