/**
 * Fixture-based tests for the original 13 analyzers (of the 18 now in
 * ./seo-tools.ts), driven
 * through the public `runSeoCheck` dispatcher with a stubbed `fetch`
 * (see ./fixtures.ts). Canned HTML / headers / robots.txt / sitemap inputs
 * with expected findings and scores per analyzer.
 *
 * Scores below are hand-computed from the analyzer weights in
 * seo-tools.ts (pass = 1, warn = 0.5, fail = 0 of the check weight):
 * e.g. the good technical page passes all 14 checks (weight 19) -> 100,
 * the good schema page earns 9.5 of 10 -> 95.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { runSeoCheck } from "./seo-tools";
import {
  BAD_HTML,
  checkStatus,
  COMPETITOR_HTML,
  goodPageRoutes,
  GOOD_HTML,
  IMAGES_HTML,
  installFetchStub,
  LLMS_TXT,
  LINKS_HTML,
  LOCAL_HTML,
  ORIGIN,
  ROBOTS_BLOCK_ALL,
  ROBOTS_OPEN_TXT,
  ROBOTS_TXT,
  SCHEMA_GOOD_HTML,
  SCHEMA_INVALID_HTML,
  SCHEMA_NONE_HTML,
  SITEMAP_CDATA_XML,
  SITEMAP_ESCAPED_XML,
  SITEMAP_NS_XML,
  SITEMAP_XML,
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
    assert.equal(result.score, 61);
    assert.equal(checkStatus(result, "HTTP status"), "fail");
    assert.equal(checkStatus(result, "HTTPS"), "pass");
    assert.equal(checkStatus(result, "Title tag"), "pass");
    assert.equal(checkStatus(result, "Meta description"), "fail");
    assert.equal(checkStatus(result, "Canonical URL"), "warn");
    assert.equal(checkStatus(result, "H1 heading"), "fail");
    assert.equal(checkStatus(result, "Mobile viewport"), "fail");
    assert.equal(checkStatus(result, "Character encoding"), "warn");
    assert.equal(checkStatus(result, "robots.txt reachable"), "fail");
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

  it("scores 0 with no robots.txt at all", async (t) => {
    const restore = installFetchStub({ [`${ORIGIN}/`]: { status: 200, body: GOOD_HTML } });
    t.after(restore);
    const result = await runSeoCheck("robots", { url: `${ORIGIN}/` });
    assert.equal(result.score, 0);
    assert.equal(checkStatus(result, "robots.txt exists"), "fail");
    assert.equal(result.checks.length, 1);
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
});

describe("images analyzer", () => {
  it("scores 79: one missing alt, one without dimensions, half modern, files healthy", async (t) => {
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
    assert.equal(result.score, 79);
    assert.equal(checkStatus(result, "Images found"), "pass");
    assert.equal(checkStatus(result, "Alt text coverage"), "warn");
    assert.equal(checkStatus(result, "Width & height attributes"), "warn");
    assert.equal(checkStatus(result, "Lazy loading"), "pass");
    assert.equal(checkStatus(result, "Modern formats (WebP/AVIF)"), "warn");
    assert.equal(checkStatus(result, "Image files reachable"), "pass");
    assert.equal(checkStatus(result, "Image file weight"), "pass");
    assert.equal(result.items?.length, 4);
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

describe("competitor analyzer", () => {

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
