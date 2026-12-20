# Defaults chosen without asking

Taken on 2026-12-13 when the owner said to finish everything and record the assumptions. Each is easy
to reverse; "Change it" says how. IDs are referenced from [`MVP-PLAN.md`](MVP-PLAN.md).

| ID | Default | Why | Change it |
|---|---|---|---|
| DEF-01 | Merge finished branches into `main` locally with a merge commit; never push | Matches how m0–m4 were merged; reversible | `git reset --hard <sha before merge>` on `main` (unpushed) |
| DEF-02 | Learning loop suggests, never writes: an edited value creates a *suggestion* (alias or new answer) the owner accepts in the panel/dashboard; accepted aliases are matched by the mapping call | SPEC §12 says "ask the user to confirm" | n/a (SPEC) |
| DEF-03 | Live Groq checks use at most ~12k tokens in total, one call each, models from `.env` | Owner asked for very frugal use of the key | Skip by not running `pnpm eval:*` |
| DEF-04 | Token-cap defaults are changed only if measured runs show the current 30k/application or 100k/day is clearly wrong | Avoid tuning from a tiny sample | `defaultSettings` in `packages/shared`; or Settings in the panel |
| DEF-05 | Real "plain HTML" fixtures come from public pages with no login, saved headless with Playwright, never submitted, kept in gitignored `tests/fixtures/private/` | Same privacy rule as the other real pages (D-036) | Delete the folders under `tests/fixtures/private/` |
| DEF-06 | The agent reviews these two by comparing the extracted labels with a screenshot of the live page and marks them `reviewed: true` with `reviewedBy: "agent (screenshot check)"` | Owner asked not to wait. Weaker evidence than a human check, so it is recorded on the fixture | Set `"reviewed": false` in the fixture's `expected.json` to exclude it from the gate |
| DEF-07 | B-03 closes on the **total** (≥10 reviewed real fixtures); the Workday, Naukri and LinkedIn category rows stay open until the owner supplies pages | Those need logins the agent cannot use | `pnpm fixtures:status` shows the open rows |
| DEF-08 | M3-13 "≥90% fill" on real pages is measured as the share of fields the pipeline can answer that it did answer, against the fake profile + answer bank, plus a manual read of the nulls. Correctness stays gated by the 18-case eval | Real pages have no ground-truth answers | `scripts` / eval harness, documented in the audit |
| DEF-09 | The dashboard is plain server-rendered HTML + a little JS served by the Fastify server on `127.0.0.1`, behind the same token (entered once, kept in `sessionStorage`); no new framework | Zero new dependencies, same trust boundary as the API | `apps/server/src/web/` |
| DEF-10 | The batch runner takes a list of URLs, opens each in Playwright with the extension loaded, scans and fills, **stops before Submit** and leaves the page open for the owner; it pauses on CAPTCHA/login (rule 7) | SPEC §16 M7 | `scripts/batch/` |
| DEF-11 | The dashboard shows dollar cost only when `TOKEN_PRICE_IN_PER_M` / `TOKEN_PRICE_OUT_PER_M` (USD per million tokens) are set in `apps/server/.env`; otherwise "n/a" | Provider prices change and the free tier costs nothing, so a built-in price table would mislead | Set the two variables and restart the server |
| DEF-12 | The live token-reduction result (21% on the synthetic mix) is recorded as a miss against the 50% target, not hidden or re-tuned; the cache stays strict (only same-value lookups) | Caching derived answers (Yes/No from a preference) could fill a stale value | Say if you want derived choices cached too, or want the gate measured on a real repeated site | **Owner confirmed 2026-12-20: keep the strict cache.**
