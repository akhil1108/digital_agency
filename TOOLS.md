# Tools

**Meta (FB & IG) and Google Business Profile are connected through the integrations API in `api/`**
(read, plus changes the owner approves), per client: each business's account ids live in its
`clients/<slug>/profile.json`. The rest are not connected yet. Default market is India; **TikTok is not used**. Each row says what the board tile
is for and which agent uses it. Add new platforms as adapters in `api/src/adapters/`.

| Layer | Tool | Used by | What it is for |
|---|---|---|---|
| 01 Signals | Google Search Console | search-visibility | Queries, clicks, impressions, page positions |
| 01 Signals | GA4 | search-visibility, results-roi | Sessions, conversions, landing-page performance |
| 01 Signals | Semrush | search-visibility, market-radar | Keyword demand, rank tracking, competitor ads |
| 01 Signals | Google Business Profile | reviews-reputation, publishing-social | Reviews, local posts, Q&A |
| 01 Signals | Meta (FB & IG) | publishing-social, results-roi | Organic and paid reach, boosts |
| 01 Signals | LinkedIn | publishing-social | Company page posts and analytics |
| 01 Signals | YouTube | publishing-social, results-roi | Video performance |
| 01 Signals | WhatsApp Business | leads-conversations, publishing-social | Chats, catalogue, broadcast lists (opt-in only) |
| 01 Signals | ShareChat, Moj | publishing-social | Regional-language short video, when the client's audience is there |
| 01 Signals | Competitor sites and public social | market-radar | Offers, products and prices, read by `/onboard` and `/competitor-scan` |
| 01 Signals | Brand24 | market-radar, reviews-reputation | Mentions, sentiment, competitor promos |
| 02 Record | HubSpot | leads-conversations | Contacts, deals, lifecycle stage |
| 02 Record | Airtable | content-engine | Content calendar |
| 02 Record | Google Drive / Notion | all | Asset and doc storage |
| 02 Record | Segment / Supabase | results-roi | Event stream and app data |
| Brain | Claude | all | Reasoning and writing |
| Brain | LangGraph | orchestrator | Agent runtime (optional, for production) |
| Brain | Postgres + pgvector | orchestrator | Memory |
| Brain | Midjourney, ElevenLabs | creative-studio | Visuals and voice |
| Content | Surfer, Frase, Grammarly | content-engine | SEO briefs, research, editing |
| Creative | Canva, Remotion, Figma | creative-studio | Static, video and design files |
| Engage | Metricool | publishing-social | Scheduling and ad rotation |
| Engage | WordPress | publishing-social | Blog publishing |
| Engage | ManyChat, Twilio, Front, Calendly | leads-conversations | DMs, SMS, inbox, booking |
| Reputation | Podium, NiceJob | reviews-reputation | Review requests and replies |
| Results | Looker, BigQuery, Metabase | results-roi | Reporting and margin watch |
| Research | Ahrefs, Screaming Frog, Similarweb, Google Alerts | search-visibility, market-radar | Backlinks, crawl, traffic, alerts |
