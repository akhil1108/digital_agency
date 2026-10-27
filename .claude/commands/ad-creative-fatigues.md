---
description: Interrupt · Ad Creative Fatigues (Canva, Metricool)
argument-hint: "--client <slug> <the ad set and its fatigue signal>"
---

Interrupt from "What Interrupts The Loop": **Ad Creative Fatigues**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Results & ROI** confirms fatigue (frequency above 3 and CTR down 30%+ over 7 days)
2. **Canva**: `creative-studio` rebuilds the creative with a new hook from `clients/<slug>/brand-os/content/hook-bank.md`
3. **Metricool**: `publishing-social` rotates the ads. No change to spend without the budget gate

Run the voice and budget gates from CLAUDE.md before anything goes out.
