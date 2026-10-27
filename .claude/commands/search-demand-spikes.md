---
description: Interrupt · Search Demand Spikes (Semrush, Claude)
argument-hint: "--client <slug> <a search term or topic and its jump>"
---

Interrupt from "What Interrupts The Loop": **Search Demand Spikes**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Semrush**: SEO flags spike (`search-visibility` confirms the term, intent and target page)
2. **Claude**: Drafts content (`content-engine` writes against `clients/<slug>/brand-os/content/brief-templates.md`)
3. **Metricool**: `publishing-social` schedules it once both gates pass

Run the voice and budget gates from CLAUDE.md before anything goes out.
