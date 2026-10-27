---
description: Interrupt · Ranking Drops A Page (Semrush, Surfer)
argument-hint: "--client <slug> <the page and its old and new position>"
---

Interrupt from "What Interrupts The Loop": **Ranking Drops A Page**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Semrush**: alerts; `search-visibility` diagnoses the cause
2. **Surfer**: `content-engine` refreshes the content against `clients/<slug>/brand-os/content/seo-checklist.md`
3. **WordPress**: `publishing-social` republishes once both gates pass

Run the voice and budget gates from CLAUDE.md before anything goes out.
