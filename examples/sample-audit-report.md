# Sample audit report — frinjo.me

A real audit from this repo's own tooling, so you can see the findings
format before running anything. This is **not a mock-up**: the score
breakdown below is the output of an actual run, with the exact scores and
evidence that run returned. It is an **illustrative report**, not a literal
copy of the console output — `python3 tools/botview.py audit` prints the
score, the check results and the crawler statuses; the severity groups,
fixes and phased plan here follow the suite's report format (see
[agents/SKILL.md](../agents/SKILL.md)) and are built on top of that run.

- **Site audited:** https://frinjo.me
- **Date:** 2026-11-30
- **Tool:** BotView `0.1.0` (`tools/botview.py`), the zero-dependency Python
  AI-visibility auditor in this repo
- **Command run:**
  `python3 tools/botview.py audit https://frinjo.me`
  (re-run with `--json` for the machine-readable version of the same output)
- **Score:** **100/100** — AI Visibility Score. The same score came back on
  a second run the same day, so it is stable, not a one-off fetch.

## Scope

This sample covers the BotView AI-visibility audit only: 12 checks on the
homepage (reachability, title/meta/canonical, H1, structured data, readable
text, `llms.txt`, AI-crawler access, sitemap). A full suite audit adds the
18 checker tools in `tools/src/` (on-page, schema, sitemap, robots.txt,
images, local SEO, backlinks, competitors, internal links, and more) and
merges everything into one SEO Health Score — see
[README.md](../README.md#how-the-agent-suite-works).

## Score breakdown

| Check | Result | Points |
|---|---|---:|
| Homepage reachable (200) | ✅ HTTP 200 | 8 / 8 |
| Title tag | ✅ "WebStore Pro \| Full Stack Web Developer" | 8 / 8 |
| Meta description | ✅ "WebStore Pro builds full stack websites & web apps with admin panel, d…" | 8 / 8 |
| Canonical URL | ✅ https://frinjo.me | 6 / 6 |
| Exactly one H1 | ✅ 1 H1 found: "I build full stack websites that sell." | 6 / 6 |
| Structured data (JSON-LD) | ✅ Answer, ContactPoint, FAQPage, Question, WebSite | 10 / 10 |
| Readable text content | ✅ text is 6% of page weight (7874 chars an LLM can read) | 8 / 8 |
| llms.txt present & valid | ✅ found | 16 / 16 |
| llms.txt links to key pages | ✅ 151 links listed | 6 / 6 |
| llms-full.txt (bonus) | ✅ found | 4 / 4 |
| AI crawlers not blocked | ✅ GPTBot, ClaudeBot, PerplexityBot… all allowed | 12 / 12 |
| Sitemap present | ✅ 331 URLs | 8 / 8 |
| **Total** | | **100 / 100** |

AI-crawler access was verified against `robots.txt` (HTTP 200), which
explicitly welcomes GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot,
Claude-Web, anthropic-ai and PerplexityBot, while keeping the same private
paths (`/admin/`, `/api/`, …) off-limits for every bot. All 8 crawlers
BotView checked at the time of this run (2026-11-30) — GPTBot, ChatGPT-User,
ClaudeBot, Claude-Web, PerplexityBot, Google-Extended, CCBot, Bytespider —
came back allowed.

> **Note:** since 2026-12-01 BotView checks 10 crawlers: Claude-Web was
> retired by Anthropic, and OAI-SearchBot, Claude-SearchBot and
> Meta-ExternalAgent were added (see `AI_BOTS` in `tools/botview.py`).
> This run predates that change, so a re-run will check the new list.

## Findings by severity

Severity scale (see [README.md](../README.md#how-the-agent-suite-works)):
**Critical** (blocks indexing — fix now) · **High** (suppresses rankings —
fix within a week) · **Medium** (fix within a month) · **Low** (backlog
polish).

### Medium

None. This run found no medium-severity issues.

> **History note — a false positive, fixed:** an earlier run of this same
> audit scored the H1 check 0/6 with "2 H1 found", and this sample listed
> it as a Medium finding. The homepage has a single `<h1>` element —
> "I build full stack websites that sell." — whose text is split across
> nested markup; BotView was counting text chunks instead of `<h1>`
> elements. That was a BotView bug, not a site problem: `tools/botview.py`
> now counts `<h1>` elements (text chunks inside one heading are joined),
> and the re-run scores this check 6/6. The old 94/100 score was the
> tool's error, not the site's.

### Critical / High / Low

None. This run found no critical, high or low-severity issues.

## Phased action plan

The suite's standard phases (see [README.md](../README.md#how-the-agent-suite-works)).
Phase mapping, per [agents/SKILL.md](../agents/SKILL.md): Critical findings
go to Week 1, High findings to Weeks 2–3, and Medium/Low findings to
Month 2 — a Medium finding never sits in the Weeks 2–3 high-impact phase.

- **Week 1 — critical:** nothing to do. No critical findings in this run.
- **Weeks 2–3 — high impact:** nothing to do. No high findings in this
  run. While at it, run the full 18-tool suite once so the next report
  covers on-page, schema and images too, not just AI visibility.
- **Month 2 — content & authority:** no content, authority or
  medium/low-severity findings came out of this BotView-only run; use the
  full-suite audit to fill this phase in (content clusters, backlinks,
  competitor gaps).
- **Ongoing — monitoring:** re-run this audit monthly and record the date
  each time — an audit without a date goes stale silently. (The previous
  reference scores in `tools/PYTHON-TOOL-README.md` are dated 2026-10-24;
  frinjo.me was 90/100 then, 94/100 in the first run of this sample, and
  100/100 now — the last jump is the BotView H1-counting fix, not a site
  change.)

## How to read this report

Every finding above carries its **evidence** (the exact fetched value) and
its **fix** — that is the shared format every specialist agent in this
suite returns: severity, evidence, fix. A problem is only reported if the
run's fetches prove it; nothing here is guessed or invented. If you re-run
the command at the top and get a different score, it usually means the
site changed — but not always: a transient fetch failure can change the
score too. A scored file such as `llms.txt` or `sitemap.xml` that fails to
fetch (while the homepage still returns 200) is scored as missing, so a
temporary endpoint or network error moves the score while the site itself
is unchanged. Before concluding the site changed, check the per-check
details (re-run with `--json`) — a failed fetch shows its HTTP status in
that check's detail, so a fetch failure is distinguishable from missing
content. If a check failed on fetch rather than on content, re-run the
audit first, then record the new date and the new numbers.
