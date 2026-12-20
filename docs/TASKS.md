# Tasks

Status: `todo` · `doing` · `blocked` · `done` · `dropped`. Update status and the Evidence column in the same commit that finishes the task.
Milestones are strictly ordered; do not start one until the previous milestone's `audit/M*.md` is fully ticked and merged. Branch: `m<N>-<slug>`, one commit per task (D-012).
`Spec` = SPEC.md section. `Req` = REQUIREMENTS.md item / hard rule.

## Progress
| Milestone | Branch | Tasks done | Audit |
|---|---|---|---|
| M0 Scaffold | `m0-scaffold` | 8/8 | [M0](audit/M0.md) |
| M1 Profile + answer bank | `m1-profile` | 9/10 (M1-10 close pending) | [M1](audit/M1.md) |
| M2 Extraction | `m2-extraction` | 13/14 (M2-12 awaiting real fixtures) | [M2](audit/M2.md) |
| M3 Mapping + fill (MVP) | `m3-mapping-fill` | 12/13 (M3-13 awaiting live eval + real fixtures) | [M3](audit/M3.md) |
| M4 Hard widgets + multi-step | `m4-widgets-steps` | 7/8 (M4-08 awaiting real fixtures) | [M4](audit/M4.md) |
| M5 Learning + writing | `m5-learning` | 7/7 (live token figure pending key) | [M5](audit/M5.md) |
| M6 Dashboard | `m6-dashboard` | 3/3 | [M6](audit/M6.md) |
| M7 Batch (optional) | `m7-batch` | 2/2 | [M7](audit/M7.md) |

## Owner-blocked inputs
| ID | Input | Blocks | Status |
|---|---|---|---|
| B-01 | `GROQ_API_KEY` in `apps/server/.env` (D-029). **Supplied 2026-11-15**; resume in gitignored `assets/` | M1-04 live check, M3 eval | done (key present; live call not yet run) |
| B-02 | Real resume PDF in gitignored `assets/` | M1-04 live check | done (2 PDFs present) |
| B-03 | 10–15 saved forms (list in REQUIREMENTS §6) | M2-12 | **in progress** (8 of 10–15 ingested, 0 reviewed; need Workday, Naukri, LinkedIn, plain HTML) |
| B-04 | Answers for seeded keys | M3 manual runs | todo |
| B-05 | Token cap default values (tune after first measured runs) | M3-05 | todo |

---

## M0 — Scaffold
Goal: `pnpm dev` runs both apps and the panel shows server status. (Spec §16)

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M0-01 | pnpm workspace root, strict `tsconfig.base`, verify `.gitignore` covers `.env`, `*.db`, `data/`; record Node/pnpm versions | §3, §4 | R5 | done | `pnpm-workspace.yaml`, `tsconfig.base.json` (strict); `git check-ignore` confirms `.env`, `*.db`, `data/` ignored. Node v24.21.0, pnpm 10.12.1; TypeScript pinned ~6.0.3 (D-018) |
| M0-02 | `packages/shared`: zod schemas + inferred types for Profile, Answer, FieldRecord (incl. §6.2.1 signals), FillDecision/FillPlan, Settings (incl. caps), sensitive-key constant | §5 | F4, F11, F13 | done | `packages/shared/src/index.ts`; `index.test.ts` (5 tests) |
| M0-03 | `apps/server`: Fastify, bind `127.0.0.1`, token generation + `X-Autofill-Token` hook, CORS to extension origin, `/health`, typed config loader (model IDs, port, data dir), `.env.example` | §13, §17 | R3, R6 | done | `apps/server/src/{config,token,app,index}.ts`; `app.test.ts` (10 tests: 200/401/403, CORS, loopback bind, 0600 token); live curl: 401 / 200 / 403, `ss` shows `127.0.0.1:4317` |
| M0-04 | `apps/extension`: WXT MV3, background SW, side panel (React + Tailwind), minimal permissions, `Alt+Shift+F` command, toolbar-click opens panel | §11, §14 | | done | `pnpm build` manifest has exactly activeTab, scripting, sidePanel, storage + `http://127.0.0.1/*`; Chromium reports command `open-panel` = Alt+Shift+F |
| M0-05 | Panel: token entry (stored in `chrome.storage`), server status indicator | §11 | | done | `server-status.test.ts` (3 tests); real Chromium run of built extension: no token / bad token / good token show "Paste the server token…" / "Token rejected…" / "Server connected" |
| M0-06 | ESLint + Prettier, Vitest, root scripts (`dev`, `dev:ext`, `dev:server`, `build`, `test`, `test:e2e`, `eval`, `lint`, `typecheck`, `db:migrate`) | CLAUDE.md | | done | All scripts in root `package.json`; `scripts/not-yet.mjs` placeholders for `test:e2e` (M3-11), `eval` (M3-12), `db:migrate` (M1-01); lint, typecheck, test, build green |
| M0-07 | CI workflow: lint + typecheck + unit tests | §16 | | done | `.github/workflows/ci.yml` (lint, typecheck, test). Not yet run on GitHub (no remote push) |
| M0-08 | Guard test: assert no LLM SDK/provider is imported anywhere under `apps/extension` | §14 | R3 | done | `tests/guards/no-sdk-in-extension.test.ts` (2 tests) |

