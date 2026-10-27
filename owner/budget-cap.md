# Budget cap

_The ceiling the orchestrator checks before any spend._  
OWNER INPUT · human-led · not counted as an agent.

The Meta ad account bills in **INR**. Set the cap here and as `META_MONTHLY_CAP` on the integrations API
(and in the board's Owner levers) so the budget gate can run.

| Channel | Monthly cap (INR) | Hold and ask at |
|---|---|---|
| Meta (FB & IG) ads | _(set)_ | 90% |
| Google Ads | _(set, if used)_ | 90% |
| Tools and subscriptions | _(set)_ | 100% |

## Rules
- Any single budget increase above _(set)_ INR a day waits for the owner, even under the cap.
- Raising a cap is always an owner decision.
- At the hold line: stop new spend on that channel, keep everything else running, text the owner.
