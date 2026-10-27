---
description: Interrupt · A Post Goes Viral (Claude, Meta)
argument-hint: "--client <slug> <the post link and its numbers>"
---

Interrupt from "What Interrupts The Loop": **A Post Goes Viral**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Results & ROI** confirms it is outperforming (2x+ the channel's median engagement)
2. **Claude**: `content-engine` repurposes it for the other channels
3. **Meta**: `publishing-social` boosts it. Any boost spend runs the budget gate against `clients/<slug>/owner/budget-cap.md`

Run the voice and budget gates from CLAUDE.md before anything goes out.
