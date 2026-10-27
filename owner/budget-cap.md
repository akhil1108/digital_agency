# Budget cap

_The ceiling the orchestrator checks before any spend._  
OWNER INPUT · human-led · not counted as an agent.

The Meta ad account bills in **INR**. When you set a cap here, also set it as `META_MONTHLY_CAP` on the
integrations API so the real budget check runs. (The board's Owner levers hold simulation numbers only.)

| Channel | Monthly cap (INR) | Hold and ask at |
|---|---|---|
| Meta (FB & IG) ads | _(set)_ | 90% |
| Google Ads | _(set, if used)_ | 90% |

## Rules
- **Until a cap is set for a channel, every spend change on it waits for the owner.** There is nothing to
  compare against, so the orchestrator holds and asks instead of guessing.
- Any single boost or daily budget increase above _(set)_ INR waits for the owner, even under the cap.
- Raising a cap is always an owner decision.
- At the hold line: stop new spend on that channel, keep everything else running, text the owner.
