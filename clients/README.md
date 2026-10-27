# Clients

One folder per business, created by `/onboard` in Claude Code:

```
clients/<slug>/
  profile.json        the business: industry, products and links, website, competitors, audiences,
                      channels, voice, budgets, account ids, and the sources it was derived from
  research/           what /onboard and /competitor-scan read (website, product pages, competitors), with URLs and dates
  owner/              the owner's four levers: brand voice, positioning, approval bar, budget cap
  brand-os/           the playbook every department reads, generated from templates/brand-os/
  queue/              needs-your-ok.md, held-for-voice-review.md
  logs/               results.md
```

After creating or editing a profile, run `node scripts/build-clients.mjs`. It validates every profile and
updates what the board and the integrations API read. `templates/profile.example.json` shows every field.