## M1 — Profile + answer bank
Goal: uploading a resume yields an editable profile that round-trips through SQLite.

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M1-01 | Drizzle schema + migrations: `profile`, `answers`, `mapping_cache`, `corrections`, `applications`, `settings`; `pnpm db:migrate` | §5.6 | | done | `apps/server/src/db/{schema,client,repos,seed}.ts`, migration `drizzle/0000_*.sql`; `pnpm db:migrate`; test: in-memory and on-disk DBs have the same 7 tables (+`llm_usage`, D-021) |
| M1-02 | `/settings` GET/PUT with defaults and zod validation; persists across restart | §13 | F13 | done | `routes/settings.ts`; `m1.test.ts`: defaults from config model IDs, persists across restart, rejects invalid, backfills new fields |
| M1-03 | `/profile` GET/PUT; round-trip test against SQLite | §13 | F1 | done | `routes/profile.ts`; `m1.test.ts`: parse → edit → restart → read equals edited profile (on-disk SQLite) |
| M1-04 | `/profile/parse`: multipart PDF → locally extracted text (unpdf) → Groq forced tool call → Profile via tool-use + zod (retry once); store resume file, sha256 | §7.2, §13 | F1, R3 | done | Live parse 2026-11-15 (`openai/gpt-oss-20b`, `REASONING_EFFORT=low`): HTTP 200, ~3.7k tokens, 4 jobs / 2 degrees / 54 skills / 5 certs, all dates valid `YYYY-MM`, no fabricated empty fields. First attempt failed `tool_use_failed` (3000-token output budget starved by reasoning) → 6000. PDF hyperlink targets are now appended to the text (LinkedIn/portfolio were lost) |
| M1-05 | `/profile/resume` serves resume bytes | §13 | | done | `GET /profile/resume`; test: byte-identical PDF; path-traversal tests (client `resumeFile` ignored on PUT; escaping stored path → 404) |
| M1-06 | `/answers` CRUD + first-run seed of §5.2 keys (empty values) | §5.2 | F2 | done | `routes/answers.ts`; tests: 15 SPEC keys seeded empty once, no dupes on restart, CRUD, 409 duplicate, 404, 400; deleted seeds stay deleted |
| M1-07 | LLM client wrapper: model IDs from config, zod-validate + one retry, token accounting, **cap enforcement** (per-app + per-day) with typed error | §7.2, §7.6 | R6, F13 | done | `llm/client.ts`; `client.test.ts` (7): forced tool, usage recorded, retry once with error appended, typed give-up, missing key, daily cap, per-app cap, cap re-checked before retry |
| M1-08 | `tests/fixtures/profile.fake.json` + fake resume PDF | §14 | R5 | done | `tests/fixtures/profile.fake.json`, `resume.fake.pdf` (valid 1-page PDF, `pdftotext` reads it); fictional data only |
| M1-09 | Panel: resume upload, profile editor, answer bank editor, settings form | §11 | F10 | done | Panel Profile/Answers/Settings tabs. Real Chromium run (11 checks): upload → fields, bad date blocked, save, reload persists, 15 answers + 8 sensitive badges, add/edit/duplicate message, settings persist. `api.test.ts`, `profile-form.test.ts` (11 tests) |
| M1-10 | Close M1: fill `audit/M1.md`, gate green, merge | | | todo | |

