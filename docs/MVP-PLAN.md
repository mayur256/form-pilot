# MVP completion plan

Everything left, as line items. **Agent** = I do it without asking. **Owner** = needs your hands
(logins, personal facts). Where a decision was needed I took a default; every default is in
[`DEFAULTS.md`](DEFAULTS.md) with how to change it. Status: `todo` · `doing` · `done` · `blocked`.

| ID | Item | Who | Status | Notes |
|---|---|---|---|---|
| P-01 | Merge `m5-writing` into `main` locally (never push) | Agent | done | DEF-01 |
| P-02 | M5-05 `/write` route + "Regenerate" button in the panel | Agent | done | |
| P-03 | M5-01 corrections log (`/corrections`) + panel edit → correction | Agent | done | |
| P-04 | M5-03 answer-bank suggestions + alias add (owner confirms in UI) | Agent | done | DEF-02 |
| P-05 | Corrections fix the mapping cache (corrected answers auto-apply) | Agent | done | SPEC §12 step 4 |
| P-06 | M5-06 token-reduction test (stub) | Agent | done | |
| P-07 | Live Groq check: writing sample + second-run token measurement | Agent | done | 2026-12-20: writing sample OK (828 tokens, in limits, no invented numbers). Cache gate 21% live vs 50% target: recorded in M5 audit and DEF-12 |
| P-08 | B-05 tune token-cap defaults from measured runs | Agent | done | Measured: mapping 8 fields ≈1.6k tokens, writing 2 essays ≈0.8k; the defaults (per-application and per-day caps) are far above that, so unchanged (DEF-04) |
| P-09 | B-03: two plain-HTML real fixtures (public pages saved with Playwright) | Agent | done | DEF-05, DEF-06. Public Defender (WordPress/Gravity-style) and WPForms demo, 7 + 13 fields. They exposed 5 extractor bugs (D-043) |
| P-10 | B-03: Workday / Naukri / LinkedIn Easy Apply pages | **Owner** | blocked | need your logins; B-03 closes on the total meanwhile (DEF-07) |
| P-11 | B-04: answers for the seeded answer-bank keys | **Owner** | blocked | personal facts; never invented (rule 2) |
| P-12 | M3-13 / M4-08 gates measured on the real fixture set | Agent | todo | DEF-08 |
| P-13 | M6-01 web UI served by the server: settings + answer bank | Agent | done | DEF-09 |
| P-14 | M6-02 application log with token/cost stats (`/applications`) | Agent | done | |
| P-15 | M7-01 Playwright batch runner, stops before submit, test proves it | Agent | done | DEF-10 |
| P-16 | Close-outs: M1-10, M2-12, M3-13, M4-08, M5, M6, M7 (audit files, TASKS, gates) | Agent | partly done | M2, M5, M6, M7 closed; M1, M3, M4 stay open only for the live-API measurement (P-07/P-19) and real Workday/Naukri/LinkedIn pages (P-10) |
| P-17 | Final: lint, typecheck, unit, E2E, merge to `main` locally, README/run guide | Agent | done | |
| P-19 | New `GROQ_API_KEY` in `apps/server/.env` | **Owner** | done | Added 2026-12-20; key works (`eval:live` and `eval` ran) |
| P-18 | Push `main` to `origin`, delete merged branches | **Owner** | blocked | the agent never pushes |

## Not mine to do
- **P-10**: save the application form with Chrome "Webpage, Complete" while it is open, then tell me
  and I run intake (Workday, Naukri, LinkedIn go in `--private`).
- **P-11**: fill the seeded answers in the panel or dashboard. Empty answers make the LLM return null.
- **P-18**: `git push origin main`.
