# Fixtures (B-03): saving real forms

The accuracy gates (M2 ≥95% labels, M3 ≥90% fill, M4 combobox ≥90%) are meant to run on **10–15 real
application pages**, not on the synthetic pages Claude wrote. This is how to add them.

## 1. What to save

| Category (`--category`) | Need | Examples |
|---|---|---|
| `custom-careers` | 2+ | a company's own careers/apply page |
| `embedded-ats` | 1+ | a company page that embeds a Greenhouse or Lever iframe |
| `workday` | 1+ | one Workday step (save each step you want covered separately) |
| `naukri` | 1+ | a Naukri apply form → **`--private`** |
| `linkedin` | 1+ | a LinkedIn Easy Apply step → **`--private`** |
| `plain` | 2+ | simple server-rendered HTML forms |
| `other` | any | anything else useful |

Total target: **10–15**. Pick forms with a variety of widgets (dropdowns, radios, file upload, date).
Open each form **empty** (don't type your own answers first) and **don't submit anything**.

## 2. How to save a page (Chrome)

1. Navigate to the form so the fields you want are on screen (open dropdowns aren't needed).
2. `Ctrl+S` → *Save as type* → **Webpage, Complete** → save, e.g. `~/Downloads/acme-careers.html`
   (Chrome also creates `acme-careers_files/` next to it; keep both).
3. For multi-step flows, save each step as its own file after moving to it.

Embedded iframes (Greenhouse/Lever) are saved by Chrome inside `*_files/`; the intake picks them up.
If the form is blank in the saved copy, the page builds itself with scripts after load: save again once
the form is fully visible, or tell Claude and we'll add a different capture path.

## 3. Intake (scrub + draft)

```bash
pnpm fixtures:intake ~/Downloads/acme-careers.html --name acme-careers --category custom-careers
# LinkedIn / Naukri (PII and terms-of-service sensitive; never committed):
pnpm fixtures:intake ~/Downloads/naukri-apply.html --name naukri-apply --category naukri --private
```

What it does (`scripts/fixtures/{intake,scrub}.ts`):

- removes scripts, event handlers, remote CSS/images/links, tokens, comments, form actions;
- clears every prefilled input/textarea value;
- replaces **your** name, email, phone, city and profile URLs (read from your stored profile at run
  time, never printed or saved) and any other email/phone-looking text with the fake person's;
- **refuses to write anything** if personal data may remain; add `--secret "text"` for anything it
  missed (an employer-specific reference number, a street address…) and run again;
- writes `tests/fixtures/<name>/` (or `tests/fixtures/private/<name>/`) with a **draft** `expected.json`;
- lists "possible misses": visible controls the extractor did not turn into fields.

## 4. Review the draft (the part only a human can do)

The draft is what the extractor *thinks* is on the page. If you accept it as-is, the test only proves
the extractor agrees with itself. So, with the live page open beside `expected.json`:

1. Every `label` must be what a person reads for that field. Fix wrong ones.
2. A field the extractor invented or that isn't really a field: delete it and add its label to `absent`.
3. A field it missed (see "possible misses"): add `{ "label": "…", "type": "…" }`.
4. Set `"reviewed": true`.

Until `reviewed` is `true`, the fixture is **excluded** from every accuracy gate.

## 5. Check progress

```bash
pnpm fixtures:status       # coverage per category; exits 0 only when B-03 is complete
pnpm test:e2e              # accuracy gate over all reviewed fixtures
pnpm test                  # includes the PII guard over committed fixtures
```

Before committing, `git status` should show only `tests/fixtures/<name>/` (never `private/`).
`tests/guards/fixtures-pii.test.ts` fails the build if a committed fixture contains an email, a phone
number, a script or a remote reference.
