# Contributing

Thanks for helping make this kit better. The bar here is simple: **everything in this repo must come from work that was actually done on a real site.**

## What to contribute

- **Skill fixes** — a step in a `SKILL.md` that is wrong, stale, or fails on a real site. Include the site type and what actually happened.
- **New skills** — a workflow you run repeatedly for SEO work with AI agents. Follow the existing format: short intro, prerequisites, numbered steps, a "traps" section if you have scars.
- **BotView improvements** — bug fixes and new checks. BotView is zero-dependency Python (standard library only); keep it that way.

## Development setup

- **Prerequisites:** Node 20 and Python 3. (The checker tools are TypeScript/Next.js; BotView is Python.)
- **Install:** dependencies live under `tools/` — there is no `package.json` at the repo root:
  ```console
  cd tools
  npm ci
  ```
- **Verify before pushing** — from `tools/`, run the typecheck and the test suite:
  ```console
  npm run typecheck
  npm test
  ```
  For Python changes, also run the BotView smoke test from the repo root:
  ```console
  python3 tools/botview.py audit https://example.com --json > botview-smoke.json
  python3 -m json.tool botview-smoke.json > /dev/null
  ```
  and the BotView unit tests from `tools/` — they stub the network
  fetcher, so they need no network access:
  ```console
  cd tools
  python3 -m unittest test_botview test_botview_overview -v
  ```
  CI (`.github/workflows/ci.yml`) runs the same checks on every pull request: the BotView smoke test, then typecheck and the 107-test suite in `tools/`.

  > Note: `npm run typecheck` currently fails on `main` with 14 errors for the missing `@/components/SeoToolPage` and `@/components/ui` modules — a known bug (issue #35), not your change. Run it anyway so new errors in your own files are visible; the pre-existing errors are the same 14.

## How

1. Fork the repo and create a branch.
2. Make the change. For skills, keep them blunt and concrete — steps an agent can execute, not essays.
3. If you changed `tools/botview.py`, run it against at least two live sites and paste the before/after output in your PR.
4. Open a pull request describing what you changed and the real-world case behind it.

## Ground rules

- No invented metrics, case studies, or results. If a number is in this repo, it came from a real run and says when.
- No affiliate links, no tool promotions.
- Be respectful — see the [Code of Conduct](CODE_OF_CONDUCT.md).

Questions? Open an issue.
