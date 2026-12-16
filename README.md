# SEO Agent Tools

[![CI](https://github.com/loophalt/seo-agent-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/loophalt/seo-agent-tools/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**19 checker tools + 10 agent skills + BotView** — the open-source toolkit behind [frinjo.me/seo](https://frinjo.me/seo).

Instead of one generic "SEO score", SEO Agent Tools splits the work the way a
real SEO team does: one orchestrator agent runs the audit and dispatches 14
specialist agents, each with a narrow job, a concrete checklist and a fixed
output format. Every finding must be backed by evidence actually fetched in
that run — no guessed metrics, no invented figures.

**Try the tools live:** [frinjo.me/seo](https://frinjo.me/seo) — paste a URL,
get a report. No sign-up.

**Docs site:** [loophalt.github.io/seo-agent-tools](https://loophalt.github.io/seo-agent-tools/) — the 19 tools, the 10 skills and BotView on one page.

> This repo is the merged home of the former **seo-agent-kit** (skills +
> BotView), consolidated here on 2026-11-30 so everything lives in one place.

See [CHANGELOG.md](./CHANGELOG.md) for the release history.

## The 19 tools

| # | Tool | What it does | Live tool |
|---|------|--------------|-----------|
| 1 | Technical SEO Checker | Crawlability, status codes, canonicals, HTTPS and indexability checks for any URL | [Open](https://frinjo.me/technical-seo-checker) |
| 2 | Schema Checker | Detects and validates JSON-LD structured data against each type's required properties | [Open](https://frinjo.me/schema-checker) |
| 3 | Sitemap Checker | Validates sitemap XML, URL coverage, status codes and lastmod freshness | [Open](https://frinjo.me/sitemap-checker) |
| 4 | On-Page SEO Checker | Titles, meta descriptions, heading structure and keyword placement, page by page | [Open](https://frinjo.me/on-page-seo-checker) |
| 5 | Meta Tag Checker | Audits title, description, Open Graph, Twitter cards and robots meta tags | [Open](https://frinjo.me/meta-tag-checker) |
| 6 | Robots.txt Checker | Reviews robots.txt rules, the sitemap declaration and AI-crawler access | [Open](https://frinjo.me/robots-txt-checker) |
| 7 | AI Readiness Checker | GEO checks: llms.txt, AI crawler access, entity clarity and how citable your pages are | [Open](https://frinjo.me/ai-readiness-checker) |
| 8 | Image SEO Checker | Alt text, file weight, modern formats and dimension attributes across your pages | [Open](https://frinjo.me/image-seo-checker) |
| 9 | Local SEO Checker | NAP consistency, local business schema and location-page quality | [Open](https://frinjo.me/local-seo-checker) |
| 10 | Backlink Checker | Referring domains, anchor-text mix and toxic-link patterns | [Open](https://frinjo.me/backlink-checker) |
| 11 | Competitor Checker | Compares your pages against the pages actually outranking you | [Open](https://frinjo.me/competitor-checker) |
| 12 | Internal Link Checker | Finds orphan pages, thin link profiles and broken internal links | [Open](https://frinjo.me/internal-link-checker) |
| 13 | Content Brief Generator | Turns a winning keyword into a ready-to-write content brief | [Open](https://frinjo.me/content-brief-generator) |
| 14 | Keyword Traffic Checker | Keyword demand and live ranking-signal checks before you commit to a topic | [Open](https://frinjo.me/keyword-traffic-checker) |
| 15 | Heading Structure Checker | H1 discipline, skipped levels, empty and over-long headings, with the full outline | [Open](https://frinjo.me/heading-structure-checker) |
| 16 | Readability Checker | Flesch reading ease, grade level and sentence length over the page's visible text | [Open](https://frinjo.me/readability-checker) |
| 17 | SERP Preview Checker | Title/description pixel width and truncation risk, with the snippet as Google shows it | [Open](https://frinjo.me/serp-preview-checker) |
| 18 | Security Headers Checker | HSTS, CSP, clickjacking, MIME-sniffing, referrer and permissions headers, scored | [Open](https://frinjo.me/security-headers-checker) |
| 19 | Hreflang Checker | Hreflang alternates, x-default, language-code validity, duplicates and self-reference for multilingual sites | [Open](https://frinjo.me/hreflang-checker) |

## How the agent suite works

```
                ┌─────────────────────────┐
                │   SEO Audit Agent        │  orchestrator
                │   scope → fetch → score  │
                └────────────┬────────────┘
                             │ dispatches
   ┌──────────┬──────────┬───┴────┬──────────┬──────────┬─────────┐
   ▼          ▼          ▼        ▼          ▼          ▼         ▼
Technical  Content    Schema   Sitemap   Performance  AI Search  Local
Backlinks  On-Page    Images   Keywords  Competitor   Internal   Brief
```

1. **Scope** — confirm the domain and build the page inventory from the sitemap.
2. **Baseline fetch** — homepage, robots.txt, sitemap and representative pages,
   with status codes, redirect chains and response times recorded.
3. **Dispatch** — each specialist agent runs its checklist (see
   [`agents/SKILL.md`](agents/SKILL.md)) and returns findings in a shared
   format: severity, evidence, fix.
4. **Verify** — a problem is only reported if this run's fetches prove it.
5. **Score & prioritize** — findings merge into one SEO Health Score and a
   phased action plan (Week 1 critical → Weeks 2–3 high impact → Month 2
   content & authority → ongoing monitoring).

### Scoring weights

| Category | Weight |
|---|---|
| Technical SEO | 22% |
| Content Quality | 23% |
| On-Page SEO | 20% |
| Schema / Structured Data | 10% |
| Performance (Core Web Vitals) | 10% |
| AI Search Readiness | 10% |
| Images | 5% |

Severity scale: **Critical** (blocks indexing — fix now) · **High** (suppresses
rankings — fix within a week) · **Medium** (fix within a month) · **Low**
(backlog polish).

## Skills (`skills/`)

Ten agent skills an AI agent (Claude Code, or any agent that reads
markdown instructions) can follow. Every skill is now a full end-to-end
workflow in the validated format — they each run in production on real
sites, built from real workflows, not theory.

| Skill | What it does | Status |
|---|---|---|
| [technical-audit](skills/technical-audit/SKILL.md) | Crawl health: status codes, titles/meta/canonical, sitemap, robots, HTTPS, redirect chains | Full workflow |
| [ai-visibility](skills/ai-visibility/SKILL.md) | GEO/AEO audit — can ChatGPT, Claude and Perplexity actually read and cite your site? | Full workflow |
| [llms-txt](skills/llms-txt/SKILL.md) | Write an `llms.txt` AI tools will actually use — real links, key facts, no bare paths | Full workflow |
| [schema-gaps](skills/schema-gaps/SKILL.md) | Find missing JSON-LD by site type and validate what you ship | Full workflow |
| [local-seo](skills/local-seo/SKILL.md) | Google Business Profile + citation consistency checklist (legal-directory edition included) | Full workflow |
| [content-clusters](skills/content-clusters/SKILL.md) | Validate a topic cluster from your own Search Console data before writing a word | Full workflow |
| [programmatic-seo](skills/programmatic-seo/SKILL.md) | Build search pages at scale from structured data — pilot first, scale on evidence | Full workflow |
| [ecommerce-seo](skills/ecommerce-seo/SKILL.md) | Money pages, facet traps, dead products, schema and feed consistency for stores | Full workflow |
| [gsc-regex](skills/gsc-regex/SKILL.md) | Filter GSC Performance to buyer-intent queries with one regex | Full workflow |
| [brand-mentions](skills/brand-mentions/SKILL.md) | Build the third-party footprint AI answers are assembled from | Full workflow |

## BotView (`tools/botview.py`)

A zero-dependency Python 3 auditor for **AI visibility**: whether ChatGPT,
Claude, Perplexity and other AI tools can read, understand and cite your site.
Scores any site out of 100 — llms.txt presence and link quality, AI-crawler
access in robots.txt, structured data, readable-text ratio. Also `view` (see a
page the way an LLM reads it), `generate` (draft an llms.txt from a
sitemap), and `overview` (crawl a sample of up to 150 sitemap URLs and report
a site-wide Health Score with the top recurring issues — parity with the
Site Overview mode at [frinjo.me/botview](https://frinjo.me/botview)).
Full docs: [`tools/PYTHON-TOOL-README.md`](tools/PYTHON-TOOL-README.md).

```bash
python3 tools/botview.py audit https://example.com
python3 tools/botview.py overview https://example.com
```

## Development

The tools live in `tools/` and are developed standalone — install, typecheck
and test from the repo root:

```bash
npm install         # installs the tools/ dependencies (the root package.json
                    # delegates into tools/, where the Next.js package lives)
npm run typecheck   # tsc --noEmit
npm test            # compiles src/lib + tests, runs them with node:test
```

Prefer working inside `tools/` directly? `cd tools` and the same three
commands work there.

`tools/package.json` pins Next.js + React (the versions the code's App Router
usage needs) and `tools/tsconfig.json` wires up the `@/*` path alias the
pages import through. The test suite covers the analyzer library in
`tools/src/lib` — 135 tests (`analyzers.test.ts`, `robots-rfc9309.test.ts`,
`seo-tools.test.ts`, `new-tools.test.ts`), all passing. CI (`.github/workflows/ci.yml`) runs the
same typecheck and tests on every push to `main` and every pull request, plus
a BotView smoke test (`python3 tools/botview.py audit https://example.com
--json` must exit 0 with valid JSON). Issue and pull-request templates live
in `.github/`.

> Note: the 17 tool pages and `SeoToolRunner` import two shared UI modules
> — `@/components/SeoToolPage` (the page shell) and `@/components/ui`
> (the button primitives) — which now live in `tools/src/components/`, so
> `npm run typecheck` passes on the whole `tools/` package.

## Repository contents

- [`agents/SKILL.md`](agents/SKILL.md) — the complete agent suite: the
  orchestrator workflow plus all 14 specialist playbooks with their full
  checklists. Drop it into your own AI assistant setup and run audits with it.
- [`skills/`](skills/) — the 10 standalone agent skills listed above.
- [`tools/`](tools/) — the source code of the 18 checker tools (17 with
  pages in this repo — 13 live on Frinjo plus the 4 pages added here; 1
  pending a live page — see **Source code** below), plus the BotView
  Python auditor.
- [`examples/sample-audit-report.md`](examples/sample-audit-report.md) — a
  real BotView audit of frinjo.me (2026-11-30, 100/100), so you can see the
  findings format — score breakdown, findings by severity, phased action
  plan — before running anything.
- [`docs/index.html`](docs/index.html) — the GitHub Pages site,
  [loophalt.github.io/seo-agent-tools](https://loophalt.github.io/seo-agent-tools/),
  with the 19 tools, the 10 skills and BotView on one page.

## Source code

The [`tools/`](tools/) folder holds the **exact source code of the 18 checker
tools** — 17 with pages in this repo (13 running live on
[frinjo.me/seo](https://frinjo.me/seo) plus the 4 pages added here) and 1
more pending a live page — not a rewrite
or a sample. (The 14th tool, Keyword Traffic Checker, predates this suite and
lives in the main Frinjo codebase.) The folder mirrors the Next.js app layout
the code was taken from:

```
tools/
├── botview.py                      — BotView, the zero-dependency Python
│                                 AI-visibility auditor (see above)
├── PYTHON-TOOL-README.md           — BotView usage and checks reference
├── package.json                    — Next.js + React deps; typecheck/test scripts
├── tsconfig.json                   — strict settings and the @/* path alias
├── tsconfig.test.json              — test-only config: compiles src/lib to .test-out
└── src/
    ├── lib/
    │   ├── seo-tools.ts            — all 18 analyzers in one module: fetch,
    │   │                             parse, run the checks, score the result
    │   ├── fixtures.ts             — shared fixtures for the tests
    │   ├── analyzers.test.ts       — tests for the analyzers
    │   ├── robots-rfc9309.test.ts  — tests for the robots.txt parser
    │   ├── seo-tools.test.ts       — tests for URL guards, link collection
    │   │                             and the runSeoCheck dispatcher
    │   └── new-tools.test.ts       — tests for the pure helpers of the
    │                                 four 2026-11-30 analyzers
    ├── app/
    │   ├── api/
    │   │   └── seo-check/route.ts  — the single API route every tool page
    │   │                             calls (GET ?url=<target>&tool=<id>)
    │   └── <tool-slug>/page.tsx    — one page per tool, 17 in total:
    │       technical-seo-checker/      schema-checker/
    │       sitemap-checker/            on-page-seo-checker/
    │       meta-tag-checker/           robots-txt-checker/
    │       ai-readiness-checker/       image-seo-checker/
    │       local-seo-checker/          backlink-checker/
    │       competitor-checker/         internal-link-checker/
    │       content-brief-generator/    heading-structure-checker/
    │       readability-checker/        serp-preview-checker/
    │       security-headers-checker/
    └── components/
        ├── SeoToolRunner.tsx       — the shared client component: URL form,
        │                             run state, and the scored results list
        ├── SeoToolPage.tsx         — the page shell every tool page renders
        └── ui.tsx                  — the button primitives the pages import
```

How a check runs end to end: a tool page renders `SeoToolRunner` with its tool
id; the runner calls `/api/seo-check`, which hands the target URL to the
matching analyzer in `seo-tools.ts`. The analyzer fetches the page itself
(server-side, with SSRF guards and a response-size cap), runs its checklist
against the real HTML/headers, and returns pass/warn/fail findings plus a
0–100 score — the same findings format the agent suite uses.

To reuse it, lift `tools/src/` into any Next.js App Router project: the only
runtime dependencies are Next.js itself and the shared UI primitives the
pages import.

## Contributing

Issues and pull requests welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
If you run a skill or tool on a real site and find a step that doesn't survive
contact with reality, that's the most valuable issue you can file.

## Built by

[Muhamad Raza Haider](https://github.com/rootsiemen) — WebStore Pro
([frinjo.me](https://frinjo.me)). Full-stack web development: Next.js, React,
PostgreSQL.

## License

[MIT](LICENSE) — free to use, modify and share with attribution.
