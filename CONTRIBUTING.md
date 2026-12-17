# Contributing

Thanks for helping make this kit better. The bar here is simple: **everything in this repo must come from work that was actually done on a real site.**

## What to contribute

- **Skill fixes** — a step in a `SKILL.md` that is wrong, stale, or fails on a real site. Include the site type and what actually happened.
- **New skills** — a workflow you run repeatedly for SEO work with AI agents. Follow the existing format: short intro, prerequisites, numbered steps, a "traps" section if you have scars. See "Skill format" below — CI enforces it.
- **BotView improvements** — bug fixes and new checks. BotView is zero-dependency Python (standard library only); keep it that way.

## Development setup

- **Prerequisites:** Node 20 and Python 3. (The checker tools are TypeScript/Next.js; BotView is Python.)
- **Install:** from the repo root:
  ```console
  npm install
  ```
  The root `package.json` has no dependencies of its own — its `postinstall`
  installs the checker tools' dependencies under `tools/`, where the Next.js
  package lives.
- **Verify before pushing** — from the repo root, run the typecheck and the test suite:
  ```console
  npm run typecheck
  npm test
  ```
  The root scripts delegate into `tools/`; `cd tools` and running the same
  commands there works too.
  For Python changes, also run the BotView unit tests (no network) and the smoke test from the repo root:
  ```console
  python3 -m unittest discover -s tools -p "test_botview*.py" -v
  python3 tools/botview.py audit https://example.com --json > botview-smoke.json
  python3 -m json.tool botview-smoke.json > /dev/null
  ```
  CI (`.github/workflows/ci.yml`) runs the same checks on every pull request: the BotView smoke test, typecheck and the 250-test suite in `tools/`, and the SKILL.md structure check (see "Skill format" below).

## Skill format

Every `skills/*/SKILL.md` follows the same structure, so an agent can run any skill without improvising the process:

1. **Title + purpose** — a `# Title` heading, then a paragraph saying what the skill is for and when to run it.
2. **Preconditions** — a `## Preconditions` section listing everything that must be true before starting. If one is missing, the skill says to stop, not guess.
3. **Evidence rule** — a `## Evidence rule` section before the first step (technical-audit calls its variant `## Fetching rule`). It states that every claim in the output must be backed by something actually fetched or observed in the run.
4. **Numbered workflow steps** — `## Step 1`, `## Step 2`, … with no gaps, starting at 1.
5. **Output format** — a `## Output format` section showing the report shape (a step titled "Output" counts, e.g. technical-audit's Step 10).

Check it locally before opening a PR:

```bash
python3 scripts/validate-skills.py
python3 scripts/test_validate_skills.py   # unit tests for the validator itself
```

CI runs both on every push and pull request, and fails a PR that adds a skill missing any required section.

**Skills still being expanded.** While a skill is being expanded to the full format, it can be listed in `skills/.expected-incomplete`, so the validator reports it as a warning instead of failing — an in-progress expansion never breaks CI for unrelated PRs. If you finish expanding it, remove it from that file in the same PR; the validator fails if a listed skill now passes every check, so the list cannot go stale.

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
