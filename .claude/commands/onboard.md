---
description: Set up a new client business - guided interview, research of the website, products and competitors, then the whole Brand OS
argument-hint: "[--client <slug> after a form import | business name or website, optional]"
---

Onboard a new client business. Starting point (optional): $ARGUMENTS

You are setting up a complete social media and ads team for **one business**. Everything the departments do
later is derived from what you collect and research here, so be thorough and never invent facts.

## 0. Did they fill in the onboarding form?
If `--client <slug>` is given and the client was activated in the agency console but isn't in `clients/` yet, run
`node scripts/team-api.mjs sync` first. If `clients/<slug>/profile.json` exists (from `sync` or `team-api.mjs import`), start
from it and `clients/<slug>/research/onboarding-form.json`: skip every question they already answered, ask only
for what's missing or unclear, then go on to research. Their answers count as "from the owner".
If the owner would rather fill in a form than be interviewed, create a link with
`node scripts/team-api.mjs invite "<business name>"` (needs `API_URL` and the agent `API_KEY`), give them the link,
and stop until they've sent it.

## 1. Interview the owner
Ask in a few short rounds (use AskUserQuestion where the options are clear; free text otherwise). Don't ask
for anything you can read from their website. Collect:

1. **Business:** name, what it sells, to whom, where (cities or regions in India), and in one line why customers choose it.
2. **Industry:** pick the closest packs from `api/packs/` (show their labels; more than one is fine; `general` if none fits).
3. **Website** and **product or service links**: one link per product, service or category page. If there are many, ask for the top 5–10 and the catalogue page.
4. **Competitors:** 3–5 names with website and social links. Ask what the owner thinks each does well or badly.
5. **Audiences:** who buys, and the 1–3 groups they want more of.
6. **Channels:** which of Instagram, Facebook, Threads, WhatsApp Business, YouTube, LinkedIn, X, Pinterest, ShareChat, Moj, Google Business Profile, website/blog, email, Meta ads, Google ads. **Never TikTok** (not available in India).
7. **Voice:** three words for how they should sound, anything they'd never say, brand terms written in capitals, languages (English, Hindi, regional).
8. **Promises and limits:** do they run discounts? What can be said about price, delivery or installation times, warranties, results? Anything legally sensitive in their industry?
9. **Budget:** monthly Meta and Google caps in ₹ if they know them (blank is fine: then every spend change waits for them).
10. **Accounts (optional now):** Meta ad account id, Google Business Profile account and location ids. Never ask for tokens, passwords or the owner key.

## 2. Research (cite everything)
Use WebFetch (and WebSearch to find missing official pages) on:
- the website: home, about, contact, FAQ, pricing or offers pages
- every product or service link they gave
- each competitor's website, offers and product pages, and their public social pages if reachable

Write what you learn to `clients/<slug>/research/` with the URL and date on every fact:
`website.md`, `products.md`, `competitors.md` (one section per competitor: what they sell, price position, tone,
current offers, what they post), `sources.md` (every URL you read and when). If a page can't be fetched, say so;
don't guess its contents.

## 3. Write the profile
Create `clients/<slug>/profile.json` following `templates/profile.example.json`. Slug: lowercase-dashes from the
business name. `status: "draft"`. Put every URL you used in `sources`. Products get their real names, categories
and links. Competitors get names, websites and social links (no TikTok). Then run
`node scripts/build-clients.mjs` and fix anything it reports.

## 4. Generate the Brand OS
Copy `templates/owner/`, `templates/brand-os/`, `templates/queue/` and `templates/logs/` into `clients/<slug>/`,
then fill every file from the profile and research:
- `clients/<slug>/owner/brand-voice.md`, `clients/<slug>/owner/positioning.md`, `clients/<slug>/owner/approval-bar.md`, `clients/<slug>/owner/budget-cap.md`
- `clients/<slug>/brand-os/content/product-catalogue.md` (one row per product, with its link and only facts from its page)
- `clients/<slug>/brand-os/market/competitors.md` and `audience-insights.md`
- `clients/<slug>/brand-os/brand-brain/tone-rules.md`: list this client's packs and what they add, and the never-list
- every other file: hooks, keywords, channel playbooks (only the client's channels), FAQ, schedule, visual specs

Rules: facts only from the owner or a cited source. Mark guesses _(confirm)_. Leave unknowns as _(fill in)_:
prices, timelines, warranties, results, service areas and targets are never invented. Remove the template comments.

## 5. Check and hand over
1. Run `node scripts/build-clients.mjs` again.
2. Write 3 sample posts in the brand's voice for different products and check each with the voice gate:
   `node scripts/team-api.mjs --client <slug> check "<text>"` works without the API; it uses the same rules.
   Fix the Brand OS if a natural on-brand line fails.
3. Tell the owner, briefly: what you set up, what's marked (confirm) and (fill in), the files to review first
   (`clients/<slug>/owner/brand-voice.md`, `clients/<slug>/owner/positioning.md`, `clients/<slug>/brand-os/content/product-catalogue.md`,
   `clients/<slug>/brand-os/market/competitors.md`), and that they set `status` to `"approved"` once happy.
