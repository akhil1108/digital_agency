<!-- TEMPLATE · /onboard writes this to clients/<slug>/ and fills it from profile.approvals.
     Facts come only from the owner or a cited source in research/. Guesses are marked (confirm);
     anything unknown stays (fill in). Delete this comment once filled. -->

# Approval bar

OWNER INPUT · human-led · not counted as an agent.

## Never ships on its own
Every platform change (ad pause or budget, review reply, post) is proposed through the integrations API
and waits for this client's owner on `/approve`.

## Always flagged to the owner
- Budget changes, and anything at the budget hold line
- Edge cases (delivery stalled, account problems)
- Anything that reads like a promise: prices, discounts, "free", timelines, guarantees, results, availability
  and the industry claims listed in `brand-os/brand-brain/tone-rules.md`
- A reply to a competitor's offer
- Replies to 1–3 star reviews