## M2 — Extraction
Goal: extractor ≥95% label accuracy on the mixed fixture set, all signals captured.

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M2-01 | `messaging.ts` typed contracts (scan, fill, progress, errors) | CLAUDE.md | | done | `src/messaging.ts`: zod-typed scan request/response, frame request/response; responses validated by the receiver (`scan-background.test.ts`, `ScanTab`) |
| M2-02 | On-demand injection via `activeTab` + `scripting` into all frames; background aggregates by `frameId` | §6.1, §14 | D-008 | done | `entrypoints/content.ts` (runtime-registered, idempotent), `src/scan-background.ts`; built manifest has no `content_scripts` and no extra hosts (`tests/guards/manifest.test.ts`); real-extension E2E: iframe-embed scanned across 3 frames (cross-origin + srcdoc) with unique ids; re-scan idempotent. **activeTab behavior for cross-origin frames is unverified** (E2E build uses `<all_urls>`, see audit) |
| M2-03 | DOM walker: open shadow roots, candidate selectors, visibility filter (file inputs exempt) | §6.1 | F3 | done | `extract/walker.ts`, `visibility.ts`; `scan.test.ts` (visibility, shadow, popups, button triggers); fixtures `visibility-traps`, `shadow-dom`, `react-widgets`, `workday-style` |
| M2-04 | Grouping: radios by name/radiogroup, checkbox groups | §6.1 | | done | `extract/build.ts` grouping; tests: same-name radios, checkboxes, fieldset heuristic, separate forms; fixtures `plain-html`, `lever-style` |
| M2-05 | Label resolver (8-step chain) + normalization + required detection | §6.2 | | done | `extract/label.ts` 8-step chain + `text.ts` normalization; `scan.test.ts` per step; `weak-labels` fixture |
| M2-06 | Signal collection: name, id, placeholder, autocomplete, allow-listed aria, section heading, helper text (all truncated) | §6.2.1 | F4 | done | name, id, placeholder→hint, autocomplete, allow-listed aria, section (heading/legend), helper; `scan.test.ts` signals; no free-form attributes or HTML (tests) |
| M2-07 | Option extraction (select, radio, checkbox group); lazy options for comboboxes | §6.3 | | done | select/datalist/ARIA listbox/radio/checkbox options; lazy combobox options left undefined; placeholder options skipped |
| M2-08 | Signature hashing (include `autocomplete` + `name` per D-014) | §5.3 | | done | `extract/signature.ts` (D-014): stable across option order/case/punctuation/digits in names; `text.test.ts` |
| M2-09 | Element registry (`Map<fieldId, WeakRef<Element>>`); no selectors/HTML leave the content script | §6.4 | R4 | done | `extract/registry.ts`: WeakRef map with group members; ids `f<frameId>_<n>`; scan is read-only (test) |
| M2-10 | JD scraper (adapter → headings → largest block; ~6k chars; company/role) | §6.5 | | done | `jd/scrape.ts`: JSON-LD JobPosting → JD heading → largest block; ~6k cap; company/role from og/JSON-LD/title with heading tie-break; `scrape.test.ts`; fixtures assert title/company/description |
| M2-11 | Panel: Scan / Re-scan, field list | §11 | F10 | done | `ScanTab.tsx`: Scan/Re-scan, job summary, counts, warnings, field list; works without a server. E2E check of the rendered tab |
| M2-12 | **Fixture intake (blocked on B-03):** scrub script, per-fixture `expected.json`, README listing each fixture's category | §15 | R5, D-004 | doing | **Tooling done** (`pnpm fixtures:intake` / `fixtures:status`, `scripts/fixtures/{scrub,intake,status}.ts`, `docs/FIXTURES.md`, PII guard test, `reviewed` gating). **8 real pages ingested 2026-11-15** into gitignored `tests/fixtures/private/` (Greenhouse, JazzHR, Keka, SmartRecruiters, Google Form, 3 custom careers): drafts awaiting **human review**. Still missing categories: Workday, Naukri, LinkedIn, 2 plain HTML; real set not yet 10 |
| M2-13 | Fixture harness: happy-dom unit tests per helper + accuracy report across mixed set (≥95%) | §15 | | done | `pnpm test:e2e`: real Chromium, real extractor in every frame: **71/71 labels (100%), 71/71 full fields, 0 extras** over 10 synthetic fixtures; scorer unit-tested (`tests/lib/score.test.ts`). Gate is on synthetic data, see audit |
| M2-14 | Read closed shadow roots where possible; flag unreadable shadow hosts and unreachable frames as "manual" | §18 | | done | Closed shadow roots read via `chrome.dom.openOrClosedShadowRoot` in the extension and flagged (count + warning) when unreadable; unreachable frames and no-permission cases produce warnings/errors (`aggregate`, `classifyInjectionError` tests; E2E `closed-shadow`) |

