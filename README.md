# Job Autofill

An LLM-powered Chrome extension that reads job application forms on any site and fills them from your resume and a personal answer bank. You review every value and click Submit yourself.

## How it works
1. A local server parses your resume (PDF) into a structured profile and stores your answer bank (notice period, CTC, relocation, etc.) in SQLite.
2. On an application page, the extension scans every form field (including iframes and shadow DOM) and scrapes the job description.
3. The server asks Claude to map fields to your data, drafts tailored free-text answers, and returns a fill plan with confidence scores.
4. The extension fills the form, highlights low-confidence or missing fields, and learns from your corrections.

## Quick start
```bash
pnpm install
cp apps/server/.env.example apps/server/.env   # add GROQ_API_KEY (free tier is fine; keep caps low)
pnpm db:migrate
pnpm dev
```
Load `apps/extension/.output/chrome-mv3-dev` (from `pnpm dev`) or `apps/extension/.output/chrome-mv3` (from `pnpm build`) as an unpacked extension (`chrome://extensions` → Developer mode → Load unpacked). It loads into your real Chrome profile, not a throwaway one. Open the side panel (toolbar icon or `Alt+Shift+F`), paste the server token (printed when the server starts; also saved at `apps/server/data/token`), upload your resume, and fill in the answer bank.

> Status: M0–M7 built and tested (349 unit, 66 E2E; label accuracy 100% on 23 fixtures). Not yet verified against the live API: the Groq key must be renewed in `apps/server/.env`, then run `pnpm eval:live` (about 12k tokens). See `docs/MVP-PLAN.md` for what is left and `docs/DEFAULTS.md` for the defaults chosen on your behalf.

## Daily use
- **Fill one form:** side panel → Scan page → Map & fill → review amber/red rows → submit yourself. Consent boxes are left for you to tick.
- **Dashboard:** open `http://127.0.0.1:4317/dashboard`, paste the token. Edit answers and settings, see applications and token use. Set `TOKEN_PRICE_IN_PER_M` / `TOKEN_PRICE_OUT_PER_M` in `.env` for cost estimates.
- **Batch:** `pnpm batch urls.txt` (one URL per line). Fills each page, prints counts, leaves the tabs open for you; pauses on CAPTCHA/login; never clicks Next or Submit. Turn off "Click Next when a step is complete" first.
- **Add a form to the test set:** `pnpm fixtures:intake page.html --name x --category plain --private`, then `pnpm fixtures:status`.

## Supported platforms
Generic engine works on most forms. Dedicated adapters (in progress): Greenhouse, Lever, Ashby, Workday, iCIMS, SmartRecruiters, LinkedIn Easy Apply, Naukri, Taleo, SuccessFactors.

## Privacy
Everything runs locally. Your resume, profile and answers never leave your machine except as the minimal context sent to the Groq API for each fill.

## Docs
- `docs/SPEC.md` — full technical specification and milestones
- `CLAUDE.md` — guidance for Claude Code
