# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- BotView view and generate modes now have unit tests (`tools/test_botview_view_generate.py`, 7 tests) (#129, fixes #127) (2026-12-06).
- The 4 new analyzers (headings, readability, serp-preview, security-headers) are now exposed in the web UI (#87, fixes #72) (2026-12-04).
- BotView site-overview crawl mode (#38, fixes #7) (2026-11-30).
- Open Graph/Twitter meta tags and a favicon on the GitHub Pages site (#52, fixes #45) (2026-11-30).
- `og:image` for the GitHub Pages site (#68, fixes #59) (2026-11-30).
- Unit tests for the `tools/botview.py` audit path, plus a fix for wildcard robots rules (#66, fixes #39) (2026-11-30).
- CI now validates `SKILL.md` structure (#56, fixes #42) (2026-11-30).
- Keyword Traffic Checker (fixes #6, 2026-12-05): the 14th tool's page
  and analyzer now live in `tools/src/` — `keyword-traffic-checker/page.tsx`
  plus a `keyword-traffic` analyzer in `seo-tools.ts` (keyword length /
  shape / intent from the Keyword Research Agent's signal words, and live
  ranking-signal checks against an optional page URL). No search-volume
  figures are reported: this repo has no keyword-volume API, and the
  original Frinjo volume-data source was not ported.
- Competitor-study wave 2 (2026-11-30): the Images checker now
  fetches the actual image files (up to 12 unique srcs) — broken
  images (HTTP ≥ 400 / unreachable) and file weight (>200 KB) are
  scored, instead of trusting the markup alone. BotView's site
  overview now detects duplicate titles and meta descriptions
  across the sampled pages (check_page returns the parsed title /
  description it used to discard; overview aggregates and reports
  the duplicates).
- Competitor-study wave 4 (2026-12-01): BotView's site overview now
  detects orphan pages — sampled pages with no inbound internal
  links from any other sampled page (PageParser collects anchor
  hrefs; check_page returns same-host link targets).
- Competitor-study wave 3 (2026-12-01): the Technical checker now
  validates the canonical TARGET (fetches it when it is not
  self-referencing; broken or noindexed targets fail) and counts
  HTML-declared resource requests (scripts + stylesheets + images)
  as a first-paint weight proxy.
- Competitor-study wave (2026-11-30, vs Lighthouse / SiteOne / SEOnaut):
  a new **Hreflang Checker** (18 analyzers total — alternates, x-default,
  code validity, duplicates, self-reference); the AI crawler lists in
  the engine and BotView are current again (retired Claude-Web out,
  OAI-SearchBot / Claude-SearchBot / Meta-ExternalAgent in) and the AI
  Readiness checker now scores **search bots separately from training
  bots**; the Technical checker reads the **X-Robots-Tag header**; the
  Schema checker validates nested requirements (Product offer price +
  currency, FAQ answers, breadcrumb items).
- Four new checker tools in the engine (17 analyzers total): Heading
  Structure Checker, Readability Checker (Flesch + grade level), SERP
  Preview Checker (title/description pixel width) and Security Headers
  Checker — each with unit tests for its pure helpers (2026-11-30).
- Two new full-format skills: `programmatic-seo` (pilot-then-scale page
  generation) and `ecommerce-seo` (money pages, facet traps, dead
  products, feeds) — the suite is now 10 skills, all passing the format
  validator (2026-11-30).
- CI now runs the BotView Python unit tests (`tools/test_botview_overview.py`,
  10 tests) on every push and PR (#58) (2026-11-30).
- Test suite for the 18 analyzers in `tools/src/lib/seo-tools.ts`:
  123 tests, all passing (#34) (2026-11-30).
- Sample BotView audit report at `examples/sample-audit-report.md`,
  showing the findings format (#30) (2026-11-30).
- `package.json` and `tsconfig.json` under `tools/`, so the tools can be
  installed and type-checked standalone (#26) (2026-11-30).
- Issue and pull-request templates under `.github/` (#25) (2026-11-30).
- CI workflow (`.github/workflows/ci.yml`): BotView smoke test plus a
  guarded typecheck/test pass (#22) (2026-11-30).
- GitHub Pages site at `docs/index.html` (2026-11-30).
- Merged the former `seo-agent-kit` repository into `seo-agent-tools`: 8 agent
  skills at the time (now 10), the BotView Python auditor, and `CONTRIBUTING` + `CODE_OF_CONDUCT`
  (2026-11-30).
- Live tools source code: 13 checkers at the time (now 18 analyzers) across `lib`, the API route, the runner,
  and pages (2026-11-26).
- Agent suite (`agents/SKILL.md`) and the MIT license (2026-11-26).
- Initial project README (2026-11-26).

### Fixed
- The Internal links check now verifies in-page anchors: `collectLinks()`/`countLinks()` skip `#` hrefs, so a page linking to `#pricing` and `#faq` with neither id on the page passed "Broken internal links (spot check)" cleanly. A new `findBrokenFragmentLinks()` collects fragment links (including same-page URLs ending in a fragment), matches them against rendered `id` and legacy `<a name>` targets — a commented-out or `<template>` id does not count, bare `#`/`#top` always resolve, percent-escaped fragments are decoded — and dead anchors fail the spot check and are listed by name (fixes #246) (2026-12-17).
- The Technical checker now skips empty canonical tags and uses a valid canonical declared after one, and warns when two canonical tags declare different URLs instead of silently taking the first (#260, fixes #226) (2026-12-16).
- The Keyword traffic check now finds intent signal words next to punctuation or hyphens: `keywordIntentSignals()` padded the keyword with spaces and looked for ` word `, so "best seo tools,", "buy shoes?", "(best) tools", "plumber near-me" and "gmail sign-in" found no signal and were read as plain informational. The keyword is now split into words on anything that isn't a letter or digit before matching, so multi-word signals ("near me", "sign in") still match and "bestseller" still doesn't (fixes #249) (2026-12-17).
- The Content brief and Keyword traffic checks now match the keyword as a whole word or phrase: occurrences were counted with `text.split(keyword)` and the title, H1, H2, meta description and first-100-words checks used `includes()`, so "cat" matched inside "category" and a page that never uses the word got occurrences, a density and passing placement checks. A new `countKeyword()`/`hasKeyword()` pair requires no letter or digit on either side, ignores case and lets a phrase's words be split by any whitespace (fixes #248) (2026-12-17).
- The Schema, Local SEO and Competitor checks now read a JSON-LD `@type` written as a schema.org URL (`https://schema.org/Product`, `http://www.schema.org/Product`, `schema:Product`) as the bare type: it was kept verbatim, so it was listed as a type but got no required-field, offer-price or LocalBusiness checks. `collectSchemaNodes()` strips the schema.org prefix from each type, in a string or an array; other vocabularies are kept as written (fixes #229) (2026-12-17).
- The Schema check's required-field test now treats `null`, `false`, a blank string and an empty array or object as missing: only an absent field or `""` counted, so `{"@type":"Article","headline":null}`, a Product with `"offers": []` or an FAQPage with `"mainEntity": []` was reported as including its required fields. The warning now reads "is missing or leaves empty", and a field holding any other value, `0` included, still passes (fixes #230) (2026-12-17).
- The Schema check's "Product offer price" now accepts an `AggregateOffer` that gives `lowPrice` (and optionally `highPrice`) with `priceCurrency`, as Google does for product rich results: it only read `price`, so marketplace and price-comparison pages were told "the offer lacks price and/or priceCurrency". The pass cites the range ("10–20", or "10 and up" without `highPrice`), and a `null` price no longer counts as present (fixes #231) (2026-12-17).
- The Schema, Local SEO and Competitor checks no longer count JSON-LD inside `<noscript>` or inline `<svg>`: `stripInertMarkup()` removed comments and `<template>` contents but left those two, so a page whose only JSON-LD sat in `<noscript>` (plain text to a crawler that runs scripts) passed "JSON-LD present", unlike every other check, where `stripNonRenderedBlocks()` drops both. They are now stripped in the same script-aware pass, so a `</noscript>` inside a real JSON-LD block's text is left alone (fixes #233) (2026-12-17).
- The Technical and Meta tags checks now fail "Robots meta" for `content="none"` and for a `googlebot` or `bingbot` meta carrying `noindex` or `none`: only the generic robots meta was read, and only for "noindex", so `<meta name="robots" content="none">` and `<meta name="googlebot" content="noindex">` were reported as indexable. The detail names the meta and the engine it blocks, the Meta tags table lists crawler-specific metas, and the canonical-target check reads them too (fixes #228) (2026-12-17).
- The Technical and Meta tags checks now read the standard `<meta http-equiv="Content-Type" content="text/html; charset=…">` declaration and no longer count a commented-out `<meta charset>`: they asked `getMeta()` for `name="content-type"`, which the http-equiv form never has, and scanned raw HTML for the charset tag. `attr()` also read the `charset=UTF-8"` inside the `content` value as a charset attribute, so `content="text/html; charset=UTF-8"` showed `UTF-8"` and `content="text/html;charset=utf-8"` warned "No charset declaration found". A new `declaredCharset()` reads `<meta charset>` first, then the http-equiv charset, attribute by attribute, skipping non-rendered blocks (fixes #223) (2026-12-17).
- The Images check's "Modern formats (WebP/AVIF)" now counts SVG as an optimal format: a page using only SVG icons or illustrations was told "0 of 6 images use WebP or AVIF" and failed, with advice to convert vectors to WebP. SVG files now count with WebP and AVIF, the detail says how many are SVG vectors, and legacy JPEG/PNG/GIF are still the warning target (fixes #239) (2026-12-17).
- The AI readiness check no longer passes "AI search bots allowed" and "AI training bots" when robots.txt could not be read: any non-200 answer counted as "no robots.txt, allowed by default", so a 500/503 or a robots.txt that never answered passed like a genuine 404. Only a 4xx answer now means allowed by default. A 5xx fails the search-bot check (RFC 9309 has crawlers treat it as a full disallow), no answer warns that the rules could not be verified, the training-bot check warns in both cases, and the "well set up" summary needs a readable robots.txt (fixes #210) (2026-12-17).
- The AI readiness check no longer accepts an HTML page as llms.txt: it only needed a 200 with a non-empty body and counted every `https://` in it as a link, so a host serving its HTML shell at `/llms.txt` passed "llms.txt present" and "llms.txt links to key pages" on its asset URLs. Like BotView, the file must now open with a markdown `# Title` heading (a BOM and leading blank lines are fine), and only markdown links (`[text](https://…)`) are counted; the failure says whether the response was HTML or plain text with no heading (fixes #211) (2026-12-17).
- The Readability check no longer reads commented-out content as text: `extractVisibleText()` dropped script, style, noscript, template and svg blocks but not comments, and `stripTags()` only removes a comment that holds no markup, `>` or quote, so `<!-- <p>Old intro.</p> -->` added "Old intro. -->" to the word and sentence counts behind the Flesch and grade scores. It now uses `stripNonRenderedBlocks()`, the same filter as the other analyzers (fixes #212) (2026-12-17).
- Every check now refuses a URL with a username or password (`https://user:secret@example.com/`) with a clear message, and never sends or repeats it: `normalizeUrl()` kept the userinfo, so the password came back in the result's `url`/`finalUrl` and the check failed with a misleading fetch error, since `fetch()` won't take a credentialed URL. Error results now name the URL with the credentials removed, and the competitor URL gets the same treatment (fixes #218) (2026-12-17).
- The Meta tags favicon check no longer counts a commented-out or `<template>` icon link, or a `mask-icon` or `apple-touch-icon` link alone: `getFavicon()` scanned the raw HTML and took any `rel` containing "icon". It now reads rendered links only and needs the `rel` token `icon` (which covers `shortcut icon`, in any case) with a non-empty `href` (fixes #222) (2026-12-17).
- The Robots and Technical checks no longer score a 404 robots.txt as a failure: under RFC 9309 a 4xx means there is no robots.txt and everything may be crawled, yet "robots.txt exists" (weight 3) and "robots.txt reachable" failed it exactly like a broken server, while the summary said crawlers assume everything is allowed. A 4xx now warns and explains allow-by-default; a 5xx or no answer still fails and says crawlers treat an unreachable robots.txt as disallowing the whole site (fixes #225) (2026-12-17).
- The Sitemap check's "Sitemap format" now fails a response that isn't sitemap XML: it passed unconditionally, so a host serving its HTML shell with 200 at `/sitemap.xml` was told "This is a standard URL sitemap (urlset)" and then "Sitemap lists 0 URLs". The body must now have a `<urlset>` or `<sitemapindex>` element; otherwise the check fails, says whether the response is an HTML page (by its markup or a `text/html` Content-Type), and the summary says the URL does not serve sitemap XML (fixes #235) (2026-12-17).
- The Images check's "Lazy loading" now judges position instead of passing when any image is lazy: a page that lazy-loads every image, its hero/LCP image included, passed like a tuned page, though the check's own text says the hero should not be lazy. The first image, the likely hero, must now load eagerly (the warning suggests `fetchpriority="high"`); with it eager, lazy images further down or a single image pass, and no lazy image at all still warns (fixes #240) (2026-12-17).
- The link collector now gives image and icon links an anchor text: it only read a link's text, so `<a href="/pricing"><img alt="Pricing plans"></a>` and `<a aria-label="About us"><svg>…</svg></a>` were recorded as "(no anchor text)" and the Backlinks and Internal links anchor checks warned about well-labelled links. A link with no text now falls back to the alt text of its images (what Google reads as an image link's anchor), then its `aria-label`, then its `title` (fixes #244) (2026-12-17).
- The Hreflang check now reads only rendered `<link rel="alternate">` tags, through the shared `attr()` helper: it regex-scanned the raw HTML, so a commented-out or `<template>` hreflang set counted as present, `data-hreflang`/`data-href` created a phantom alternate, and valid unquoted attributes (`<link rel=alternate hreflang=fr href=https://…>`) were missed. `rel` is now matched as a token, in any case (fixes #254) (2026-12-17).
- BotView no longer mangles the target URL's scheme in any mode (audit, view, generate, overview): an uppercase scheme (`HTTPS://example.com`) already has one — scheme names are case-insensitive — but was given a second (`https://HTTPS://example.com`), so every fetch failed, while a bare host that merely begins with "http" (`httpbin.org`) was mistaken for a full URL and fetched scheme-less. A protocol-relative `//example.com` now gets `https:` (2026-12-16).
- The Images check now weighs image files served without a `Content-Length` header (chunked responses, most CDNs and image proxies) by counting their bytes, up to just past the 500 KB fail line and without keeping them. It read 1 KB of each file as text and took that as the size, so every such image looked 1 KB and a page whose only image was 600 KB scored 100. Files that send `Content-Length` are scored as before (#203) (2026-12-16).
- The Schema, Local SEO and Competitor checks no longer count JSON-LD inside HTML comments or `<template>` elements, and the Schema check's microdata count no longer counts `itemtype` there: a page whose only structured data was commented out was told "Found 2 schema types" and scored 77. `readJsonLd` and the microdata count now drop comments and templates but keep real `<script>` blocks (#202) (2026-12-16).
- BotView's robots.txt check now reads `Disallow: /*`, `Disallow: /$` and `Disallow: *` as blocking an AI crawler, as the web checker's `robotsBlocks` already did (RFC 9309 section 2.2.3): a site keeping GPTBot out with `/*` was reported as allowing every AI crawler and given the 12 "AI crawlers not blocked" points. The rule that blocks the root is now picked the same way (longest match wins, Allow wins a tie), path-only rules still don't count, and a UTF-8 BOM no longer drops the first group (#204) (2026-12-16).
- BotView no longer crashes on valueless attributes (`<meta name>`, `<link rel>`): `HTMLParser` reports them as `None`, and the `.lower()` checks on them raised `AttributeError`, killing the whole audit; a valueless `content`/`href` also left the meta description/canonical as `None` instead of `""` (2026-12-15).
- The TypeScript checkers no longer read the title, meta description, canonical, images, links or H1/H2 headings from markup that never renders: HTML comments, `<script>`, `<style>`, `<noscript>`, `<template>` and inline `<svg>` (an icon's `<title>` was reported as the document title, and template or commented-out `<img>`/`<a>` tags inflated the image and internal-link counts). `getTitle`, `getMeta`, `getCanonical`, `collectImages`, `countLinks`, `collectLinks`, `extractTitle`, `extractMetaDescription` and the remaining H1/H2 counts now strip the same blocks as the headings check (#189) (2026-12-15).
- BotView's audit and generate modes now read sitemap entries through the shared `parse_sitemap` helper (#192, fixes #191), so sitemap-index child sitemaps are told apart from page URLs and namespace-prefixed, CDATA-wrapped and XML-escaped `<loc>` values are read the same way as in the overview crawl (2026-12-15).
- BotView no longer treats an inline SVG's `<title>` (the graphic's accessible name) as the document title — a page with no `<title>` but an icon gained the Title tag points, and icon names were appended to real titles (`Real Page TitleMenu`) — and inert `<template>` content no longer supplies the title, H1, links, structured data or readable text the audit scores (2026-12-14).
- Word counts in the On-Page, AI Readiness, Local SEO, Competitor and Content Brief checks no longer include inert `<template>` content or SVG `<text>` labels; `visibleText()` now strips the same non-rendered blocks as the headings check (#182) (2026-12-14).
- The Schema, Local SEO and Competitor checks now recognise JSON-LD script blocks whose `type` has MIME parameters, surrounding whitespace, other letter case or no quotes (`application/ld+json; charset=utf-8`, `type=application/ld+json`), matching BotView; such pages were reported as having no structured data (#181) (2026-12-14).
- Gzipped sitemaps (`sitemap.xml.gz`, declared in robots.txt or listed in a sitemap index) are now decompressed before their `<loc>` entries are read, in the Sitemap checker and in BotView's sitemap collection; they used to be decoded as text and report 0 URLs. Detection uses the gzip magic bytes, and a corrupt file reports no URLs instead of failing (#183) (2026-12-14).
- Attribute reader now matches exact attribute names only: `data-src`/`data-alt`/`data-href`/`data-name`/`data-content`/`data-rel` are no longer read as `src`/`alt`/`href`/`name`/`content`/`rel`, so lazy-load placeholders and analytics `data-*` attributes stop shadowing the real attributes; the `data-src` fallback for images without `src` still works (fixes #157) (2026-12-12).
- BotView now parses robots.txt into user-agent groups (RFC 9309): a later group's `Disallow: /` no longer blocks agents from earlier groups, and a bot with its own group (e.g. `Allow: /`) is no longer overridden by a wildcard `Disallow: /` (2026-12-13).
- BotView now recognises JSON-LD script blocks whose `type` differs only in case, surrounding whitespace, or MIME parameters (`Application/LD+JSON`, `application/ld+json; charset=utf-8`); previously only an exact `application/ld+json` was detected and such pages wrongly lost the 10-point Structured data check (2026-12-13).
- Headings inside comments and non-rendered HTML blocks are now ignored by the structure and on-page checks (#169) (2026-12-12).
- Commas inside `srcset` candidate URLs are now preserved, so CDN transform and data-URI URLs are no longer split (#170) (2026-12-12).
- Technical checker now resolves relative canonical hrefs before checking the target (#163) (2026-12-12).
- Local SEO and Competitor checks now detect array-form JSON-LD types (#162) (2026-12-11).
- Skill-format validator no longer counts `##` headings inside fenced code blocks as document structure, so required sections that only appear in an embedded example template no longer pass validation (2026-12-12).
- Image checker now reads `srcset` and `<picture>`/`<source>`: a WebP/AVIF source counts as modern format, a srcset-only `<img>` is sampled by its largest candidate instead of the page URL, and an empty `src` no longer resolves to the page itself (2026-12-11).
- BotView now recognises canonical links whose `rel` is a multi-value token list (`rel="alternate canonical"`) or capitalised (`rel="Canonical"`); previously only an exact `rel="canonical"` was detected and such pages wrongly lost the 6-point Canonical URL check (2026-12-09).
- Sample audit report checker count corrected from 13 to 18 (#140) (2026-12-09).
- Skills docs no longer claim 13 checker tools; the suite has 18 analyzers (#138, fixes #136) (2026-12-08).
- ai-visibility skill now lists the 10 current AI crawlers; retired Claude-Web dropped (#137, fixes #135) (2026-12-08).
- CONTRIBUTING.md test count corrected from 107 to 135 (#132) (2026-12-07).
- BotView no longer joins words across a `<br>` inside an `<h1>`
  ("Buy<br>shoes" was recorded as "Buyshoes"); `check_page()` now
  closes the parser, so an unclosed `<h1>` at end-of-file counts in
  site-overview mode instead of scoring "Missing or multiple H1"
  (follow-up to #64) (2026-12-06).
- README tests count corrected from 123 to 135 (#128, fixes #126) (2026-12-06).
- CI runs the BotView unit tests once instead of twice (#122, fixes #117) (2026-12-05).
- Readability scores calibrated for English are now flagged for non-English text (#85, fixes #75) (2026-12-05).
- Stale counts in README, the docs page and CHANGELOG corrected after the Nov 30-Dec 1 growth wave (#109, fixes #103) (2026-12-03).
- `estimatePixelWidth` calibrated against real Chrome title rendering (#96, fixes #74) (2026-12-03).
- Stale guards removed from the CI typescript job (#63, fixes #57) (2026-11-30).
- Hreflang HTTP Link annotations now accept `rel` and `hreflang` parameters
  in either order, including quoted commas and relation lists. Added fixture
  coverage for all hreflang check bands and header annotations (#90).
- `skills/.expected-incomplete` still listed schema-gaps after its
  expansion merged, which failed the skill-format validator on main;
  the list is now empty (2026-11-30).

### Fixed
- Hreflang analyzer rejected valid BCP 47 codes with a script subtag
  (`zh-Hans`, `zh-Hant-TW`) or a numeric region (`es-419`); the validator
  now accepts language, optional script and optional region (#89)
  (2026-11-30).
- BotView counted text chunks inside a single `<h1>` as multiple headings,
  falsely flagging pages whose heading text is split across nested markup.
  `PageParser` now counts `<h1>` elements (2026-11-30).
- Nested `<h1>` before the previous one closes, an empty unclosed `<h1>`
  at end-of-file, and words split across inline markup ("Hel<b>lo</b>")
  are now counted/joined correctly in `PageParser`.
- The sitemap check now says `fetch failed (HTTP …)` when the fetch
  fails, instead of the same "missing/empty" as a genuinely empty sitemap.
- README sample-audit score corrected to 100/100; the ai-visibility skill
  no longer says BotView counts H1 text nodes (2026-11-30).
- Re-ran the frinjo.me sample audit with the fix: 100/100 (was 94/100);
  `examples/sample-audit-report.md` updated from the real re-run
  (2026-11-30).
- Robots.txt parser verified against RFC 9309 and the gaps found were
  fixed (#23) (2026-11-30).

### Changed
- The schema-gaps skill now ignores commented-out and `<template>` JSON-LD blocks, handles `@graph` types, and covers required fields for unlisted types (#99) (2026-12-13).
- The content-clusters skill is now a full step-by-step workflow (#50, fixes #17) (2026-11-30).
- The local-seo skill is now a full step-by-step workflow (#37, fixes #16) (2026-11-30).
- The schema-gaps skill is now a full step-by-step workflow (#55, fixes #15) (2026-11-30).
- Five skills expanded into full step-by-step workflows: brand-mentions
  (#24), technical-audit (#29), ai-visibility (#31), llms-txt (#32), and
  gsc-regex (#33) (2026-11-30).
- `AI_CRAWLERS` in `tools/src/lib/seo-tools.ts` expanded from 4 to the
  10 bots BotView checks: OAI-SearchBot, ChatGPT-User, Claude-SearchBot,
  PerplexityBot, GPTBot, ClaudeBot, Google-Extended, CCBot, Bytespider,
  and Meta-ExternalAgent (#27) (2026-11-30). Claude-Web was retired by
  Anthropic and is not in the list (see Added above).

[Unreleased]: https://github.com/loophalt/seo-agent-tools/commits/main
