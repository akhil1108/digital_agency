---
description: Interrupt · Content Calendar Looks Thin (Claude, Metricool)
argument-hint: "--client <slug> <the week or channel that looks thin>"
---

Interrupt from "What Interrupts The Loop": **Content Calendar Looks Thin**.

Event: $ARGUMENTS

Work out the client first ("Which client" in CLAUDE.md) and read `clients/<slug>/profile.json`.
Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **Claude**: `content-engine` fills the calendar from `clients/<slug>/brand-os/content/hook-bank.md` and the keyword map
2. **Metricool**: `publishing-social` schedules the posts against `clients/<slug>/brand-os/social/posting-schedule.md`

Run the voice and budget gates from CLAUDE.md before anything goes out.

Check the real calendar first: `node scripts/team-api.mjs --client <slug> calendar`. Put each new draft on it with
`node scripts/team-api.mjs --client <slug> post '<json>'`; every one waits for the owner on `/approve`.
