# Tools

## BotView — see your website the way AI sees it

`botview.py` is a zero-dependency Python 3 auditor (standard library only) for **AI visibility**: whether ChatGPT, Claude, Perplexity and other AI tools can read, understand, and cite your site.

### Usage

```bash
# Full audit with a score out of 100
python3 botview.py audit https://example.com

# Machine-readable output
python3 botview.py audit https://example.com --json

# The page as plain text — what an LLM actually reads
python3 botview.py view https://example.com

# Draft an llms.txt from the site's sitemap (follows sitemap indexes)
python3 botview.py generate https://example.com

# Site overview — crawl a sample of the sitemap and score the whole site
python3 botview.py overview https://example.com

# Machine-readable overview
python3 botview.py overview https://example.com --json
```

### What the audit checks

- Homepage reachable (200), `<title>`, meta description, canonical URL
- Exactly one H1
- Structured data (JSON-LD) — presence and types
- Readable-text ratio (real content vs. page weight)
- `llms.txt` present, valid, and **containing real markdown links** (bare paths fail)
- AI crawlers allowed in robots.txt — OAI-SearchBot, ChatGPT-User, Claude-SearchBot, PerplexityBot, GPTBot, ClaudeBot, Google-Extended, CCBot, Bytespider, Meta-ExternalAgent (the 10 bots in `AI_BOTS` in `botview.py`; Claude-Web was retired by Anthropic and is no longer checked)
- Sitemap present, with URL count (a sitemap index reports its child sitemaps, not pages)

### What the overview checks

`overview` discovers the site's sitemaps from `robots.txt` (`Sitemap:` lines,
falling back to `/sitemap.xml`), follows sitemap indexes, collects the URLs,
and checks a deterministic evenly-spread sample of up to 150 pages
(`--max-urls N` overrides the cap). Each sampled page is scored out of 100
— reachable (25), `<title>` (25), meta description (20), exactly one H1 (15),
JSON-LD structured data (15) — and the report prints the mean as the site-wide
Health Score plus a table of the top recurring issues and the lowest-scoring
pages. It reuses the same curl fetcher and `PageParser` as `audit`, and stays
zero-dependency (standard library only).

Fetching uses `curl` (HTTP/2) under the hood: plain HTTP/1.1 clients get early-closed connections from several Cloudflare/Vercel hosts and report healthy pages as broken. See the [ai-visibility skill](../skills/ai-visibility/SKILL.md) for the full method, including the Cloudflare managed-robots trap this tool was built to catch.

### Reference scores (2026-11-30)

| Site | Score |
|---|---|
| frinjo.me | 100/100 |
| igaf.me | 94/100 |
| usaattorneys.company | 99/100 |

frinjo.me was re-run after the BotView H1-counting fix and scores 100/100, matching [the sample audit report](../examples/sample-audit-report.md); its earlier 94/100 was the tool's H1 bug, not the site. The igaf.me and usaattorneys.company scores were measured before that fix.

usaattorneys.company scores 99/100 on the live BotView (frinjo.me/botview); a CLI audit from a datacenter IP returns HTTP 403 because Cloudflare's WAF blocks that fetcher — the site itself allowed every AI crawler BotView checked at the time (the 8-bot list, before the 2026-12-01 update to 10 bots).

MIT licensed — see [../LICENSE](../LICENSE).
