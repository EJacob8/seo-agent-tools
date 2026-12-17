/**
 * Fixture-based integration tests for all 19 analyzers in ./seo-tools.ts,
 * driven both directly via `runAnalyzer` with canned `FetchResult` fixtures
 * (zero network / DNS) and end-to-end through `runSeoCheck` with a stubbed
 * `fetch` (see ./fixtures.ts).
 *
 * Scores below are hand-computed from the analyzer weights in
 * seo-tools.ts (pass = 1, warn = 0.5, fail = 0 of the check weight):
 * e.g. the good technical page passes all 14 checks (weight 19) -> 100,
 * the good schema page earns 9.5 of 10 -> 95.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { runAnalyzer, runSeoCheck, SEO_TOOL_IDS, type SeoToolId } from "./seo-tools";
import {
  BACKLINKS_WEAK_HTML,
  BAD_HTML,
  checkStatus,
  COMPETITOR_HTML,
  goodPageRoutes,
  GOOD_HTML,
  HEADINGS_BROKEN_HTML,
  IMAGES_HTML,
  installFetchStub,
  LLMS_TXT,
  LINKS_HTML,
  LOCAL_HTML,
  makeFetchResult,
  ORIGIN,
  READABILITY_DENSE_HTML,
  READABILITY_EASY_HTML,
  ROBOTS_BLOCK_ALL,
  ROBOTS_OPEN_TXT,
  ROBOTS_TXT,
  SCHEMA_GOOD_HTML,
  SCHEMA_INVALID_HTML,
  SCHEMA_NONE_HTML,
  SITEMAP_CDATA_XML,
  SITEMAP_ESCAPED_XML,
  SITEMAP_NS_XML,
  SERP_TRUNCATED_HTML,
  SITEMAP_INDEX_XML,
  SITEMAP_XML,
  STRICT_SECURITY_HEADERS,
  type StubRoute,
} from "./fixtures";

describe("technical analyzer", () => {
  it("scores 100 for a well-formed page with reachable robots/sitemap", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(result.tool, "technical");
    assert.equal(result.score, 100);
    assert.equal(result.error, undefined);
    assert.equal(result.checks.length, 17);
    for (const check of result.checks) assert.equal(check.status, "pass");
    assert.match(result.summary, /Technical foundations look solid/);
  });

  it("fails the right checks for a 404 page with no meta tags", async (t) => {
    const restore = installFetchStub({
      [`${ORIGIN}/broken`]: { status: 404, body: BAD_HTML },
    });
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/broken` });
    assert.equal(result.score, 64);
    assert.equal(checkStatus(result, "HTTP status"), "fail");
    assert.equal(checkStatus(result, "HTTPS"), "pass");
    assert.equal(checkStatus(result, "Title tag"), "pass");
    assert.equal(checkStatus(result, "Meta description"), "fail");
    assert.equal(checkStatus(result, "Canonical URL"), "warn");
    assert.equal(checkStatus(result, "H1 heading"), "fail");
    assert.equal(checkStatus(result, "Mobile viewport"), "fail");
    assert.equal(checkStatus(result, "Character encoding"), "warn");
    // The stub answers 404 for robots.txt: no file, everything allowed (#225).
    assert.equal(checkStatus(result, "robots.txt reachable"), "warn");
    assert.equal(checkStatus(result, "sitemap.xml reachable"), "warn");
    assert.match(result.summary, /technical problems found/);
  });

  it("accepts a relative self-referencing canonical (href='/')", async (t) => {
    // A relative canonical is valid HTML; before the fix the analyzer
    // fed the raw href to fetchSafe, which threw on a relative URL and
    // reported the canonical as unreachable.
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="/">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Canonical target valid"), "pass");
  });

  it("resolves a relative canonical to a live page before checking it", async (t) => {
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="/about">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Canonical target valid"), "pass");
    assert.match(
      result.checks.find((c) => c.label === "Canonical target valid")?.detail ?? "",
      /https:\/\/example\.com\/about/,
    );
  });

  it("still fails a relative canonical that points at a 404", async (t) => {
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="/missing">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical target valid"), "fail");
    assert.match(
      result.checks.find((c) => c.label === "Canonical target valid")?.detail ?? "",
      /https:\/\/example\.com\/missing returns HTTP 404/,
    );
  });

  it("skips an empty canonical and uses the valid one after it", async (t) => {
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="">\n<link rel="canonical" href="https://example.com/">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical URL"), "pass");
    assert.equal(checkStatus(result, "Canonical target valid"), "pass");
  });

  it("warns when two canonical tags declare different URLs", async (t) => {
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="https://example.com/">\n<link rel="canonical" href="https://example.com/other">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical URL"), "warn");
    assert.match(
      result.checks.find((c) => c.label === "Canonical URL")?.detail ?? "",
      /2 canonical link tags declare 2 different URLs/,
    );
  });

  it("does not warn when the same canonical is declared twice", async (t) => {
    const page = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="https://example.com/">\n<link rel="canonical" href="https://example.com/">',
    );
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
    t.after(restore);
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical URL"), "pass");
  });
});

describe("schema analyzer", () => {
  it("scores 95 for valid Article JSON-LD (microdata warns)", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: SCHEMA_GOOD_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    assert.equal(result.score, 95);
    assert.equal(checkStatus(result, "JSON-LD present"), "pass");
    assert.equal(checkStatus(result, "JSON-LD is valid JSON"), "pass");
    assert.equal(checkStatus(result, "Schema types found"), "pass");
    assert.equal(checkStatus(result, "@context declared"), "pass");
    assert.equal(checkStatus(result, "Article required fields"), "pass");
    assert.equal(checkStatus(result, "Microdata"), "warn");
    assert.deepEqual(result.items, [
      { label: "Article", value: "JSON-LD", status: "pass" },
      { label: "Person", value: "JSON-LD", status: "pass" },
    ]);
  });

  it("reads an @type written as a schema.org URL as the bare type (#229)", async () => {
    for (const type of ["https://schema.org/Product", "http://www.schema.org/Product", "schema:Product", "HTTPS://SCHEMA.ORG/Product"]) {
      const body = `<html><head><title>Product page</title><script type="application/ld+json">{"@context":"https://schema.org","@type":${JSON.stringify(type)},"name":"Kettle"}</script></head><body><h1>Kettle</h1></body></html>`;
      const result = await runAnalyzer("schema", makeFetchResult(body));
      assert.match(result.checks.find((c) => c.label === "Schema types found")?.detail ?? "", /Types detected: Product\./, type);
      assert.equal(checkStatus(result, "Product required fields"), "warn", type);
      assert.match(result.checks.find((c) => c.label === "Product required fields")?.detail ?? "", /offers/, type);
      assert.equal(checkStatus(result, "Product offer price"), "fail", type);
    }
  });

  it("normalises a schema.org URL inside an @type array and the local check (#229)", async () => {
    const body = `<html><head><title>Bakery</title><script type="application/ld+json">{"@context":"https://schema.org","@type":["https://schema.org/Bakery","https://schema.org/LocalBusiness"],"name":"Crumbs"}</script></head><body><h1>Crumbs</h1></body></html>`;
    const schema = await runAnalyzer("schema", makeFetchResult(body));
    assert.match(schema.checks.find((c) => c.label === "Schema types found")?.detail ?? "", /Types detected: Bakery, LocalBusiness\./);
    assert.equal(checkStatus(schema, "LocalBusiness required fields"), "pass");
    const local = await runAnalyzer("local", makeFetchResult(body));
    assert.equal(checkStatus(local, "LocalBusiness schema"), "pass");
    assert.doesNotMatch(local.checks.find((c) => c.label === "LocalBusiness schema")?.detail ?? "", /schema\.org/);
  });

  it("fails valid-JSON for an unparseable block (score 56)", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: SCHEMA_INVALID_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    assert.equal(result.score, 56);
    assert.equal(checkStatus(result, "JSON-LD is valid JSON"), "fail");
    assert.match(result.summary, /No usable structured data on this page/);
  });

  it("recognises JSON-LD whose type has MIME parameters, whitespace, other case or no quotes", async (t) => {
    const types = [
      `type="application/ld+json; charset=utf-8"`,
      `type=" application/ld+json "`,
      `type="Application/LD+JSON"`,
      `type=application/ld+json`,
    ];
    for (const type of types) {
      const body = SCHEMA_GOOD_HTML.replace(`type="application/ld+json"`, type);
      assert.notEqual(body, SCHEMA_GOOD_HTML);
      const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body } }));
      try {
        const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
        assert.equal(result.score, 95, type);
        assert.equal(checkStatus(result, "JSON-LD present"), "pass", type);
        assert.equal(checkStatus(result, "Schema types found"), "pass", type);
      } finally {
        restore();
      }
    }
  });

  it("treats a null, false, blank or empty required field as missing (#230)", async () => {
    const cases: [string, string, string][] = [
      [`{"@type":"Article","headline":null}`, "Article", "headline"],
      [`{"@type":"Article","headline":"   "}`, "Article", "headline"],
      [`{"@type":"Organization","name":false}`, "Organization", "name"],
      [`{"@type":"Product","name":"Kettle","offers":[]}`, "Product", "offers"],
      [`{"@type":"Product","name":"Kettle","offers":{}}`, "Product", "offers"],
      [`{"@type":"FAQPage","mainEntity":[]}`, "FAQPage", "mainEntity"],
    ];
    for (const [json, type, field] of cases) {
      const body = `<html><head><title>t</title><script type="application/ld+json">${json}</script></head><body><h1>t</h1></body></html>`;
      const result = await runAnalyzer("schema", makeFetchResult(body));
      assert.equal(checkStatus(result, `${type} required fields`), "warn", json);
      assert.match(result.checks.find((c) => c.label === `${type} required fields`)?.detail ?? "", new RegExp(`: ${field}\\.$`), json);
    }
  });

  it("still passes required fields that hold a value, including 0 (#230)", async () => {
    const body = `<html><head><title>t</title><script type="application/ld+json">[{"@type":"Article","headline":"Hi"},{"@type":"Product","name":0,"offers":{"price":"1","priceCurrency":"USD"}}]</script></head><body><h1>t</h1></body></html>`;
    const result = await runAnalyzer("schema", makeFetchResult(body));
    assert.equal(checkStatus(result, "Article required fields"), "pass");
    assert.equal(checkStatus(result, "Product required fields"), "pass");
  });

  it("ignores non-JSON-LD scripts and still counts invalid JSON in a recognised block", async (t) => {
    const body = `<!doctype html><html><head><title>Schema test page</title></head><body>
<script type="application/json">{"@type":"Article"}</script>
<script type="text/javascript">var x = 1;</script>
<script data-type="application/ld+json">{"@type":"Article"}</script>
<script type="application/ld+json; charset=utf-8">{invalid json</script>
<h1>Schema test page</h1></body></html>`;
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body } })));
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    const present = result.checks.find((c) => c.label === "JSON-LD present");
    assert.equal(present?.status, "pass");
    assert.match(present?.detail ?? "", /^1 JSON-LD block found/);
    assert.equal(checkStatus(result, "JSON-LD is valid JSON"), "fail");
  });

  describe("Product offer price with an AggregateOffer (#231)", () => {
    const productWith = (offers: unknown) =>
      `<html><head><title>t</title><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Kettle", offers })}</script></head><body><h1>t</h1></body></html>`;
    const priceCheck = async (offers: unknown) =>
      (await runAnalyzer("schema", makeFetchResult(productWith(offers)))).checks.find((c) => c.label === "Product offer price");

    it("passes lowPrice/highPrice with priceCurrency and cites the range", async () => {
      const check = await priceCheck({ "@type": "AggregateOffer", lowPrice: "10", highPrice: "20", priceCurrency: "USD" });
      assert.equal(check?.status, "pass");
      assert.match(check?.detail ?? "", /price range \(10–20\) and currency \(USD\)/);
    });

    it("passes lowPrice alone with priceCurrency, and numeric prices", async () => {
      const check = await priceCheck({ "@type": "AggregateOffer", lowPrice: 9.5, priceCurrency: "EUR", offerCount: 4 });
      assert.equal(check?.status, "pass");
      assert.match(check?.detail ?? "", /price range \(9\.5 and up\)/);
    });

    it("still fails without priceCurrency or without any price", async () => {
      assert.equal((await priceCheck({ "@type": "AggregateOffer", lowPrice: "10", highPrice: "20" }))?.status, "fail");
      assert.equal((await priceCheck({ "@type": "AggregateOffer", highPrice: "20", priceCurrency: "USD" }))?.status, "fail");
      assert.equal((await priceCheck({ "@type": "AggregateOffer", lowPrice: "", priceCurrency: "USD" }))?.status, "fail");
    });

    it("keeps the single-price wording for an Offer", async () => {
      const check = await priceCheck({ "@type": "Offer", price: "15", priceCurrency: "USD" });
      assert.equal(check?.status, "pass");
      assert.match(check?.detail ?? "", /Offer carries price \(15\) and currency \(USD\)/);
    });
  });

  it("scores 25 with no structured data at all", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: SCHEMA_NONE_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    assert.equal(result.score, 25);
    assert.equal(checkStatus(result, "JSON-LD present"), "fail");
    assert.equal(checkStatus(result, "Schema types found"), "warn");
  });
});

describe("robots analyzer", () => {
  it("scores 97: GPTBot blocked, everyone else allowed", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("robots", { url: `${ORIGIN}/` });
    assert.equal(result.score, 97);
    assert.equal(checkStatus(result, "robots.txt exists"), "pass");
    assert.equal(checkStatus(result, "User-agent groups"), "pass");
    assert.equal(checkStatus(result, "Sitemap declared"), "pass");
    assert.equal(checkStatus(result, "Homepage crawlable"), "pass");
    assert.equal(checkStatus(result, "GPTBot access"), "warn");
    assert.equal(checkStatus(result, "ClaudeBot access"), "pass");
    assert.equal(checkStatus(result, "Important paths open"), "pass");
    assert.equal(result.rawText, ROBOTS_TXT.slice(0, 4000));
  });

  it("scores 55 when robots.txt blocks everything", async (t) => {
    const routes = goodPageRoutes({ [`${ORIGIN}/robots.txt`]: { status: 200, body: ROBOTS_BLOCK_ALL } });
    const restore = installFetchStub(routes);
    t.after(restore);
    const result = await runSeoCheck("robots", { url: `${ORIGIN}/` });
    assert.equal(result.score, 55);
    assert.equal(checkStatus(result, "Homepage crawlable"), "fail");
    assert.equal(checkStatus(result, "Sitemap declared"), "warn");
    assert.equal(checkStatus(result, "GPTBot access"), "warn");
    assert.equal(checkStatus(result, "Important paths open"), "warn");
  });

  it("warns (score 50) on a 404 robots.txt: no file means everything is allowed (#225)", async (t) => {
    const restore = installFetchStub({ [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML } });
    t.after(restore);
    const result = await runSeoCheck("robots", { url: `${ORIGIN}/` });
    assert.equal(result.score, 50);
    assert.equal(checkStatus(result, "robots.txt exists"), "warn");
    assert.match(result.checks[0].detail, /returns 404 — there is no robots\.txt, so crawlers may crawl everything/);
    assert.match(result.summary, /allowed by default/);
    assert.equal(result.checks.length, 1);
  });

  it("scores 0 when robots.txt answers 5xx or not at all (#225)", async (t) => {
    for (const robots of [{ status: 503, body: "busy" }, { status: 500, body: "" }, null]) {
      const routes: Record<string, StubRoute> = { [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML } };
      if (robots) routes[`${ORIGIN}/robots.txt`] = robots;
      const restore = installFetchStub(routes);
      const stubbed = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (!robots && String(input instanceof Request ? input.url : input) === `${ORIGIN}/robots.txt`) throw new TypeError("fetch failed");
        return stubbed(input, init);
      }) as typeof fetch;
      try {
        const label = robots ? String(robots.status) : "no answer";
        const result = await runSeoCheck("robots", { url: `${ORIGIN}/` });
        assert.equal(result.score, 0, label);
        assert.equal(checkStatus(result, "robots.txt exists"), "fail", label);
        assert.match(result.checks[0].detail, robots ? new RegExp(`HTTP ${robots.status}.*disallowing the whole site`) : /no response/, label);
        assert.match(result.summary, /could not be read/, label);
        const technical = await runSeoCheck("technical", { url: `${ORIGIN}/` });
        assert.equal(checkStatus(technical, "robots.txt reachable"), "fail", label);
      } finally {
        restore();
      }
    }
  });
});

describe("sitemap analyzer", () => {
  it("scores 100 for a sitemap with live sampled URLs", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Sitemap exists"), "pass");
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.equal(checkStatus(result, "<lastmod> dates"), "pass");
    assert.equal(checkStatus(result, "Sampled URLs are live"), "pass");
    assert.match(result.summary, /2 URLs/);
    assert.equal(result.items?.length, 2);
  });

  it("scores 100 for a sitemap with namespace-prefixed locs", async (t) => {
    // <sm:loc> / <sm:lastmod> are legal sitemap XML; before the fix the
    // analyzer read only bare <loc> tags and reported "0 URLs listed".
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/sitemap.xml`]: { status: 200, body: SITEMAP_NS_XML } }));
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.equal(checkStatus(result, "<lastmod> dates"), "pass");
    assert.match(result.summary, /2 URLs/);
  });

  it("scores 100 for a sitemap with CDATA-wrapped locs", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/sitemap.xml`]: { status: 200, body: SITEMAP_CDATA_XML } }));
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.match(result.summary, /2 URLs/);
  });

  it("decodes XML-escaped &amp; in locs instead of sampling a dead URL", async (t) => {
    // The escaped URL is live at its decoded form; before the fix the
    // analyzer sampled the literal "...?a=1&amp;b=2" and reported it dead.
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/sitemap.xml`]: { status: 200, body: SITEMAP_ESCAPED_XML },
        [`${ORIGIN}/?a=1&b=2`]: { status: 200, body: GOOD_HTML },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.equal(checkStatus(result, "Sampled URLs are live"), "pass");
    assert.ok((result.items ?? []).some((i) => i.label === "https://example.com/?a=1&b=2"));
  });

  it("reads a gzipped sitemap declared in robots.txt", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/sitemap.xml`]: { status: 404, body: "" },
        [`${ORIGIN}/robots.txt`]: { status: 200, body: `User-Agent: *\nDisallow:\nSitemap: ${ORIGIN}/sitemap.xml.gz\n` },
        [`${ORIGIN}/sitemap.xml.gz`]: { status: 200, body: gzipSync(SITEMAP_XML) },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Sitemap exists"), "pass");
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.equal(checkStatus(result, "Sampled URLs are live"), "pass");
    assert.match(result.summary, /2 URLs/);
  });

  it("tries each robots.txt-declared sitemap until one answers (#236)", async (t) => {
    // First declared sitemap is dead, second is healthy but declared with
    // a relative value — the healthy one must be used.
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/sitemap.xml`]: { status: 404, body: "" },
        [`${ORIGIN}/robots.txt`]: {
          status: 200,
          body: `User-Agent: *\nDisallow:\nSitemap: ${ORIGIN}/old.xml\nSitemap: /main.xml\n`,
        },
        [`${ORIGIN}/old.xml`]: { status: 404, body: "" },
        [`${ORIGIN}/main.xml`]: { status: 200, body: SITEMAP_XML },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Sitemap exists"), "pass");
    assert.match(
      result.checks.find((c) => c.label === "Sitemap exists")?.detail ?? "",
      new RegExp(`Sitemap found at ${ORIGIN}/main\\.xml\\.`),
    );
    assert.equal(checkStatus(result, "URL count"), "pass");
  });

  it("reads gzipped child sitemaps of a sitemap index", async (t) => {
    const index = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${ORIGIN}/sitemap-pages.xml.gz</loc></sitemap>
</sitemapindex>`;
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/sitemap.xml`]: { status: 200, body: index },
        [`${ORIGIN}/sitemap-pages.xml.gz`]: { status: 200, body: gzipSync(SITEMAP_XML) },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    const count = result.checks.find((c) => c.label === "URL count");
    assert.equal(count?.status, "pass");
    assert.match(count?.detail ?? "", /counted 2 URLs/);
  });

  it("reports no URLs instead of throwing for a corrupt gzip sitemap", async (t) => {
    const corrupt = Uint8Array.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03]);
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/sitemap.xml`]: { status: 200, body: corrupt } }));
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Sitemap exists"), "pass");
    assert.equal(checkStatus(result, "URL count"), "fail");
  });

  it("scores 0 with no sitemap and none declared in robots.txt", async (t) => {
    const restore = installFetchStub({
      [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML },
      [`${ORIGIN}/robots.txt`]: { status: 200, body: "User-Agent: *\nDisallow:\n" },
    });
    t.after(restore);
    const result = await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    assert.equal(result.score, 0);
    assert.equal(checkStatus(result, "Sitemap exists"), "fail");
    assert.equal(result.checks.length, 1);
    assert.match(result.summary, /No sitemap could be fetched/);
  });

  it("follows a <sitemapindex> and samples URLs from child sitemaps", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/sitemap.xml`]: { status: 200, body: SITEMAP_INDEX_XML },
        [`${ORIGIN}/sitemap-posts.xml`]: { status: 200, body: SITEMAP_XML },
      }),
    );
    t.after(restore);
    const result = await runAnalyzer("sitemap", makeFetchResult(GOOD_HTML));
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Sitemap format"), "pass");
    assert.equal(checkStatus(result, "URL count"), "pass");
    assert.equal(checkStatus(result, "Sampled URLs are live"), "pass");
  });
});

describe("charset declarations (#223)", () => {
  const page = (head: string) => `<html><head><title>T</title>${head}</head><body><h1>Hi</h1></body></html>`;
  const technical = async (head: string) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page(head) } }));
    try {
      return await runSeoCheck("technical", { url: `${ORIGIN}/` });
    } finally {
      restore();
    }
  };
  const detailOf = (result: { checks: { label: string; detail: string }[] }, label: string) => result.checks.find((c) => c.label === label)?.detail ?? "";

  it("finds <meta http-equiv=\"Content-Type\"> in both checkers", async () => {
    const head = `<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">`;
    const tech = await technical(head);
    assert.equal(checkStatus(tech, "Character encoding"), "pass");
    assert.equal(detailOf(tech, "Character encoding"), "Charset declared via http-equiv: UTF-8");
    const meta = await runAnalyzer("metatags", makeFetchResult(page(head)));
    assert.equal(checkStatus(meta, "Charset"), "pass");
    assert.equal(meta.items?.find((i) => i.label === "Charset")?.value, "UTF-8");
  });

  it("reads the http-equiv form with no space before charset, and never a charset inside another attribute's value", async () => {
    const tech = await technical(`<meta http-equiv="Content-Type" content="text/html;charset=utf-8">`);
    assert.equal(detailOf(tech, "Character encoding"), "Charset declared via http-equiv: utf-8");
    const meta = await runAnalyzer("metatags", makeFetchResult(page(`<meta name="x" content="a charset=bogus">`)));
    assert.equal(checkStatus(meta, "Charset"), "fail");
  });

  it("reads a quoted or spaced charset and any http-equiv case", async () => {
    const meta = await runAnalyzer("metatags", makeFetchResult(page(`<meta HTTP-EQUIV="content-type" content='text/html;charset = "windows-1252"'>`)));
    assert.equal(meta.items?.find((i) => i.label === "Charset")?.value, "windows-1252");
  });

  it("does not count a commented-out <meta charset> or an http-equiv without a charset", async () => {
    for (const head of [`<!-- <meta charset="utf-8"> -->`, `<meta http-equiv="Content-Type" content="text/html">`, `<meta name="content-type" content="x">`]) {
      assert.equal(checkStatus(await technical(head), "Character encoding"), "warn", head);
      assert.equal(checkStatus(await runAnalyzer("metatags", makeFetchResult(page(head))), "Charset"), "fail", head);
    }
  });

  it("still prefers <meta charset>", async () => {
    const tech = await technical(`<meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">`);
    assert.equal(detailOf(tech, "Character encoding"), "Charset declared: utf-8");
  });
});

describe("on-page analyzer", () => {
  it("checks counts and order using only rendered headings", async (t) => {
    const body = `<!-- <h2>Old</h2> --><script>const s = "<h1>Fake</h1>";</script>
      <template><h2>Hidden</h2></template><h1>Real</h1>`;
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body } })));
    const result = await runSeoCheck("onpage", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "H1 count"), "pass");
    assert.equal(checkStatus(result, "Heading order"), "pass");
    assert.equal(checkStatus(result, "H2 / H3 structure"), "fail");
  });

  it("leaves template and svg text out of the word count", async (t) => {
    const body = `<body>
      <!-- ${"comment ".repeat(400)} -->
      <template><p>${"template ".repeat(400)}</p></template>
      <svg viewBox="0 0 10 10"><text>${"label ".repeat(400)}</text></svg>
      <script>const s = "${"script ".repeat(400)}";</script>
      <p>Real.</p></body>`;
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body } })));
    const result = await runSeoCheck("onpage", { url: `${ORIGIN}/` });
    const wordCount = result.checks.find((c) => c.label === "Word count");
    assert.equal(wordCount?.status, "fail");
    assert.match(wordCount?.detail ?? "", /^1 words of readable text\./);
  });

  it("scores 100 for the well-formed page", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("onpage", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    for (const check of result.checks) assert.equal(check.status, "pass");
  });

  it("scores 14 for a thin page with no structure", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: BAD_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("onpage", { url: `${ORIGIN}/` });
    assert.equal(result.score, 14);
    assert.equal(checkStatus(result, "Title length"), "fail");
    assert.equal(checkStatus(result, "Meta description length"), "fail");
    assert.equal(checkStatus(result, "H1 count"), "fail");
    assert.equal(checkStatus(result, "H2 / H3 structure"), "fail");
    assert.equal(checkStatus(result, "Word count"), "fail");
    assert.equal(checkStatus(result, "Internal links"), "fail");
  });
});

describe("robots meta: none and crawler-specific metas (#228)", () => {
  const page = (metas: string) => `<html><head><title>T</title>${metas}</head><body><h1>Hi</h1></body></html>`;
  const detail = (result: { checks: { label: string; detail: string }[] }) => result.checks.find((c) => c.label === "Robots meta")?.detail ?? "";
  const robotsCheck = async (tool: "technical" | "metatags", metas: string) => {
    if (tool === "technical") {
      const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page(metas) } }));
      try {
        return await runSeoCheck("technical", { url: `${ORIGIN}/` });
      } finally {
        restore();
      }
    }
    return runAnalyzer("metatags", makeFetchResult(page(metas)));
  };

  for (const tool of ["technical", "metatags"] as const) {
    it(`${tool}: content="none" blocks indexing`, async () => {
      const result = await robotsCheck(tool, `<meta name="robots" content="none">`);
      assert.equal(checkStatus(result, "Robots meta"), "fail");
      assert.match(detail(result), /Robots meta: “none” \(“none” means noindex, nofollow\) — this page asks search engines NOT to index it\./);
    });

    it(`${tool}: a googlebot or bingbot noindex blocks indexing, naming the engine`, async () => {
      const google = await robotsCheck(tool, `<meta name="robots" content="index, follow"><meta name="Googlebot" content="noindex">`);
      assert.equal(checkStatus(google, "Robots meta"), "fail");
      assert.match(detail(google), /googlebot meta: “noindex” — this page asks Google NOT to index it\./);
      const bing = await robotsCheck(tool, `<meta name="bingbot" content="NONE">`);
      assert.equal(checkStatus(bing, "Robots meta"), "fail");
      assert.match(detail(bing), /asks Bing NOT to index it/);
    });

    it(`${tool}: index directives and other crawlers' metas still pass`, async () => {
      for (const metas of [`<meta name="robots" content="index, follow, max-snippet:-1">`, `<meta name="googlebot" content="nosnippet">`, `<meta name="robots" content="nonetheless">`]) {
        assert.equal(checkStatus(await robotsCheck(tool, metas), "Robots meta"), "pass", metas);
      }
    });
  }

  it("metatags lists a crawler-specific meta in the table", async () => {
    const result = await runAnalyzer("metatags", makeFetchResult(page(`<meta name="googlebot" content="noindex">`)));
    assert.deepEqual(result.items?.find((i) => i.label === "googlebot meta"), { label: "googlebot meta", value: "noindex", status: "fail" });
    assert.equal(result.items?.find((i) => i.label === "Robots meta")?.status, "pass");
  });
});

describe("meta-tags analyzer", () => {
  it("scores 100 when every tag is present", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("metatags", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(result.items?.length, 13);
    assert.equal(checkStatus(result, "Open Graph title"), "pass");
    assert.equal(checkStatus(result, "Twitter card"), "pass");
    assert.equal(checkStatus(result, "Language (html lang)"), "pass");
  });

  it("fails the missing core tags on a thin page", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: BAD_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("metatags", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Title tag"), "pass");
    assert.equal(checkStatus(result, "Meta description"), "fail");
    assert.equal(checkStatus(result, "Open Graph title"), "fail");
    assert.equal(checkStatus(result, "Viewport"), "fail");
    assert.match(result.summary, /core tag\(s\) missing/);
  });

  it("warns on conflicting canonicals and skips an empty first canonical", async (t) => {
    const conflicting = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="https://example.com/">\n<link rel="canonical" href="https://example.com/other">',
    );
    let restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: conflicting } }));
    t.after(restore);
    let result = await runSeoCheck("metatags", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical URL"), "warn");
    restore();

    const emptyFirst = GOOD_HTML.replace(
      '<link rel="canonical" href="https://example.com/">',
      '<link rel="canonical" href="  ">\n<link rel="canonical" href="https://example.com/">',
    );
    restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: emptyFirst } }));
    t.after(restore);
    result = await runSeoCheck("metatags", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Canonical URL"), "pass");
  });
});

describe("images analyzer", () => {
  it("scores 75: one missing alt, one without dimensions, lazy hero, half modern, files healthy", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/`]: { status: 200, body: IMAGES_HTML },
        [`${ORIGIN}/a.webp`]: { status: 200, body: "x" },
        [`${ORIGIN}/b.webp`]: { status: 200, body: "x" },
        [`${ORIGIN}/c.png`]: { status: 200, body: "x" },
        [`${ORIGIN}/d.jpg`]: { status: 200, body: "x" },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("images", { url: `${ORIGIN}/` });
    assert.equal(result.score, 75);
    assert.equal(checkStatus(result, "Images found"), "pass");
    assert.equal(checkStatus(result, "Alt text coverage"), "warn");
    assert.equal(checkStatus(result, "Width & height attributes"), "warn");
    // The fixture's first image ("Hero image") is lazy (#240).
    assert.equal(checkStatus(result, "Lazy loading"), "warn");
    assert.equal(checkStatus(result, "Modern formats (WebP/AVIF)"), "warn");
    assert.equal(checkStatus(result, "Image files reachable"), "pass");
    assert.equal(checkStatus(result, "Image file weight"), "pass");
    assert.equal(result.items?.length, 4);
  });

  describe("SVG in the modern-format check (#239)", () => {
    // The image files themselves 404 from the stub; only the format check matters here.
    const modernCheck = async (imgs: string) => {
      const restore = installFetchStub({});
      try {
        const result = await runAnalyzer("images", makeFetchResult(`<html><head><title>T</title></head><body><h1>Hi</h1>${imgs}</body></html>`));
        return result.checks.find((c) => c.label === "Modern formats (WebP/AVIF)");
      } finally {
        restore();
      }
    };
    const img = (src: string) => `<img src="${src}" alt="x" width="10" height="10" loading="lazy">`;

    it("passes a page whose images are all SVG", async () => {
      const check = await modernCheck(["a", "b", "c", "d", "e", "f"].map((n) => img(`/icons/${n}.svg`)).join(""));
      assert.equal(check?.status, "pass");
      assert.match(check?.detail ?? "", /^6 of 6 images use WebP or AVIF or are SVG vectors \(6\)\./);
    });

    it("still warns on the legacy rasters next to SVG and WebP", async () => {
      const check = await modernCheck([img("/logo.svg"), img("/hero.webp"), img("/photo.jpg")].join(""));
      assert.equal(check?.status, "warn");
      assert.match(check?.detail ?? "", /^2 of 3 images/);
    });

    it("keeps the old wording and the fail when there is no SVG", async () => {
      const check = await modernCheck([img("/a.png"), img("/b.gif")].join(""));
      assert.equal(check?.status, "fail");
      assert.match(check?.detail ?? "", /^0 of 2 images use WebP or AVIF\. Legacy/);
    });
  });

  describe("image file weight without Content-Length (#203)", () => {
    const page = (src: string) =>
      `<!doctype html><html><head><title>Weight</title></head><body><h1>Weight</h1>` +
      `<img src="${src}" alt="Hero" width="1200" height="630" loading="lazy"></body></html>`;
    const weigh = async (route: StubRoute) => {
      const restore = installFetchStub(
        goodPageRoutes({
          [`${ORIGIN}/`]: { status: 200, body: page("/hero.webp") },
          [`${ORIGIN}/hero.webp`]: route,
        }),
      );
      try {
        return await runSeoCheck("images", { url: `${ORIGIN}/` });
      } finally {
        restore();
      }
    };
    const weight = (result: Awaited<ReturnType<typeof weigh>>) =>
      result.checks.find((c) => c.label === "Image file weight");

    it("fails a 600 KB image served without Content-Length, without reading it all", async () => {
      const result = await weigh({ status: 200, body: new Uint8Array(614_400) });
      assert.equal(checkStatus(result, "Image files reachable"), "pass");
      assert.equal(weight(result)?.status, "fail");
      assert.match(weight(result)?.detail ?? "", /^1 sampled image\(s\) exceed 200 KB: \d+\+ KB/);
      assert.doesNotMatch(weight(result)?.detail ?? "", /\b1 KB/);
      assert.ok(result.score < 100);
    });

    it("warns on a 300 KB image served without Content-Length and reports its size", async () => {
      const result = await weigh({ status: 200, body: new Uint8Array(300_000) });
      assert.equal(weight(result)?.status, "warn");
      assert.match(weight(result)?.detail ?? "", /: 293 KB —/);
    });

    it("passes a small image served without Content-Length", async () => {
      const result = await weigh({ status: 200, body: new Uint8Array(40_000) });
      assert.equal(weight(result)?.status, "pass");
      assert.match(weight(result)?.detail ?? "", /\(largest: 39 KB\)/);
    });

    it("still takes the size from Content-Length when it is sent", async () => {
      const result = await weigh({ status: 200, body: "x", headers: { "content-length": "614400" } });
      assert.equal(weight(result)?.status, "fail");
      assert.match(weight(result)?.detail ?? "", /: 600 KB —/);
    });

    it("still reports a broken image", async () => {
      const result = await weigh({ status: 404, body: new Uint8Array(614_400) });
      assert.equal(checkStatus(result, "Image files reachable"), "fail");
    });
  });

  it("warns when the page has no images", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: BAD_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("images", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Images found"), "warn");
    assert.equal(result.checks.length, 1);
  });
});

const ARRAY_TYPE_HTML = `
  <script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[
      {"@type":["LocalBusiness","Store"],"name":"Example Shop"},
      {"@type":["Store"]}
    ]}
  </script>
  <script type="application/ld+json">{"@type":"Organization",}</script>
`;

describe("images: lazy loading by position (#240)", () => {
  const lazyCheck = async (imgs: string[]) => {
    const restore = installFetchStub({});
    try {
      const html = `<html><head><title>T</title></head><body><h1>Hi</h1>${imgs.join("")}</body></html>`;
      return (await runAnalyzer("images", makeFetchResult(html))).checks.find((c) => c.label === "Lazy loading");
    } finally {
      restore();
    }
  };
  const img = (n: number, lazy: boolean) => `<img src="/i${n}.webp" alt="x" width="10" height="10"${lazy ? ' loading="lazy"' : ""}>`;

  it("warns when every image, the hero included, is lazy", async () => {
    const check = await lazyCheck(Array.from({ length: 10 }, (_, n) => img(n, true)));
    assert.equal(check?.status, "warn");
    assert.match(check?.detail ?? "", /^10 of 10 images use loading="lazy"\. The first image \(https:\/\/example\.com\/i0\.webp\), most likely the hero, is lazy too/);
    assert.match(check?.detail ?? "", /fetchpriority="high"/);
  });

  it("passes an eager hero with lazy images below it", async () => {
    const check = await lazyCheck([img(0, false), img(1, true), img(2, true)]);
    assert.equal(check?.status, "pass");
    assert.match(check?.detail ?? "", /first image loads eagerly and images further down are lazy/);
  });

  it("passes a single eager image, and still warns when nothing is lazy", async () => {
    assert.equal((await lazyCheck([img(0, false)]))?.status, "pass");
    assert.equal((await lazyCheck([img(0, true)]))?.status, "warn");
    const none = await lazyCheck([img(0, false), img(1, false), img(2, false)]);
    assert.equal(none?.status, "warn");
    assert.match(none?.detail ?? "", /^0 of 3 images use loading="lazy"\. Below-the-fold images should be lazy/);
  });
});

describe("local analyzer", () => {

  it("finds local schema in an array and ignores malformed JSON-LD", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: ARRAY_TYPE_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("local", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "LocalBusiness schema"), "pass");
    assert.equal(result.items?.find((i) => i.label === "Schema types")?.value, "LocalBusiness, Store");
  });
  it("scores 100 with LocalBusiness schema, NAP and a Maps link", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: LOCAL_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("local", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "LocalBusiness schema"), "pass");
    assert.equal(checkStatus(result, "Phone number on page"), "pass");
    assert.equal(checkStatus(result, "Address signals"), "pass");
    assert.equal(checkStatus(result, "Google Maps link or embed"), "pass");
    assert.equal(checkStatus(result, "Opening hours"), "pass");
    assert.equal(checkStatus(result, "Review / rating schema"), "pass");
  });

  it("fails the core signals on a page with no local data", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: BAD_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("local", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "LocalBusiness schema"), "fail");
    assert.equal(checkStatus(result, "Phone number on page"), "fail");
    assert.equal(checkStatus(result, "Address signals"), "fail");
    assert.equal(checkStatus(result, "Opening hours"), "fail");
  });

  it("passes the phone check for an international number with a tel: link", async () => {
    const html = `<html><body><p>Call us on +44 20 7946 0958</p><a href="tel:+442079460958">Call us</a></body></html>`;
    const result = await runAnalyzer("local", makeFetchResult(html));
    assert.equal(checkStatus(result, "Phone number on page"), "pass");
    assert.equal(result.items?.find((i) => i.label === "Phone")?.value, "+442079460958");
  });

  it("passes the phone check when the number exists only as a tel: link", async () => {
    const html = `<html><body><a href="tel:+92-300-1234567">Call us</a></body></html>`;
    const result = await runAnalyzer("local", makeFetchResult(html));
    assert.equal(checkStatus(result, "Phone number on page"), "pass");
    assert.equal(result.items?.find((i) => i.label === "Phone")?.value, "+92-300-1234567");
  });

  it("passes the phone check for an international number in text alone", async () => {
    const html = `<html><body><p>Telefon: +49 30 901820</p></body></html>`;
    const result = await runAnalyzer("local", makeFetchResult(html));
    assert.equal(checkStatus(result, "Phone number on page"), "pass");
    assert.equal(result.items?.find((i) => i.label === "Phone")?.value, "+49 30 901820");
  });

  it("still fails the phone check for a too-short tel: link", async () => {
    const html = `<html><body><a href="tel:12345">Call us</a></body></html>`;
    const result = await runAnalyzer("local", makeFetchResult(html));
    assert.equal(checkStatus(result, "Phone number on page"), "fail");
  });
});

describe("sitemap: format check (#235)", () => {
  const run = async (route: StubRoute) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/sitemap.xml`]: route }));
    try {
      return await runSeoCheck("sitemap", { url: `${ORIGIN}/` });
    } finally {
      restore();
    }
  };
  const detail = (result: { checks: { label: string; detail: string }[] }, label: string) => result.checks.find((c) => c.label === label)?.detail ?? "";

  it("fails an HTML soft-404 served with 200 at /sitemap.xml", async () => {
    const result = await run({ status: 200, body: GOOD_HTML, headers: { "content-type": "text/html; charset=utf-8" } });
    assert.equal(checkStatus(result, "Sitemap exists"), "pass");
    assert.equal(checkStatus(result, "Sitemap format"), "fail");
    assert.match(detail(result, "Sitemap format"), /answers with an HTML page \(Content-Type: text\/html\), not sitemap XML/);
    assert.match(result.summary, /does not serve sitemap XML \(it is an HTML page\)/);
  });

  it("recognises HTML by its markup when the content type doesn't say so", async () => {
    // A stubbed string body is sent as text/plain.
    const result = await run({ status: 200, body: "\uFEFF<!-- shell --><!DOCTYPE html><html><body><div id=app></div></body></html>" });
    assert.equal(checkStatus(result, "Sitemap format"), "fail");
    assert.match(detail(result, "Sitemap format"), /answers with an HTML page \(Content-Type: text\/plain\), not sitemap XML/);
  });

  it("fails other non-sitemap bodies too", async () => {
    const result = await run({ status: 200, body: `{"error":"not found"}`, headers: { "content-type": "application/json" } });
    assert.equal(checkStatus(result, "Sitemap format"), "fail");
    assert.match(detail(result, "Sitemap format"), /has no <urlset> or <sitemapindex> element/);
  });

  it("still passes a urlset or a sitemap index, whatever the content type", async () => {
    for (const body of [SITEMAP_XML, SITEMAP_NS_XML, SITEMAP_INDEX_XML]) {
      const result = await run({ status: 200, body, headers: { "content-type": "text/html" } });
      assert.equal(checkStatus(result, "Sitemap format"), "pass");
    }
  });
});

describe("backlinks analyzer", () => {
  it("scores 100 for a healthy outgoing profile", async (t) => {
    const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: LINKS_HTML } }));
    t.after(restore);
    const result = await runSeoCheck("backlinks", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Outgoing external links"), "pass");
    assert.equal(checkStatus(result, "Unique external domains"), "pass");
    assert.equal(checkStatus(result, "Follow vs nofollow"), "pass");
    assert.equal(checkStatus(result, "Anchor text quality"), "pass");
    assert.equal(checkStatus(result, "Links to insecure (http) pages"), "pass");
    assert.equal(result.items?.length, 3);
  });

  it("warns on insecure http links, empty anchors and heavy nofollow ratio", async () => {
    const result = await runAnalyzer("backlinks", makeFetchResult(BACKLINKS_WEAK_HTML));
    // Outgoing external links (w=2): pass (2), Unique domains (w=1): pass (1),
    // Follow vs nofollow (w=1): warn (0.5), Anchor quality (w=1): warn (0.5),
    // Insecure http (w=1): warn (0.5) => 4.5 / 6 = 75
    assert.equal(result.score, 75);
    assert.equal(checkStatus(result, "Outgoing external links"), "pass");
    assert.equal(checkStatus(result, "Follow vs nofollow"), "warn");
    assert.equal(checkStatus(result, "Anchor text quality"), "warn");
    assert.equal(checkStatus(result, "Links to insecure (http) pages"), "warn");
    assert.equal(result.items?.length, 2);
    assert.equal(result.items?.[0].status, "warn");
  });

  it("warns when a page has zero outgoing external links", async () => {
    const result = await runAnalyzer("backlinks", makeFetchResult(BAD_HTML));
    // Outgoing (w=2): warn (1), Unique domains (w=1): warn (0.5), Follow vs nofollow (w=1): warn (0.5),
    // Anchor quality (w=1): pass (1), Insecure http (w=1): pass (1) => 4 / 6 = 67
    assert.equal(result.score, 67);
    assert.equal(checkStatus(result, "Outgoing external links"), "warn");
    assert.equal(checkStatus(result, "Unique external domains"), "warn");
    assert.equal(result.items?.length, 0);
  });
});

describe("backlinks: labelled image and icon links have anchor text (#244)", () => {
  it("passes 'Anchor text quality' when every external link has alt, aria-label or title", async () => {
    const html = `<html><head><title>T</title></head><body><h1>Hi</h1>
<a href="https://example.org/a"><img src="a.png" alt="Partner A"></a>
<a href="https://example.net/b" aria-label="Partner B"><svg><path d="M0 0"/></svg></a>
<a href="https://example.com.au/c" title="Partner C"><span class="logo"></span></a>
</body></html>`;
    const result = await runAnalyzer("backlinks", makeFetchResult(html));
    assert.equal(checkStatus(result, "Anchor text quality"), "pass");
  });

  it("still warns on an image link with empty alt and no other label", async () => {
    const html = `<html><head><title>T</title></head><body><h1>Hi</h1><a href="https://example.org/a"><img src="a.png" alt=""></a></body></html>`;
    const result = await runAnalyzer("backlinks", makeFetchResult(html));
    assert.equal(checkStatus(result, "Anchor text quality"), "warn");
  });
});

describe("internal analyzer", () => {
  it("scores 100 when internal targets are live and anchors descriptive", async (t) => {
    const extra: Record<string, StubRoute> = {
      [`${ORIGIN}/`]: { status: 200, body: LINKS_HTML },
      [`${ORIGIN}/services`]: { status: 200, body: GOOD_HTML },
      [`${ORIGIN}/blog`]: { status: 200, body: GOOD_HTML },
      [`${ORIGIN}/contact`]: { status: 200, body: GOOD_HTML },
    };
    const restore = installFetchStub(goodPageRoutes(extra));
    t.after(restore);
    const result = await runSeoCheck("internal", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Internal links found"), "pass");
    assert.equal(checkStatus(result, "Unique internal targets"), "pass");
    assert.equal(checkStatus(result, "Self-links"), "pass");
    assert.equal(checkStatus(result, "Anchor diversity"), "pass");
    assert.equal(checkStatus(result, "Broken internal links (spot check)"), "pass");
  });

  it("fails the broken-link spot check when a target 404s", async (t) => {
    const extra: Record<string, StubRoute> = {
      [`${ORIGIN}/`]: { status: 200, body: LINKS_HTML },
      [`${ORIGIN}/services`]: { status: 200, body: GOOD_HTML },
      [`${ORIGIN}/blog`]: { status: 200, body: GOOD_HTML },
      [`${ORIGIN}/contact`]: { status: 404, body: "Not found" },
    };
    const restore = installFetchStub(goodPageRoutes(extra));
    t.after(restore);
    const result = await runSeoCheck("internal", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Broken internal links (spot check)"), "fail");
    assert.match(result.summary, /1 broken in the spot check/);
  });

  it("fails the broken-link spot check on dead in-page anchors (#246)", async () => {
    const html = `<html><head><title>T</title></head><body><h1>Hi</h1>
      <a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href="#features">Features</a>
      <section id="features"></section></body></html>`;
    const result = await runAnalyzer("internal", makeFetchResult(html));
    assert.equal(checkStatus(result, "Broken internal links (spot check)"), "fail");
    const detail = result.checks.find((c) => c.label === "Broken internal links (spot check)")?.detail ?? "";
    assert.match(detail, /#pricing, #faq/);
    assert.match(result.summary, /2 broken in the spot check/);
  });
});

describe("ai-readiness: what counts as an llms.txt (#211)", () => {
  const run = async (llms: StubRoute) => {
    const routes = goodPageRoutes({ [`${ORIGIN}/robots.txt`]: { status: 200, body: ROBOTS_OPEN_TXT }, [`${ORIGIN}/llms.txt`]: llms });
    const restore = installFetchStub(routes);
    try {
      return await runSeoCheck("ai-readiness", { url: `${ORIGIN}/` });
    } finally {
      restore();
    }
  };
  const detail = (result: { checks: { label: string; detail: string }[] }, label: string) => result.checks.find((c) => c.label === label)?.detail ?? "";

  it("fails an HTML shell served with 200, however many URLs it holds", async () => {
    const shell = `<!doctype html><html><head><link rel="stylesheet" href="https://cdn.example.com/a.css"><script src="https://cdn.example.com/b.js"></script><script src="https://cdn.example.com/c.js"></script></head><body><div id="root"></div></body></html>`;
    const result = await run({ status: 200, body: shell });
    assert.equal(checkStatus(result, "llms.txt present"), "fail");
    assert.match(detail(result, "llms.txt present"), /answers HTTP 200 but is not an llms\.txt: it is an HTML page/);
    assert.equal(checkStatus(result, "llms.txt links to key pages"), undefined);
    assert.doesNotMatch(result.summary, /well set up/);
  });

  it("fails plain text with no markdown heading", async () => {
    const result = await run({ status: 200, body: "User-agent: *\nhttps://example.com/a https://example.com/b https://example.com/c\n" });
    assert.equal(checkStatus(result, "llms.txt present"), "fail");
    assert.match(detail(result, "llms.txt present"), /does not open with a markdown “# Title” heading/);
  });

  it("counts markdown links, not bare URLs", async () => {
    const result = await run({ status: 200, body: "# Site\n\nSee https://example.com/a, https://example.com/b and https://example.com/c.\n\n- [Guide](https://example.com/guide)\n" });
    assert.equal(checkStatus(result, "llms.txt present"), "pass");
    assert.equal(checkStatus(result, "llms.txt links to key pages"), "warn");
    assert.match(detail(result, "llms.txt links to key pages"), /contains 1 link\(s\)/);
  });

  it("accepts a BOM and leading blank lines before the heading", async () => {
    const result = await run({ status: 200, body: "\uFEFF\n\n" + LLMS_TXT });
    assert.equal(checkStatus(result, "llms.txt present"), "pass");
    assert.equal(checkStatus(result, "llms.txt links to key pages"), "pass");
  });
});

describe("ai-readiness analyzer", () => {
  it("scores 100 with llms.txt, open AI crawlers and rich content", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({ [`${ORIGIN}/robots.txt`]: { status: 200, body: ROBOTS_OPEN_TXT } }),
    );
    t.after(restore);
    const result = await runSeoCheck("ai-readiness", { url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "llms.txt present"), "pass");
    assert.equal(checkStatus(result, "llms.txt links to key pages"), "pass");
    assert.equal(checkStatus(result, "AI search bots allowed"), "pass");
    assert.equal(checkStatus(result, "AI training bots"), "pass");
    assert.equal(checkStatus(result, "Structured data for machines"), "pass");
    assert.equal(checkStatus(result, "Semantic HTML structure"), "pass");
  });

  it("scores 79 when llms.txt is missing (everything else passes)", async (t) => {
    const routes = goodPageRoutes({ [`${ORIGIN}/robots.txt`]: { status: 200, body: ROBOTS_OPEN_TXT } });
    delete routes[`${ORIGIN}/llms.txt`];
    const restore = installFetchStub(routes);
    t.after(restore);
    const result = await runSeoCheck("ai-readiness", { url: `${ORIGIN}/` });
    assert.equal(result.score, 79);
    assert.equal(checkStatus(result, "llms.txt present"), "fail");
    assert.equal(checkStatus(result, "llms.txt links to key pages"), undefined);
    assert.equal(checkStatus(result, "AI search bots allowed"), "pass");
  });
});

describe("ai-readiness: robots.txt that cannot be read (#210)", () => {
  const run = async (robots: StubRoute | "no answer") => {
    const routes = goodPageRoutes();
    delete routes[`${ORIGIN}/robots.txt`];
    if (robots !== "no answer") routes[`${ORIGIN}/robots.txt`] = robots;
    const restoreStub = installFetchStub(routes);
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (robots === "no answer" && url === `${ORIGIN}/robots.txt`) throw new TypeError("fetch failed");
      return stubbed(input, init);
    }) as typeof fetch;
    try {
      return await runSeoCheck("ai-readiness", { url: `${ORIGIN}/` });
    } finally {
      restoreStub();
    }
  };
  const detail = (result: { checks: { label: string; detail: string }[] }, label: string) => result.checks.find((c) => c.label === label)?.detail ?? "";

  for (const status of [500, 503]) {
    it(`fails "AI search bots allowed" on HTTP ${status}`, async () => {
      const result = await run({ status, body: "Service Unavailable" });
      assert.equal(checkStatus(result, "AI search bots allowed"), "fail");
      assert.match(detail(result, "AI search bots allowed"), new RegExp(`answered HTTP ${status}.*RFC 9309`));
      assert.equal(checkStatus(result, "AI training bots"), "warn");
      assert.doesNotMatch(result.summary, /well set up/);
    });
  }

  it("warns when robots.txt does not answer at all", async () => {
    const result = await run("no answer");
    assert.equal(checkStatus(result, "AI search bots allowed"), "warn");
    assert.match(detail(result, "AI search bots allowed"), /did not answer.*could not be verified/);
    assert.equal(checkStatus(result, "AI training bots"), "warn");
    assert.doesNotMatch(result.summary, /well set up/);
  });

  it("still passes a 404 or 410 robots.txt as allowed by default", async () => {
    for (const status of [404, 410]) {
      const result = await run({ status, body: "Not found" });
      assert.equal(checkStatus(result, "AI search bots allowed"), "pass", String(status));
      assert.match(detail(result, "AI search bots allowed"), /No robots\.txt — AI search bots are allowed by default/);
      assert.equal(checkStatus(result, "AI training bots"), "pass", String(status));
    }
  });
});

describe("competitor analyzer", () => {
  for (const [ours, theirs, status, verdict] of [
    [50, 200, "pass", "you're ahead"],
    [200, 50, "fail", "competitor is ahead"],
    [30, 60, "pass", "tied"],
    [25, 65, "pass", "tied"],
    [28, 70, "pass", "you're ahead"],
    [61, 60, "warn", "competitor is ahead"],
    [0, 200, "fail", "competitor is ahead"],
  ] as const) {
    it(`compares titles of ${ours} and ${theirs} characters against the target range`, async (t) => {
      const html = (n: number) => n ? `<title>${"x".repeat(n)}</title>` : "<p>No title</p>";
      const url2 = "https://example.org/";
      t.after(installFetchStub({ [url2]: { status: 200, body: html(theirs) } }));
      const result = await runAnalyzer("competitor", makeFetchResult(html(ours)), { url: `${ORIGIN}/`, url2 });
      const row = result.checks.find((c) => c.label === "Title length");
      assert.equal(row?.status, status);
      assert.equal(row?.detail, `You: ${ours} chars · Competitor: ${theirs} chars (aim for 30–60) — ${verdict}.`);
    });
  }


  it("counts unique schema types from arrays and strings, not malformed JSON-LD", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/`]: { status: 200, body: ARRAY_TYPE_HTML },
        "https://example.org/": { status: 200, body: SCHEMA_GOOD_HTML },
      }),
    );
    t.after(restore);
    const result = await runSeoCheck("competitor", { url: `${ORIGIN}/`, url2: "https://example.org/" });
    assert.deepEqual(result.compare?.rows.find((r) => r.label === "Schema types"), {
      label: "Schema types", a: "2", b: "2",
    });
    assert.equal(
      result.items?.find((i) => i.label === "Schema types")?.value,
      "You: LocalBusiness, Store · Competitor: Article, Person",
    );
  });
  it("scores 100 vs a thin competitor page (100 vs 37)", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({ "https://example.org/": { status: 200, body: COMPETITOR_HTML } }),
    );
    t.after(restore);
    const result = await runSeoCheck("competitor", { url: `${ORIGIN}/`, url2: "https://example.org/" });
    assert.equal(result.score, 100);
    assert.equal(result.compare?.scoreA, 100);
    assert.equal(result.compare?.scoreB, 37);
    assert.equal(result.compare?.rows.length, 9);
    assert.equal(checkStatus(result, "Overall score"), "pass");
    assert.equal(checkStatus(result, "Word count"), "pass");
  });

  it("flags trailing rows when your page loses to a stronger competitor (37 vs 100)", async (t) => {
    const restore = installFetchStub({
      "https://example.org/": { status: 200, body: GOOD_HTML },
    });
    t.after(restore);
    const result = await runAnalyzer("competitor", makeFetchResult(COMPETITOR_HTML), {
      url: `${ORIGIN}/`,
      url2: "https://example.org/",
    });
    assert.equal(result.score, 37);
    assert.equal(result.compare?.scoreA, 37);
    assert.equal(result.compare?.scoreB, 100);
    assert.equal(checkStatus(result, "Overall score"), "warn");
    assert.equal(checkStatus(result, "Word count"), "fail");
    assert.equal(checkStatus(result, "Meta description"), "fail");
    assert.match(result.summary, /The competitor leads 100 vs 37/);
  });
});

describe("brief analyzer", () => {
  it("builds a template brief with no URL (score 50)", async () => {
    const result = await runSeoCheck("brief", { keyword: "plumber seo" });
    assert.equal(result.score, 50);
    assert.equal(checkStatus(result, "Mode"), "warn");
    assert.equal(result.items?.find((i) => i.label === "Target keyword")?.value, "plumber seo");
    assert.equal(result.items?.filter((i) => i.label.startsWith("H2 #")).length, 8);
    assert.equal(result.items?.filter((i) => i.label.startsWith("Question to answer #")).length, 6);
  });

  it("scores 100 for a page that already targets the keyword", async (t) => {
    const restore = installFetchStub(goodPageRoutes());
    t.after(restore);
    const result = await runSeoCheck("brief", { keyword: "seo audit", url: `${ORIGIN}/` });
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Keyword in title"), "pass");
    assert.equal(checkStatus(result, "Keyword in H1"), "pass");
    assert.equal(checkStatus(result, "Keyword in H2s"), "pass");
    assert.equal(checkStatus(result, "Keyword density"), "pass");
    assert.equal(checkStatus(result, "Current word count"), "pass");
    assert.match(result.summary, /Target: [\d,]+\+ words/);
  });
});

describe("keyword matching on whole words (#248)", () => {
  const CATEGORY_HTML = `<!doctype html><html><head><title>Product categories</title>
<meta name="description" content="Browse every category in the shop."></head>
<body><h1>All categories</h1><h2>Top category picks</h2>
<p>Each category groups related products. Categories help you find things fast, and every category page lists its subcategories.</p>
</body></html>`;

  for (const tool of ["brief", "keyword-traffic"] as const) {
    it(`${tool}: "cat" does not match inside "category"`, async () => {
      const page = makeFetchResult(CATEGORY_HTML, { finalUrl: `${ORIGIN}/categories` });
      const result = await runAnalyzer(tool, page, { keyword: "cat", url: `${ORIGIN}/categories` });
      assert.equal(checkStatus(result, "Keyword in title"), "fail");
      assert.equal(checkStatus(result, "Keyword in H1"), "fail");
      assert.equal(checkStatus(result, "Keyword in H2s"), "warn");
      assert.equal(checkStatus(result, "Keyword density"), "fail");
      assert.match(result.checks.find((c) => c.label === "Keyword density")?.detail ?? "", /appears 0 time\(s\)/);
    });
  }

  it("keyword-traffic: the meta description and first 100 words need the whole word too", async () => {
    const page = makeFetchResult(CATEGORY_HTML, { finalUrl: `${ORIGIN}/categories` });
    const result = await runAnalyzer("keyword-traffic", page, { keyword: "cat", url: `${ORIGIN}/categories` });
    assert.equal(checkStatus(result, "Keyword in meta description"), "warn");
    assert.equal(checkStatus(result, "Keyword in first 100 words"), "warn");
    assert.match(result.items?.find((i) => i.label === "Occurrences on page")?.value ?? "", /^0 in /);
  });

  it("still counts the keyword next to punctuation, in any case, and a phrase across a line break", async () => {
    const html = `<html><head><title>Cat food: a guide</title></head><body><h1>Feeding your cat</h1>
<p>A cat, an adult Cat. Your cat's diet matters. SEO
audit tips and a seo audit checklist.</p></body></html>`;
    const page = makeFetchResult(html);
    const cat = await runAnalyzer("brief", page, { keyword: "cat" });
    assert.equal(checkStatus(cat, "Keyword in title"), "pass");
    assert.equal(checkStatus(cat, "Keyword in H1"), "pass");
    assert.match(cat.checks.find((c) => c.label === "Keyword density")?.detail ?? "", /appears 5 time\(s\)/);
    const phrase = await runAnalyzer("keyword-traffic", page, { keyword: "seo audit" });
    assert.match(phrase.items?.find((i) => i.label === "Occurrences on page")?.value ?? "", /^2 in /);
  });
});

describe("technical analyzer: non-rendered markup", () => {
  it("does not read the title, meta description or canonical from <template>, <svg> or comments", async (t) => {
    const page =
      `<!doctype html><html lang="en"><head>` +
      `<template><title>Template title</title><meta name="description" content="inert">` +
      `<link rel="canonical" href="https://example.com/"></template>` +
      `<!-- <meta name="description" content="old"> -->` +
      `</head><body><svg><title>Icon label</title></svg><h1>Real</h1></body></html>`;
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } })));
    const result = await runSeoCheck("technical", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Title tag"), "fail");
    assert.equal(checkStatus(result, "Meta description"), "fail");
    assert.equal(checkStatus(result, "Canonical URL"), "warn");
  });
});

describe("structured data: non-rendered markup", () => {
  const GHOST_PAGE =
    `<!doctype html><html><head><title>T</title>\n` +
    `<!-- <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Ghost"}</script> -->\n` +
    `<template><script type="application/ld+json">{"@type":"Product","name":"Ghost product"}</script></template>\n` +
    `</head><body><h1>Hi</h1></body></html>`;

  it("does not count JSON-LD inside a comment or a <template> (#202)", async (t) => {
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: GHOST_PAGE } })));
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "JSON-LD present"), "fail");
    assert.equal(checkStatus(result, "Schema types found"), "warn");
    assert.doesNotMatch(result.summary, /Article|Product/);
  });

  it("still reads real JSON-LD next to inert copies, including a `<!--` in its text", async (t) => {
    const body = GHOST_PAGE.replace(
      "</head>",
      `<script type="application/ld+json; charset=utf-8">{"@context":"https://schema.org","@type":"Person","name":"<!-- not a comment -->"}</script></head>`,
    );
    t.after(installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body } })));
    const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
    const present = result.checks.find((c) => c.label === "JSON-LD present");
    assert.equal(present?.status, "pass");
    assert.match(present?.detail ?? "", /^1 JSON-LD block found/);
    assert.equal(checkStatus(result, "JSON-LD is valid JSON"), "pass");
    assert.deepEqual(result.items, [{ label: "Person", value: "JSON-LD", status: "pass" }]);
  });

  it("does not count microdata inside a comment or a <template>", async () => {
    const body =
      `<!doctype html><html><head><title>T</title></head><body>` +
      `<!-- <div itemscope itemtype="https://schema.org/Product"></div> -->` +
      `<template><div itemscope itemtype="https://schema.org/Offer"></div></template>` +
      `<h1>Hi</h1></body></html>`;
    const live = body.replace("<!-- ", "").replace(" -->", "");
    for (const [page, detail] of [[body, /^No schema\.org microdata/], [live, /^1 element/]] as const) {
      const restore = installFetchStub(goodPageRoutes({ [`${ORIGIN}/`]: { status: 200, body: page } }));
      try {
        const result = await runSeoCheck("schema", { url: `${ORIGIN}/` });
        assert.match(result.checks.find((c) => c.label === "Microdata")?.detail ?? "", detail);
      } finally {
        restore();
      }
    }
  });

  it("does not count JSON-LD inside <noscript> or inline <svg> (#233)", async () => {
    const ld = (type: string) => `<script type="application/ld+json">{"@context":"https://schema.org","@type":"${type}","name":"x"}</script>`;
    const pages = [
      `<html><head><title>T</title><noscript>${ld("Organization")}</noscript></head><body><h1>Hi</h1></body></html>`,
      `<html><head><title>T</title></head><body><h1>Hi</h1><svg viewBox="0 0 1 1"><g>${ld("Organization")}</g></svg></body></html>`,
      `<html><head><title>T</title></head><body><h1>Hi</h1><NOSCRIPT data-x=">">${ld("Organization")}</NOSCRIPT ></body></html>`,
    ];
    for (const body of pages) {
      const result = await runAnalyzer("schema", makeFetchResult(body));
      assert.equal(checkStatus(result, "JSON-LD present"), "fail", body);
      assert.equal(checkStatus(result, "Schema types found"), "warn", body);
      const local = await runAnalyzer("local", makeFetchResult(body.replace("Organization", "LocalBusiness")));
      assert.equal(checkStatus(local, "LocalBusiness schema"), "fail", body);
    }
  });

  it("still reads JSON-LD next to a <noscript> or an <svg>, and a `</noscript>` in its text (#233)", async () => {
    const body =
      `<html><head><title>T</title><noscript><img src="/pixel.gif" alt=""></noscript>` +
      `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"<noscript></noscript>"}</script></head>` +
      `<body><svg><path d="M0 0"/></svg><h1>Hi</h1></body></html>`;
    const result = await runAnalyzer("schema", makeFetchResult(body));
    assert.match(result.checks.find((c) => c.label === "JSON-LD present")?.detail ?? "", /^1 JSON-LD block found/);
    assert.equal(checkStatus(result, "JSON-LD is valid JSON"), "pass");
    assert.equal(checkStatus(result, "Article required fields"), "pass");
  });

  it("gives the Local SEO and Competitor checks no types from inert JSON-LD", async (t) => {
    const body = GHOST_PAGE.replace('"Product"', '"LocalBusiness"');
    t.after(
      installFetchStub(
        goodPageRoutes({
          [`${ORIGIN}/`]: { status: 200, body },
          "https://example.org/": { status: 200, body: SCHEMA_GOOD_HTML },
        }),
      ),
    );
    const local = await runSeoCheck("local", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(local, "LocalBusiness schema"), "fail");
    const competitor = await runSeoCheck("competitor", { url: `${ORIGIN}/`, url2: "https://example.org/" });
    assert.equal(competitor.compare?.rows.find((r) => r.label === "Schema types")?.a, "0");
  });
});

describe("hreflang analyzer", () => {
  const hreflangPage = (codes: string[]) => `<!doctype html>
<html><head>
${codes.map((c) => `<link rel="alternate" hreflang="${c}" href="https://example.com/${c.toLowerCase()}/" />`).join("\n")}
<link rel="alternate" hreflang="x-default" href="https://example.com/" />
<link rel="alternate" hreflang="en" href="https://example.com/" />
</head><body><p>Page.</p></body></html>`;

  it("passes Language codes valid for BCP 47 script and numeric-region codes", async (t) => {
    const restore = installFetchStub({
      [`${ORIGIN}/`]: { status: 200, body: hreflangPage(["zh-Hans", "zh-Hant-TW", "es-419"]) },
    });
    t.after(restore);
    const result = await runSeoCheck("hreflang", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Language codes valid"), "pass");
  });

  it("still fails genuinely malformed codes", async (t) => {
    const restore = installFetchStub({
      [`${ORIGIN}/`]: { status: 200, body: hreflangPage(["english", "e"]) },
    });
    t.after(restore);
    const result = await runSeoCheck("hreflang", { url: `${ORIGIN}/` });
    assert.equal(checkStatus(result, "Language codes valid"), "fail");
  });
});

describe("metatags: favicon (#222)", () => {
  const favicon = async (head: string) => {
    const result = await runAnalyzer("metatags", makeFetchResult(`<html><head><title>T</title>${head}</head><body><h1>Hi</h1></body></html>`));
    return { status: checkStatus(result, "Favicon"), value: result.items?.find((i) => i.label === "Favicon")?.value };
  };

  it("does not count a commented-out or <template> icon link", async () => {
    assert.deepEqual(await favicon(`<!-- <link rel="icon" href="/old.ico"> -->`), { status: "warn", value: "— missing —" });
    assert.deepEqual(await favicon(`<template><link rel="icon" href="/t.ico"></template>`), { status: "warn", value: "— missing —" });
  });

  it("does not take mask-icon or apple-touch-icon alone for a favicon", async () => {
    assert.equal((await favicon(`<link rel="mask-icon" href="/mask.svg" color="#000">`)).status, "warn");
    assert.equal((await favicon(`<link rel="apple-touch-icon" href="/apple.png">`)).status, "warn");
  });

  it("finds icon and shortcut icon in any case, after the other icon links, and skips an empty href", async () => {
    assert.deepEqual(await favicon(`<link rel="apple-touch-icon" href="/apple.png"><link rel="Shortcut Icon" href="/favicon.ico">`), { status: "pass", value: "/favicon.ico" });
    assert.deepEqual(await favicon(`<link rel="icon" href=""><link rel="icon" type="image/svg+xml" href="/icon.svg">`), { status: "pass", value: "/icon.svg" });
  });
});

describe("headings analyzer", () => {
  it("scores 100 for a clean H1 -> H2 hierarchy with no skips or empty tags", async () => {
    const result = await runAnalyzer("headings", makeFetchResult(GOOD_HTML));
    assert.equal(result.tool, "headings");
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Exactly one H1"), "pass");
    assert.equal(checkStatus(result, "Hierarchy has no skipped levels"), "pass");
    assert.equal(checkStatus(result, "No empty headings"), "pass");
    assert.equal(checkStatus(result, "Heading length is scannable"), "pass");
    assert.equal(result.items?.length, 3);
    assert.equal(result.items?.[0].label, "H1");
    assert.equal(result.items?.[0].status, "pass");
  });

  it("flags multiple H1s, skipped levels, empty headings and overlong headings (score 43)", async () => {
    const result = await runAnalyzer("headings", makeFetchResult(HEADINGS_BROKEN_HTML));
    // H1 (w=3): warn (1.5), Hierarchy (w=2): warn (1.0), Empty (w=1): fail (0), Length (w=1): warn (0.5) => 3 / 7 = 43
    assert.equal(result.score, 43);
    assert.equal(checkStatus(result, "Exactly one H1"), "warn");
    assert.equal(checkStatus(result, "Hierarchy has no skipped levels"), "warn");
    assert.equal(checkStatus(result, "No empty headings"), "fail");
    assert.equal(checkStatus(result, "Heading length is scannable"), "warn");
    assert.equal(result.items?.length, 5);
    assert.equal(result.items?.[0].status, "warn");
    assert.equal(result.items?.[1].status, "warn");
    assert.equal(result.items?.find((i) => i.value === "(empty)")?.label, "    H3");
    assert.match(result.summary, /5 headings audited: 2 H1, 1 skipped level\(s\), 1 empty/);
  });

  it("scores 29 when the page has no headings at all", async () => {
    const result = await runAnalyzer("headings", makeFetchResult(BAD_HTML));
    assert.equal(result.score, 29);
    assert.equal(checkStatus(result, "Exactly one H1"), "fail");
    assert.equal(checkStatus(result, "Hierarchy has no skipped levels"), "fail");
    assert.equal(result.items?.length, 0);
  });
});

describe("readability analyzer", () => {
  it("scores 100 for 300+ words of plain, short-sentence prose", async () => {
    const result = await runAnalyzer("readability", makeFetchResult(READABILITY_EASY_HTML));
    assert.equal(result.tool, "readability");
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Enough content to judge"), "pass");
    assert.equal(checkStatus(result, "Flesch reading ease"), "pass");
    assert.equal(checkStatus(result, "Sentence length"), "pass");
    assert.equal(checkStatus(result, "Reading grade level"), "pass");
    assert.equal(result.items?.length, 5);
    assert.equal(result.items?.find((i) => i.label === "Flesch reading ease")?.status, "pass");
    assert.equal(result.items?.find((i) => i.label === "Grade level")?.status, "pass");
  });

  it("scores 0 for thin, academic-density prose with long sentences", async () => {
    const result = await runAnalyzer("readability", makeFetchResult(READABILITY_DENSE_HTML));
    assert.equal(result.score, 0);
    assert.equal(checkStatus(result, "Enough content to judge"), "fail");
    assert.equal(checkStatus(result, "Flesch reading ease"), "fail");
    assert.equal(checkStatus(result, "Sentence length"), "fail");
    assert.equal(checkStatus(result, "Reading grade level"), "fail");
    assert.equal(result.items?.find((i) => i.label === "Flesch reading ease")?.status, "fail");
    assert.equal(result.items?.find((i) => i.label === "Grade level")?.status, "fail");
  });
});

describe("serp-preview analyzer", () => {
  it("scores 100 when title, description and URL path all fit desktop SERP limits", async () => {
    const result = await runAnalyzer(
      "serp-preview",
      makeFetchResult(GOOD_HTML, { finalUrl: `${ORIGIN}/seo/guide` }),
    );
    assert.equal(result.tool, "serp-preview");
    assert.equal(result.score, 100);
    assert.equal(checkStatus(result, "Title fits the desktop snippet (~600px)"), "pass");
    assert.equal(checkStatus(result, "Description fits and sells the click"), "pass");
    assert.equal(checkStatus(result, "URL reads as a breadcrumb"), "pass");
    assert.equal(result.items?.length, 3);
    assert.equal(result.items?.[0].status, "pass");
    assert.equal(result.items?.[2].status, "pass");
  });

  it("scores 7 when title truncates, description is too short and URL path is deep", async () => {
    const result = await runAnalyzer(
      "serp-preview",
      makeFetchResult(SERP_TRUNCATED_HTML, { finalUrl: `${ORIGIN}/a/b/c/d/e` }),
    );
    // Title (w=3): fail (0), Description (w=3): fail (0), Breadcrumb (w=1): warn (0.5) => 0.5 / 7 = 7
    assert.equal(result.score, 7);
    assert.equal(checkStatus(result, "Title fits the desktop snippet (~600px)"), "fail");
    assert.equal(checkStatus(result, "Description fits and sells the click"), "fail");
    assert.equal(checkStatus(result, "URL reads as a breadcrumb"), "warn");
  });

  it("marks snippet items as fail when title and meta description are missing", async () => {
    const result = await runAnalyzer("serp-preview", makeFetchResult("<html><body><p>Empty</p></body></html>"));
    assert.equal(result.score, 14);
    assert.equal(checkStatus(result, "Title fits the desktop snippet (~600px)"), "fail");
    assert.equal(checkStatus(result, "Description fits and sells the click"), "fail");
    assert.equal(result.items?.[0].value, "(missing)");
    assert.equal(result.items?.[0].status, "fail");
    assert.equal(result.items?.[2].status, "fail");
  });
});

describe("security-headers analyzer", () => {
  it("scores 100 over HTTPS when all 6 security headers are present", async (t) => {
    const restore = installFetchStub({
      [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML, headers: STRICT_SECURITY_HEADERS },
    });
    t.after(restore);
    const result = await runSeoCheck("security-headers", { url: `${ORIGIN}/` });
    assert.equal(result.tool, "security-headers");
    assert.equal(result.score, 100);
    for (const check of result.checks) assert.equal(check.status, "pass");
    assert.equal(result.items?.length, 6);
    for (const item of result.items ?? []) assert.equal(item.status, "pass");
    assert.match(result.summary, /6 of 6 security headers present/);
  });

  it("scores 60 over HTTPS with no security headers (HTTPS passes, 6 headers warn)", async () => {
    const result = await runAnalyzer("security-headers", makeFetchResult(GOOD_HTML));
    assert.equal(result.score, 60);
    assert.equal(checkStatus(result, "Served over HTTPS"), "pass");
    assert.equal(checkStatus(result, "Strict-Transport-Security"), "warn");
    assert.equal(checkStatus(result, "Content-Security-Policy"), "warn");
    assert.equal(checkStatus(result, "X-Content-Type-Options: nosniff"), "warn");
    assert.equal(checkStatus(result, "Clickjacking protection"), "warn");
    assert.equal(checkStatus(result, "Referrer-Policy"), "warn");
    assert.equal(checkStatus(result, "Permissions-Policy"), "warn");
    assert.ok(result.items?.every((i) => i.value === "MISSING" && i.status === "warn"));
  });

  it("scores 30 over plain HTTP with no security headers (HTTPS and HSTS both fail)", async () => {
    const result = await runAnalyzer(
      "security-headers",
      makeFetchResult(GOOD_HTML, { finalUrl: "http://example.com/" }),
    );
    assert.equal(result.score, 30);
    assert.equal(checkStatus(result, "Served over HTTPS"), "fail");
    assert.equal(checkStatus(result, "Strict-Transport-Security"), "fail");
  });

  it("satisfies clickjacking protection via CSP frame-ancestors without X-Frame-Options", async () => {
    const result = await runAnalyzer(
      "security-headers",
      makeFetchResult(GOOD_HTML, {
        headers: { "content-security-policy": "default-src 'self'; frame-ancestors 'self'" },
      }),
    );
    assert.equal(checkStatus(result, "Content-Security-Policy"), "pass");
    assert.equal(checkStatus(result, "Clickjacking protection"), "pass");
  });

  it("fails value-blind headers: HSTS max-age=0, unsafe-url referrer, wildcard camera/mic (#253)", async () => {
    const result = await runAnalyzer(
      "security-headers",
      makeFetchResult(GOOD_HTML, {
        headers: {
          "strict-transport-security": "max-age=0",
          "referrer-policy": "unsafe-url",
          "permissions-policy": "camera=*, microphone=*",
        },
      }),
    );
    assert.equal(checkStatus(result, "Strict-Transport-Security"), "fail");
    assert.equal(checkStatus(result, "Referrer-Policy"), "fail");
    assert.equal(checkStatus(result, "Permissions-Policy"), "fail");
    const detail = (label: string) => result.checks.find((c) => c.label === label)?.detail ?? "";
    assert.match(detail("Strict-Transport-Security"), /max-age=0 disables/);
    assert.match(detail("Referrer-Policy"), /unsafe-url/);
    assert.match(detail("Permissions-Policy"), /camera, microphone/);
    for (const name of ["strict-transport-security", "referrer-policy", "permissions-policy"]) {
      assert.equal(result.items?.find((i) => i.label === name)?.status, "fail");
    }
  });

  it("warns on short HSTS, leaky referrer fallback and non-sensitive permission wildcards (#253)", async () => {
    const result = await runAnalyzer(
      "security-headers",
      makeFetchResult(GOOD_HTML, {
        headers: {
          "strict-transport-security": "max-age=86400; includeSubDomains",
          // Fallback chain: browsers apply the last recognised token.
          "referrer-policy": "strict-origin, no-referrer-when-downgrade",
          "permissions-policy": "camera=(), fullscreen=*",
        },
      }),
    );
    assert.equal(checkStatus(result, "Strict-Transport-Security"), "warn");
    assert.equal(checkStatus(result, "Referrer-Policy"), "warn");
    assert.equal(checkStatus(result, "Permissions-Policy"), "warn");
  });

  it("passes strong values, incl. a referrer fallback ending in a strict policy (#253)", async () => {
    const result = await runAnalyzer(
      "security-headers",
      makeFetchResult(GOOD_HTML, {
        headers: {
          "strict-transport-security": "max-age=31536000; includeSubDomains",
          "referrer-policy": "unsafe-url, strict-origin-when-cross-origin",
          "permissions-policy": 'camera=(self "https://example.com"), microphone=()',
        },
      }),
    );
    assert.equal(checkStatus(result, "Strict-Transport-Security"), "pass");
    assert.equal(checkStatus(result, "Referrer-Policy"), "pass");
    assert.equal(checkStatus(result, "Permissions-Policy"), "pass");
  });
});

describe("analyzer fixture harness completeness", () => {
  it("runs every registered SEO_TOOL_IDS analyzer end-to-end against canned fixtures", async (t) => {
    const restore = installFetchStub(
      goodPageRoutes({
        [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML, headers: STRICT_SECURITY_HEADERS },
        "https://example.org/": { status: 200, body: COMPETITOR_HTML },
      }),
    );
    t.after(restore);
    const page = makeFetchResult(GOOD_HTML, { headers: STRICT_SECURITY_HEADERS });
    const seen = new Set<SeoToolId>();
    for (const tool of SEO_TOOL_IDS) {
      const res = await runAnalyzer(tool, page, {
        url: `${ORIGIN}/`,
        url2: "https://example.org/",
        keyword: "seo audit",
      });
      assert.equal(res.tool, tool);
      assert.equal(res.error, undefined, `${tool} returned unexpected error: ${res.error}`);
      assert.ok(res.score >= 0 && res.score <= 100, `${tool} score out of range: ${res.score}`);
      assert.ok(res.checks.length > 0, `${tool} produced zero checks`);
      seen.add(res.tool);
    }
    assert.equal(seen.size, SEO_TOOL_IDS.length);
  });
});
