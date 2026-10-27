# Tone rules

The voice gate checks these automatically with `api/public/team-rules.js`: the base rules below for every
business, plus the industry packs listed in the client's `profile.json` (`industry.packs`, files in
`api/packs/`). The client's never-say list, brand terms and competitor names come from the profile too.

| Base rule (fails the gate) | Example that fails |
|---|---|
| No all-caps hype words (acronyms and the client's brand terms pass) | "MEGA SALE today" |
| No more than one exclamation mark | "Order now!!" |
| No countdown urgency | "last 2 pieces", "offer ends tonight", "limited-period offer" |
| No fear-based hooks | "your old system is ruining your business" |
| No unprovable superlatives | "#1 in Mumbai", "No. 1 brand", "best in India" |
| No comparisons or naming competitors | "better than other brands", any competitor from the profile |

| Promise (allowed, the owner approves) | Examples |
|---|---|
| Prices and discounts | "₹1,200", "Rs. 999", "1.5 lakh", "20% off", "flat 10%" |
| Timelines | "delivered in six weeks", "dispatch in 24 hours" |
| Warranties and guarantees | "10 yr warranty", "guaranteed" |
| Free / availability / stock | "free consultation", "available now", "only 3 left" |

Industry packs add rules such as cure claims (health and beauty), guaranteed returns (finance), placement
guarantees (education) and possession dates (real estate). Each client's
`brand-os/brand-brain/tone-rules.md` lists the packs it uses and what they add.