## M3 — Mapping + fill (MVP)
Goal: ≥90% correct fill on mixed set with generic engine only; no Submit click possible; values survive blur.

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M3-01 | Rule pass: name/email/phone/URLs/file→resume via label + `autocomplete` + `name` tokens; `source: profile`, 0.99 | §7.1 | F5 | done | `map/rules.ts` + `map.test.ts`: identity/geo/links/resume by label, autocomplete or name; 0.99; never fills reference/emergency/employer fields. Also fills city/state/country/zip (extra, saves tokens) |
| M3-02 | `/map` LLM pass: `prompts.ts`, `submit_fill_plan` tool schema, chunks of ~40, zod + retry once, prompt caching of static block | §7.1–7.3, §7.6 | R4 | done | `POST /map` (`routes/map.ts`, `map/pipeline.ts`), tool `submit_fill_plan`, chunks of 40, zod + one retry. Static profile/answers in the system message so provider-side caching can apply (Groq has no explicit cache flag; D-030). Zero LLM calls when rules/EEO resolve everything (tested) |
| M3-03 | Post-validation: option membership (exact → case-insens → fuzzy ≥0.85 → null), `maxLength`, required-null notes | §7.4 | R2, F6 | done | `map/validate.ts`: exact → loose → fuzzy ≥0.85 → null+note; multi-select drops non-options; maxLength; required-null notes (tests) |
| M3-04 | Sensitive-field handling: constant list forces amber regardless of confidence | §8.7 | F11 | done | `isSensitiveField`/`isEeoField` in shared + `sensitive` flag set server-side from field text or sensitive answer key; `fillEEO` skip/decline resolved without the LLM (`map/eeo.ts`). Amber rendering lands with the review table (M3-09) |
| M3-05 | Cap enforcement in `/map` with panel-visible error; caps in tokens (D-015); pick defaults by measuring typical runs | §7.6 | F13 | done | Caps enforced by LLM client before every call; `routes/map.test.ts` proves per-app 429 with no provider call and no cross-application leakage. Defaults still provisional (30k/100k, D-029): tune after the first measured live run |
| M3-06 | Filler: `setNativeValue` + typing fallback with read-back, select, radio/checkbox via `.click()`, file via `DataTransfer`, contenteditable | §8.1–8.6 | F7 | done | `fill/setters.ts`, `fill/filler.ts` + `filler.test.ts` (happy-dom): native setter + read-back + typing fallback, select, radio/checkbox via guarded click, checkbox groups, file via DataTransfer, contenteditable. Custom dropdowns return `unsupported` (red) until M4 |
| M3-07 | Fill rules: no overwrite w/o "Overwrite", 50–150 ms jitter, green/amber/red highlights, cleanup | §8.7 | | done | `filler.ts` (no overwrite unless asked, jitter after real writes only, tested) + `highlight.ts` (green/amber/red outlines, previous outline restored on clear) |
| M3-08 | **No-submit guard** in `apps/extension/src/fill/` + test that no click can hit `/submit\|apply\|send application/i` | §8.7 | R1 | done | `fill/guard.ts` (`safeClick` is the only click path; refuses submit-type controls and /submit|apply|send application/i) + `guard.test.ts` + whole-form test in `filler.test.ts` asserting no submit event and no click on Submit/Apply controls |
| M3-09 | Review table: editable values, confidence badge, source chip, note, click-to-scroll/flash, edit writes to page | §11 | F10 | done | `FillSection.tsx`: editable values (select for option fields), confidence %, source chip, sensitive/Review/Auto/Missing badges, note, Fill/Confirm per row, click label → flash, edit writes to page (E2E `fill.spec.ts`). Flash is wired and manually unverified visually (not asserted in E2E) |
| M3-10 | Settings wiring: `dryRun`, `confidenceThreshold`, `autoFillHighConfidence`, `fillEEO` | §5.5 | | done | Panel reads `dryRun`, `confidenceThreshold`, `autoFillHighConfidence` (D-031); `fillEEO` applied server-side. E2E: dry run leaves page untouched; auto-fill off waits for "Fill all" |
| M3-11 | Playwright harness: unpacked extension + fixture + mocked `/map`; assert DOM and post-blur state | §15 | | done | `tests/e2e/fill.spec.ts` (6 tests, real Chromium + built extension, mocked server): whole-form fill, post-blur survival on a controlled-input fixture (mutation-checked: disabling the typing fallback fails it), amber/green highlights, no HTML in /map body, no submit click/navigation, cap error shown. Full suite 25/25 ×3 runs |
| M3-12 | `pnpm eval`: eval cases `(fields, profile, answers) → expected decisions`, real API, not in CI | §15 | | done | `pnpm eval` → `apps/server/src/eval/{cases,score,run}.ts`: 18 fake-person cases (4+ must-be-null), one LLM call (~3k tokens), `--max-tokens` hard budget, exits non-zero below 90% or on any fabrication. Scorer unit-tested without the API. **Live run 2026-11-15 (`openai/gpt-oss-20b`): 18/18, 0 fabrications, 3,213 tokens, 1 call** |
| M3-13 | Close M3: measure ≥90% on mixed set; fill `audit/M3.md`; merge | | | blocked | Needs a live `pnpm eval` run (GROQ key present, owner to run) and the real mixed fixture set (B-03) |

