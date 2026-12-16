/**
 * Shared canned fixtures and a stub for global `fetch`, for the analyzer
 * test suite (issue #2). Tests never touch the network: `fetch` is replaced
 * with a stub that serves canned pages by URL and restored afterwards.
 *
 * All fixture pages live on https://example.com. The SSRF guard in
 * ./seo-tools.ts only allows public hosts, so a real local test server
 * (127.0.0.1 / localhost) cannot be used through `runSeoCheck` — the
 * stubbed fetch is the seam instead. `assertSafeUrl` still runs its real
 * DNS check for example.com, which resolves to a public IP (and a DNS
 * failure is ignored by the guard, so the tests stay green offline too).
 */
import type { FetchResult, SeoCheckStatus, SeoToolResult } from "./seo-tools";

export const ORIGIN = "https://example.com";

/** ~880 words of filler body text, so word-count checks pass. */
const SENTENCE = "Search engines reward pages that answer the question quickly and clearly. ";
const FILLER = SENTENCE.repeat(80);

/**
 * A well-formed page that passes every check of the technical, on-page,
 * meta-tags and AI-readiness analyzers (score 100 each). Title is 42
 * characters, description is 149 characters, one H1, two H2s, 3 internal
 * links, 1 external link, 2 WebP images with alt + dimensions + lazy.
 */
export const GOOD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>SEO Audit Guide: Fix Technical Issues Fast</title>
<meta name="description" content="Learn how to run a full technical SEO audit: check titles, meta descriptions, headings, links, images and structured data, then fix every issue fast.">
<link rel="canonical" href="https://example.com/">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="SEO Audit Guide">
<meta property="og:description" content="Learn how to run a full technical SEO audit and fix every issue fast.">
<meta property="og:image" content="https://example.com/og.png">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"SEO Audit Guide","author":{"@type":"Person","name":"Alivia"},"datePublished":"2026-11-30"}</script>
</head>
<body>
<header><nav><a href="/">Home</a> <a href="/about">About us</a></nav></header>
<main><article>
<h1>SEO Audit Checklist for Your Homepage</h1>
<p>This seo audit walks through every check a technical seo audit should cover, from titles to structured data, so your next seo audit is faster.</p>
<h2>SEO Audit Steps</h2>
<p>${FILLER}</p>
<h2>What to fix first</h2>
<p>${FILLER}</p>
<section>
<img src="/hero.webp" alt="SEO audit dashboard" width="1200" height="630" loading="lazy">
<img src="/chart.webp" alt="Traffic growth chart" width="800" height="600" loading="lazy">
<a href="/services">Our services</a>
<a href="/blog">Read the blog</a>
<a href="https://example.org/">Example org</a>
</section>
</article></main>
<footer><p>Footer.</p></footer>
</body>
</html>`;

/** A thin, broken page: no description, no H1, no viewport, no charset. */
export const BAD_HTML = `<!doctype html>
<html><head><title>x</title></head>
<body><p>Hi.</p></body></html>`;

/** robots.txt: * group disallows /private/ only, GPTBot blocked from /. */
export const ROBOTS_TXT = `User-Agent: *
Disallow: /private/
Allow: /private/public/
Sitemap: https://example.com/sitemap.xml

User-Agent: GPTBot
Disallow: /
`;

/** robots.txt that blocks everything for every crawler. */
export const ROBOTS_BLOCK_ALL = `User-Agent: *
Disallow: /
`;

/** robots.txt with no AI-crawler blocks (for the ai-readiness tests). */
export const ROBOTS_OPEN_TXT = `User-Agent: *
Disallow: /private/
Allow: /private/public/
Sitemap: https://example.com/sitemap.xml
`;

export const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc><lastmod>2026-11-01</lastmod></url>
  <url><loc>https://example.com/about</loc><lastmod>2026-11-02</lastmod></url>
</urlset>
`;

/** Same two URLs, but with namespace-prefixed tags (<sm:loc>). */
export const SITEMAP_NS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sm:url><sm:loc>https://example.com/</sm:loc><sm:lastmod>2026-11-01</sm:lastmod></sm:url>
  <sm:url><sm:loc>https://example.com/about</sm:loc><sm:lastmod>2026-11-02</sm:lastmod></sm:url>
