---
description: Interrupt · DM / Lead At 11pm (ManyChat, HubSpot)
argument-hint: <the message and channel>
---

Interrupt from "What Interrupts The Loop": **DM / Lead At 11pm**.

Event: $ARGUMENTS

Send this event to the orchestrator agent first. Nothing publishes on its own.

What the board's card says happens:
1. **ManyChat**: `leads-conversations` auto-replies with `brand-os/conversation/auto-reply-scripts.md`
2. Qualify with `brand-os/conversation/routing-rules.md`
3. Wake the owner only if it is real: one-line text and a row in `queue/needs-your-ok.md`. Otherwise log it and let the owner sleep

Run the voice and budget gates from CLAUDE.md before anything goes out.