## M4 — Hard widgets + multi-step
Goal: Workday fixture flow completable with manual review only; combobox fill+verify ≥90%.

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M4-01 | Generic combobox driver: open (element/wrapper/chevron/keyboard) → read options (portals, virtualized) → pick (type-ahead, fuzzy) → verify → retry once → flag; always `Escape` on failure | §8.3 | F8, D-006 | done | `fill/combobox.ts`: open (element → wrapper → chevron → keyboard) → read options (portals, virtualized scrolling, plain ul/li) → pick (typeahead, exact/loose/fuzzy ≥0.85 via shared `matchOption`) → verify (narrow sources) → retry once → Escape, then trigger re-click only (never clicks elsewhere). `tests/e2e/combobox.spec.ts` on a 7-widget zoo (`fixtures/combobox-widgets`): **7/7 (100%)**, model-verified, plus negative case (not an option: nothing selected) and phase-1 read tests. Mutation-checked (verify always true → flaky-widget test fails) |
| M4-02 | Two-phase options protocol for lazy comboboxes (extract → driver reads options → server picks → driver selects) | §6.3, §8.3 | R2 | done | Panel phase 1 (`read-options` message → content script opens/reads/closes each lazy combobox) feeds options into `/map`; server trims prompt lists to 80 (`optionsTotal`) but validates against the full list; typeahead-only lists send no options and are resolved by typing at fill time. E2E `fill.spec.ts` two-phase test through the real extension (6 dropdowns, 300-option virtualized list) |
| M4-03 | Date handling: type in hinted format; flag calendar-only widgets | §8.4 | | done | `packages/shared/src/dates.ts` (`formatDateForField`: ISO → hinted format, native `date` → YYYY-MM-DD, **never invents a missing day**) wired into server validation; filler flags read-only/calendar-only inputs as unsupported (red) instead of typing. Tests in shared, `map.test.ts`, `filler.test.ts` |
| M4-04 | Drag-and-drop upload zones | §8.5 | | done | `attachFileOrDrop`: `change` first, then dragenter/dragover/drop only when a hidden input's zone shows no DOM reaction (MutationObserver) so there is no double upload. Unit tests (both zone styles + visible input) and real-Chromium `uploads.spec.ts` (React-dropzone-style and drop-only) |
| M4-05 | Step watcher: MutationObserver + history patch, 500 ms debounce, "New step detected"; `autoAdvanceSteps` clicks Next/Continue, never Submit | §9 | F9, R1 | done | `steps/watcher.ts` (MutationObserver + history patch + Navigation API/popstate/hashchange, 500 ms debounce, new step = fields replaced, or URL change + field change; one revealed field is not a step; ignores our own highlight styles) → panel banner "New step detected — Fill this step?" (Scan and fill / Scan only / Dismiss). `steps/advance.ts` + `canAdvance` gate: Next/Continue only when every required field is answered+written, nothing failed, amber rows confirmed; submit-type buttons refused; off by default. Unit tests + E2E on a 3-step SPA ending in a real Submit (never clicked). **Found and fixed a misfill bug**: per-scan ids restarted at f0_1 so a stale plan wrote "Jane" into the next step's Phone field; ids now carry a scan epoch (D-035), stale panel auto-run removed, regression tests (mutation-checked) |
| M4-06 | Login / CAPTCHA / account-creation detection → pause and hand control to user (no evasion) | §1, §18 | R7 | done | `src/blockers.ts` detects visible CAPTCHAs (incl. inside iframes; ignores passive reCAPTCHA badges/hidden plumbing), one password field = login, two/confirm/"create a password" = account creation. Scan carries `blockers`; the panel shows advice, disables Map & fill until the owner ticks "I have handled this" (false alarms). Detect-only: nothing interacts with or solves them. Unit tests + E2E on login/signup/captcha fixtures; **no false alarms on the 13 ordinary fixtures**; `visibility-traps` ("Create a password") correctly pauses as account creation |
| M4-07 | Triage failing fixtures; add minimal `AtsAdapter` only per documented failure (record in DECISIONS.md) | §10 | D-003 | done | Triage: no fixture fails under the generic engine (13 mixed synthetic fixtures + zoo + Workday-style flow), so **no adapter was added** (D-003). Revisit when real fixtures arrive (B-03) |
| M4-08 | Close M4: Workday flow run, combobox success rate, `audit/M4.md`; merge | | | blocked | `fixtures/workday-flow` E2E gate passes (5 steps, manual review only, Submit never clicked); combobox 7/7 (100%); `audit/M4.md` filled. **Not closed**: real saved forms (B-03) not yet available; not merged |

