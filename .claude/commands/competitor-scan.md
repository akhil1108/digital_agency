---
description: Re-read a client's competitors (websites, offers, products, public social) and report what changed
argument-hint: "--client <slug> [competitor name]"
---

Competitor scan. Arguments: $ARGUMENTS

Use the `market-radar` agent. Work out the client (see "Which client" in CLAUDE.md), then read
`clients/<slug>/profile.json` and `clients/<slug>/brand-os/market/competitors.md`.

For each competitor (or the one named): WebFetch their website, offers or pricing pages, new product pages, and
public social pages if reachable. Compare with the last entry in `clients/<slug>/research/competitors.md`.

1. Append what changed to `research/competitors.md` with URLs and today's date.
2. Update the "Offers seen" column in `clients/<slug>/brand-os/market/competitors.md`.
3. If a competitor launched an offer that matters, run the `/competitor-drops-a-promo` playbook for this client.
   Never name the competitor in public copy, and never match a discount without the owner.
4. Report: what changed, what it means for this client, and any proposals waiting on the owner.