</sm:urlset>
`;

/** Same two URLs, but wrapped in CDATA sections. */
export const SITEMAP_CDATA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc><![CDATA[https://example.com/]]></loc><lastmod>2026-11-01</lastmod></url>
  <url><loc><![CDATA[https://example.com/about]]></loc><lastmod>2026-11-02</lastmod></url>
</urlset>
`;

/** Same two URLs, but the first one XML-escapes its query string (&amp;). */
export const SITEMAP_ESCAPED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/?a=1&amp;b=2</loc><lastmod>2026-11-01</lastmod></url>
  <url><loc>https://example.com/about</loc><lastmod>2026-11-02</lastmod></url>
</urlset>
`;

export const LLMS_TXT = `# Example llms.txt
## Docs
- [Guide](https://example.com/guide)
- [About](https://example.com/about)
- [Blog](https://example.com/blog)
`;

/** Valid Article JSON-LD; no microdata (so the microdata check warns). */
export const SCHEMA_GOOD_HTML = `<!doctype html>
<html><head><title>Schema test page</title></head>
<body>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"How to audit schema","author":{"@type":"Person","name":"Alivia"}}</script>
<h1>Schema test page</h1>
</body></html>`;

/** A JSON-LD block that does not parse. */
export const SCHEMA_INVALID_HTML = `<!doctype html>
<html><head><title>Schema test page</title></head>
<body>
<script type="application/ld+json">{invalid json</script>
<h1>Schema test page</h1>
</body></html>`;

/** No structured data at all. */
export const SCHEMA_NONE_HTML = `<!doctype html>
<html><head><title>Schema test page</title></head>
<body><h1>Schema test page</h1><p>Plain page.</p></body></html>`;

/** 4 images: 2 good WebP, 1 PNG missing alt, 1 JPEG without dimensions. */
export const IMAGES_HTML = `<!doctype html>
<html><head><title>Images test page</title></head>
<body><h1>Images</h1>
<img src="/a.webp" alt="Hero image" width="1200" height="630" loading="lazy">
<img src="/b.webp" alt="Chart" width="800" height="600" loading="lazy">
<img src="/c.png" width="400" height="300">
<img src="/d.jpg" alt="Photo">
</body></html>`;

/** LocalBusiness JSON-LD + NAP details + Maps link in the body. */
export const LOCAL_HTML = `<!doctype html>
<html><head><title>Acme Plumbing — San Francisco</title></head>
<body>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Acme Plumbing","telephone":"(415) 555-0132","address":{"@type":"PostalAddress","streetAddress":"123 Main Street","postalCode":"94105"},"openingHours":"Mo-Fr 09:00-17:00","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.8"}}</script>
<h1>Acme Plumbing</h1>
<p>Call us at (415) 555-0132. Visit us at 123 Main Street, San Francisco, CA 94105.</p>
<p>Open Monday to Friday, 9am - 5pm.</p>
<a href="https://www.google.com/maps/place/acme-plumbing">Get directions</a>
</body></html>`;

/** 4 internal links (4 unique targets) + 3 external links (1 nofollow). */
export const LINKS_HTML = `<!doctype html>
<html><head><title>Links test page</title></head>
<body><h1>Links</h1>
<a href="/about">About us</a>
<a href="/services">Our services</a>
<a href="/blog">Read the blog</a>
<a href="/contact">Contact</a>
<a href="https://example.org/a">Example A</a>
<a href="https://moz.com/">Moz</a>
<a href="https://example.org/b" rel="nofollow">Example B</a>
</body></html>`;

/** Thin competitor page: short title, no description, ~20 words, no H1. */
export const COMPETITOR_HTML = `<!doctype html>
<html><head><title>Competitor</title></head>
<body><p>We sell things online and ship them fast to your door every day.</p></body></html>`;

/** Broken heading outline: 2 H1s, H1->H3 level skip, empty H3, and >100-char H3. */
export const HEADINGS_BROKEN_HTML = `<!doctype html>
<html><head><title>Headings issues</title></head>
<body>
<h1>First Main Heading</h1>
<h1>Competing Second Main Heading</h1>
<h3>Skipped H2 straight to H3</h3>
<h3></h3>
<h3>${"This heading is intentionally stuffed with far too many words so that it runs well past one hundred characters in length."}</h3>
</body></html>`;

const EASY_PROSE =
  "Short clear sentences help every reader understand the topic fast. Simple words make the guide easy to scan on a phone. ";

/** ~420 words of short, plain-English prose that passes every readability check. */
export const READABILITY_EASY_HTML = `<!doctype html>
<html><head><title>Clear Guide</title></head>
<body><h1>Clear Guide</h1><p>${EASY_PROSE.repeat(20)}</p></body></html>`;

/** Thin, academic-density prose (<100 words, >25 words/sentence, low Flesch, high grade). */
export const READABILITY_DENSE_HTML = `<!doctype html>
<html><head><title>Dense Prose</title></head>
<body><p>The conceptualization of interdisciplinary methodological frameworks within contemporary organizational infrastructures necessitates a comprehensive and systematic re-evaluation of pre-existing epistemological assumptions across institutional boundaries while simultaneously operationalizing multidimensional architectural transformations throughout administrative hierarchies.</p></body></html>`;

/** Overlong title (>640px) and under-length description (<70 chars) for SERP truncation checks. */
export const SERP_TRUNCATED_HTML = `<!doctype html>
<html><head>
<title>Comprehensive Enterprise Technical SEO Audit Checklist &amp; Website Optimization Guide for Modern Engineering Teams</title>
<meta name="description" content="Too short to fill the snippet.">
</head><body><h1>SERP Test</h1></body></html>`;

/** Complete set of recommended HTTP security response headers. */
export const STRICT_SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "content-security-policy": "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

/** Weak outgoing link profile: plain http://, empty image anchor, and >50% nofollow. */
export const BACKLINKS_WEAK_HTML = `<!doctype html>
<html><head><title>Weak outgoing links</title></head>
<body><h1>Partners</h1>
<a href="http://insecure.example.org/promo" rel="nofollow sponsored"><img src="/banner.png"></a>
<a href="https://partner.example.net/" rel="nofollow">Partner site</a>
</body></html>`;

/** Sitemap index pointing at one child sitemap. */
export const SITEMAP_INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-posts.xml</loc><lastmod>2026-11-15</lastmod></sitemap>
</sitemapindex>
`;

export interface StubRoute {
  status: number;
  /** Text, or raw bytes such as a gzipped sitemap. */
  body: string | Uint8Array<ArrayBuffer>;
  /** Response headers. A stubbed body has no Content-Length unless set here. */
  headers?: Record<string, string>;
}

export interface MakeFetchOptions {
  status?: number;
  headers?: Record<string, string>;
  finalUrl?: string;
  ms?: number;
  redirects?: number;
}

/** Build a canned `FetchResult` (HTML + headers, zero network/DNS) for direct analyzer tests. */
export function makeFetchResult(body: string, options: MakeFetchOptions = {}): FetchResult {
  return {
    status: options.status ?? 200,
    headers: new Headers(options.headers),
    body,
    finalUrl: options.finalUrl ?? `${ORIGIN}/`,
    ms: options.ms ?? 42,
    redirects: options.redirects ?? 0,
  };
}

/**
 * Replace global fetch with a stub serving `routes` keyed by exact URL.
 * Any URL not in `routes` returns 404. Returns a restore function.
 */
export function installFetchStub(routes: Record<string, StubRoute>): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const route = routes[url];
    if (!route) return new Response("Not found", { status: 404 });
    return new Response(route.body, { status: route.status, headers: route.headers });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

/** Status of one check by label, or undefined when the label is absent. */
export function checkStatus(result: SeoToolResult, label: string): SeoCheckStatus | undefined {
  return result.checks.find((c) => c.label === label)?.status;
}

/** Routes serving the good page at / and 200 for the sitemap sample URLs. */
export function goodPageRoutes(extra: Record<string, StubRoute> = {}): Record<string, StubRoute> {
  return {
    [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML },
    [`${ORIGIN}/about`]: { status: 200, body: GOOD_HTML },
    [`${ORIGIN}/robots.txt`]: { status: 200, body: ROBOTS_TXT },
    [`${ORIGIN}/sitemap.xml`]: { status: 200, body: SITEMAP_XML },
    [`${ORIGIN}/llms.txt`]: { status: 200, body: LLMS_TXT },
    ...extra,
  };
}