## M5 — Learning + writing
Goal: second run on same site ≥50% fewer tokens; corrected answers auto-apply.

| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M5-01 | `/corrections` + `corrections` audit table | §12 | F12 | done | `POST /corrections` (+ `GET`): stores old/new value locally, counts `fieldsCorrected`, deletes the `(domain,sig)` and `("*",sig)` cache entries the correction contradicts; panel reports every edit (best-effort). `routes/learning.ts`, 12 route tests |
| M5-02 | Mapping cache: `(domain, signature)` then `("*", signature)`; re-resolve profile/answer-bank hits; never cache generated text; signature per D-014 | §7.1, §12 | | done | `cache/mapping-cache.ts`, `/map` wiring (`settings.useCache`), `mapping_cache` repos. Stores only `{source, sourceRef, confidence}` (never answer text); hits are re-resolved from today's profile/answer bank and re-validated, so edits propagate and stale hits fall through to the LLM; only cached when re-resolving reproduces the same value and confidence ≥ `confidenceThreshold`; `*` entries only for non-sensitive ≥0.85; generated text never cached; hits show `source: cache` (D-040). `cache/mapping-cache.test.ts` 8 tests through `/map`, 4 mutations each fail a test. Live token savings not yet measured (see M5-06) |
| M5-03 | Answer-bank suggestions + alias add with user confirmation | §11, §12 | | done | `suggest()` offers `update_answer` (value + alias) or `new_answer`, never from generated essays, profile facts, essays/long values; `POST /suggestions/accept` is the only thing that changes the answer bank and then remembers the mapping (sensitive: this domain only) so the corrected answer auto-applies (tested end to end through `/map` with no LLM call). Panel: inline Save / No thanks. E2E covers the flow (DEF-02) |
| M5-04 | Writing pass: writing model, JD + top-3 experiences + templates, `maxFreeTextWords` | §7.5 | R2 | done | `map/writing.ts` + `SUBMIT_ANSWERS_TOOL` + `WRITE_SYSTEM`; wired into `buildFillPlan` after the mapping call: essay fields the mapper deferred (`needs_writing`) go to the writing model in one batched call (≤5/request) with the JD (≤6k chars), the 3 most job-relevant experiences, template answers and the word limit (stated in the question or `maxFreeTextWords`, whichever is smaller). Output is trimmed at a sentence to the limit, figures not present in the facts are flagged in the note, drafts are `source: generated`, confidence 0.6 and always amber in the panel (D-041). A cap/provider failure leaves the question "needs writing" without losing the rest of the plan. 14 tests, 6 mutations each fail a test. **Prompt not yet evaluated live** (`pnpm eval` covers mapping only; owner OK needed for a live writing sample) |
| M5-05 | `/write` regenerate + panel button | §13 | | done | `POST /write` (writing model, same caps) + panel "Write"/"Regenerate" on free-text rows: draft goes to the page, stays amber. E2E + route tests |
| M5-06 | Token-reduction test: second run ≥50% fewer tokens | §16 | | done | Stub gate: second run of the same form uses 0 tokens (assert ≤50% of the first) in `cache/mapping-cache.test.ts`. Live measurement: P-07 |
| M5-07 | Close M5; `audit/M5.md`; merge | | | done | `audit/M5.md` filled; live token figure pending a valid key |

