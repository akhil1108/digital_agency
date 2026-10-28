# Customising the onboarding form

The form every new business fills in is defined in one JSON file. The page (`/onboard`) draws whatever the
file describes; the API validates answers against it and turns them into `clients/<slug>/profile.json`.
Change the questions, wording, order and branding here without touching code.

- Default: `api/forms/onboarding.json`.
- Your own: put a file anywhere in the image and set `ONBOARDING_FORM=/app/forms/my-agency.json`.
- A mistake in the file stops the server at startup with the field named, so a broken form never reaches a client.
  `npm test` checks the default form too.

## Top level

| Key | What it does |
|---|---|
| `brand.name`, `brand.accent` | Name in the page header, and the accent colour (`#rrggbb`) |
| `title`, `intro` | The heading and the paragraph under it |
| `submitText`, `doneText` | The send button, and the message after sending |
| `version` | Any number or string; stored with each submission so you know which form it came from |
| `sections` | `[{ id, title, help?, fields: [...] }]`, shown in order |

## Fields

Every field has `id` (unique in the form), `label`, `type`, and optionally `help`, `placeholder`, `required`,
and `path`.

| `type` | Answer | Extra keys |
|---|---|---|
| `text`, `textarea` | text | `maxLength`, `pattern` + `patternHelp` |
| `url` | a full `http(s)://` link | `maxLength` |
| `email` | an email address | |
| `number` | a number (`25,000` and `₹25000` are accepted) | `min`, `max` |
| `select` | one option | `options` |
| `multiselect` | several options | `options`, `default` |
| `tags` | a list of short entries (typed with Enter or commas) | `max` |
| `checkbox` | ticked or not (`required` means it must be ticked) | |
| `list` | repeated rows of sub-fields (products, competitors…) | `fields`, `min`, `max`, `addText` |

`options` is a list of strings, a list of `{ "value", "label" }`, or one of two live lists:
`"packs"` (the industry packs in `api/packs/`) and `"channels"` (every supported channel; TikTok is never one).

## Where answers go: `path`

`path` is where the answer lands in the profile, as dot-separated keys: `"voice.never"`, `"budget.meta.monthlyCap"`.
Inside a `list`, sub-field paths are relative to the row (`"social.instagram"`).

- A field **without** `path` is kept under `extra.<id>`. That's the way to add your own questions (GSTIN,
  store count, preferred posting days): the team sees them in the profile and the Brand OS can use them.
- The form must still write `name`, `description`, `industry.packs`, `products` and `channels`; every profile
  needs them, and the startup check says so if one is missing.
- Profile keys the rest of the system reads: see `templates/profile.example.json`. The submitted profile is
  checked with the same validator as `scripts/build-clients.mjs`.

Never add questions for passwords, access tokens or owner keys. Accounts are connected separately.

## Adding a field type

The types live in two places: `api/src/form.js` (`clean()`, server validation) and `api/public/onboard.js`
(`control()`, how it's drawn). Add a test in `api/test/onboarding.test.js`.
