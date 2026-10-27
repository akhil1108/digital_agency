# Tone rules

The voice gate rejects a draft that breaks any rule in the first table. These are checked automatically by
`api/public/team-rules.js`, the one rules file shared by the board and the integrations API. The owner's
never-list (`BANNED_WORDS` on the API, "Never say" on the board) adds more, matched as whole phrases
regardless of punctuation ("no.1" also catches "No. 1").

| Rule (fails the gate) | Example that fails |
|---|---|
| No all-caps hype words (terms like BHK, HSR, BWP, HPL pass) | "MEGA wardrobe SALE" |
| No more than one exclamation mark | "Book now!!" |
| No countdown urgency | "last 2 slots", "offer ends tonight", "act now", "limited period offer" |
| No fear-based hooks | "Your wardrobe is ruining your clothes" |
| No unprovable superlatives | "#1 in Bangalore", "No. 1 wardrobe studio", "best in town" |
| No comparisons with competitors | "better than other studios", "better than <brand>", "unlike most" |

These are allowed but **always go to the owner**, because they read like a promise:

| Promise (owner approves) | Examples |
|---|---|
| Prices | "₹1,200 per sq ft", "Rs. 999", "1,200 rupees", "1.5 lakh", "20% off", "flat 10%" |
| Timelines | "installed in 45 days", "delivered in six weeks", "30-day delivery" |
| Warranties | "10 yr warranty", "10-year warranty", "lifetime-warranty hardware" |
| Free / guaranteed | "free design consultation", "guaranteed" (but not "clutter-free" or "free-standing") |
| Price claims | "lowest price", "cheapest" |

Naming a competitor at all is the owner's call: add their names to the never-list.