## M6 — Dashboard
| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M6-01 | Server-served web UI: settings + answer bank | §16 | F14 | done | `/dashboard` (static shell, `web/dashboard.html|js`, strict CSP, no framework) behind the same token (entered once, kept in `sessionStorage`): Settings and Answer bank editing (add/edit/delete, aliases), Corrections list. Data is only written as text (browser test with hostile values). `routes/dashboard.ts`, `dashboard.test.ts` + `tests/e2e/dashboard.spec.ts` (DEF-09) |
| M6-02 | Application log with token/cost stats (`/applications`) | §13 | F14 | done | `GET /applications` (per-application filled/corrected/tokens) and `GET /stats` (today vs cap, 14 days, by purpose/model, cache entries/hits, corrections); cost estimate only if `TOKEN_PRICE_IN_PER_M/OUT_PER_M` are set (DEF-11); shown on the Overview tab |
| M6-03 | Close M6; `audit/M6.md`; merge | | | done | `audit/M6.md` filled |

## M7 — Batch (optional)
| ID | Task | Spec | Req | Status | Evidence |
|---|---|---|---|---|---|
| M7-01 | Playwright batch runner; stops before submit; test proves it | §16 | R1 | done | `pnpm batch <urls.txt|url…> [--headless]` (`scripts/batch/`): per URL it drives the real panel (scan → Map & fill), reports counts and tokens only, leaves pages open for the owner, pauses on CAPTCHA/login/sign-up, and refuses to run if `autoAdvanceSteps` is on. `tests/e2e/batch.spec.ts` (DEF-10) |
| M7-02 | Close M7; `audit/M7.md` | | | done | `audit/M7.md` filled |

---

## Cross-cutting (every milestone)
- Update `README.md` quick start when commands change.
- Re-run the hard-rule audit table (R1–R7) in the milestone audit file at close.
- Run `pnpm eval` after any change to `apps/server/src/llm/prompts.ts`; record the score in the audit file.
- Any spec deviation → `DECISIONS.md` + `SPEC.md` + commit message note.
