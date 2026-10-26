# Tone rules

The voice gate rejects a draft that breaks any of these. The board and the integrations API check the
mechanical ones automatically; the owner's never-list (`BANNED_WORDS` on the API, "Never say" on the board) adds more.

| Rule | Example that fails |
|---|---|
| No ALL CAPS words (acronyms like BHK are fine) | "MEGA wardrobe SALE" |
| No more than one exclamation mark | "Book now!!" |
| No countdown urgency | "last 2 slots", "offer ends tonight", "act now" |
| No fear-based hooks | "Your wardrobe is ruining your clothes" |
| No promises without owner OK | prices, "% off", "free", delivery or installation days, warranty years, "guaranteed" |
| No naming or knocking competitors | "better than <brand>" |
