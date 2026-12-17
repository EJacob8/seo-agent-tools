/**
 * Tests for the pure helpers of the analyzers added in the 2026-11-30
 * expansion (headings, readability, serp-preview, security-headers) and
 * the keyword-traffic analyzer (fixes #6). Only the pure helpers are
 * exercised here — the analyzers themselves are thin wrappers over these
 * helpers plus the shared fetch layer.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyKeywordIntent,
  collectHeadings,
  collectSecurityHeaders,
  countSyllables,
  detectNonEnglishText,
  countSyllablesEs,
  detectTextLanguage,
  estimatePixelWidth,
  extractMetaDescription,
  extractPageLanguage,
  extractTitle,
  extractVisibleText,
  gradeContentSecurityPolicy,
  keywordIntentSignals,
  countKeyword,
  hasKeyword,
  readabilityStats,
  SECURITY_HEADER_NAMES,
} from "./seo-tools";

describe("collectHeadings", () => {
  it("returns headings in document order with levels and clean text", () => {
    const html = `<h1>Main <em>Topic</em></h1><p>x</p><h2>First part</h2><h3>Detail</h3><h2>Second part</h2>`;
    assert.deepEqual(collectHeadings(html), [
      { level: 1, text: "Main Topic" },
      { level: 2, text: "First part" },
      { level: 3, text: "Detail" },
      { level: 2, text: "Second part" },
    ]);
  });

  it("keeps empty headings visible so the analyzer can flag them", () => {
    assert.deepEqual(collectHeadings(`<h2></h2><h2>Text</h2>`), [
      { level: 2, text: "" },
      { level: 2, text: "Text" },
    ]);
  });

  it("ignores headings in comments and non-rendered blocks", () => {
    const html = `<script>var s = "<h1>fake</h1>";</script>
      <!-- <h1>commented out</h1> -->
      <template><h1>tpl</h1></template>
      <style>h1::before { content: "<h2>css</h2>"; }</style>
      <noscript><h3>fallback</h3></noscript>
      <svg><h4>graphic</h4></svg>
      <h1>Real</h1>`;
    assert.deepEqual(collectHeadings(html), [{ level: 1, text: "Real" }]);
  });
});

describe("extractVisibleText", () => {
  it("drops script/style bodies and collapses whitespace", () => {
    const html = `<style>.a{color:red}</style><script>track()</script><p>Hello   <b>wide</b> world</p>`;
    assert.equal(extractVisibleText(html), "Hello wide world");
  });

  it("decodes the common entities", () => {
    assert.equal(extractVisibleText(`<p>Fish &amp; Chips &lt;3</p>`), "Fish & Chips <3");
  });

  it("decodes entities once, in a single pass (#213)", () => {
    // "&amp;lt;" is the literal text "&lt;", not "<": decoding &amp;
    // first and then &lt; (the old chained replaces) double-decoded it.
    assert.equal(
      extractVisibleText(`<p>Fish &amp;lt; Chips &rsquo;n&#8217; more</p>`),
      "Fish &lt; Chips \u2019n\u2019 more",
    );
    assert.equal(extractVisibleText(`<p>&amp;amp; &amp;#8217;</p>`), "&amp; &#8217;");
    assert.equal(
      extractTitle(`<title>Fish &amp;lt; Chips &rsquo;n&#8217; more</title>`),
      "Fish &lt; Chips \u2019n\u2019 more",
    );
  });

  it("decodes named, decimal and hex entities, leaving unknown ones raw (#213)", () => {
    assert.equal(
      extractVisibleText(`<p>Wait&hellip; a&mdash;b &#x2019; &#39; &quot;q&quot; &copy; &frac12;</p>`),
      "Wait\u2026 a\u2014b \u2019 ' \"q\" \u00A9 \u00BD",
    );
    assert.equal(extractVisibleText(`<p>&nosuchentity; stays</p>`), "&nosuchentity; stays");
    assert.equal(extractVisibleText(`<p>a&nbsp;&nbsp;b</p>`), "a b");
  });

  it("drops HTML comments that hold markup, a > or an apostrophe (#212)", () => {
    assert.equal(extractVisibleText(`<!-- <p>Old intro paragraph. It was long.</p> --><p>Short text.</p>`), "Short text.");
    assert.equal(extractVisibleText(`<!-- if a > b, rewrite this. --><p>Short text.</p>`), "Short text.");
    assert.equal(extractVisibleText(`<!-- don't ship this draft. Really. --><p>Short text.</p>`), "Short text.");
    assert.equal(extractVisibleText(`<p>One</p><!--\n <h2>multi</h2>\n line --><script>var s = "<!--";</script><p>two</p>`), "One two");
  });

  it("gives readabilityStats only the rendered text (#212)", () => {
    const stats = readabilityStats(extractVisibleText(`<!-- <p>TODO: rewrite this whole section soon. More draft notes here.</p> --><p>Short text.</p>`));
    assert.equal(stats.words, 2);
    assert.equal(stats.sentences, 1);
  });
});

describe("detectNonEnglishText", () => {
  it("does not flag plain English prose or one accented loanword", () => {
    assert.equal(detectNonEnglishText("The quick brown fox jumps over the lazy dog."), false);
    assert.equal(detectNonEnglishText("We met at the café to discuss the clear public report."), false);
    assert.equal(detectNonEnglishText("We met at the café to discuss my résumé."), false);
    assert.equal(detectNonEnglishText("I write clear guides. I share useful tips. I help readers."), false);
    assert.equal(detectNonEnglishText("I write clear guides. I share useful tips. I help readers.", "en"), false);
    // Stopword hits and distinct words must come from one language: Italian
    // supplies "per" x3 and Dutch supplies "die"/"is", but neither passes alone.
    assert.equal(detectNonEnglishText("Prices per die, per mold, per tool: each item is listed."), false);
  });

  it("does not throw on unknown or inherited entity names", () => {
    assert.equal(detectNonEnglishText("The clear public report &Constructor; helps readers."), false);
  });

  it("flags accented, decomposed and entity-encoded Spanish prose", () => {
    assert.equal(detectNonEnglishText("La información útil ayuda a los lectores."), true);
    assert.equal(detectNonEnglishText("La informacio\u0301n u\u0301til ayuda a los lectores."), true);
    assert.equal(detectNonEnglishText("La informaci&oacute;n &uacute;til ayuda a los lectores."), true);
  });

  it("flags meaningful non-Latin script text but not one foreign name", () => {
    assert.equal(detectNonEnglishText("นี่คือประโยคภาษาไทยที่ชัดเจนและอ่านง่าย"), true);
    assert.equal(
      detectNonEnglishText("The report cites 李雷 in one paragraph about clear writing and simple public guidance."),
      false,
    );
  });

  it("recognizes unaccented Latin-script languages by stopwords or lang metadata", () => {
    assert.equal(
      detectNonEnglishText("Halaman ini membantu pembaca memahami informasi dengan jelas dan cepat."),
      true,
    );
    assert.equal(detectNonEnglishText("Halaman ini jelas.", "id"), true);
    assert.equal(extractPageLanguage('<html data-lang="en" lang="id">'), "id");
    assert.equal(readabilityStats("Halaman ini jelas.", "id").nonEnglish, true);
  });

  it("reads the exact meta content attribute, not data-content", () => {
    assert.equal(
      extractPageLanguage('<meta http-equiv="content-language" data-content="en" content="id">'),
      "id",
    );
    assert.equal(extractPageLanguage('<meta name="language" data-content="id" content="en">'), "en");
  });
});

describe("countSyllables", () => {
  it("handles short and silent-e words", () => {
    assert.equal(countSyllables("cat"), 1);
    assert.equal(countSyllables("make"), 1);
    assert.equal(countSyllables("hello"), 2);
    assert.equal(countSyllables("beautiful"), 3);
  });

  it("returns 0 for non-words", () => {
    assert.equal(countSyllables("123"), 0);
    assert.equal(countSyllables(""), 0);
  });
});

describe("countSyllablesEs", () => {
  it("counts Spanish vowel groups, including diphthongs", () => {
    assert.equal(countSyllablesEs("hola"), 2);
    assert.equal(countSyllablesEs("casa"), 2);
    assert.equal(countSyllablesEs("español"), 3);
    assert.equal(countSyllablesEs("bueno"), 2);
    assert.equal(countSyllablesEs("gracias"), 2);
    assert.equal(countSyllablesEs("murciélago"), 4);
  });

  it("splits strong-vowel hiatus and accent-broken diphthongs", () => {
    assert.equal(countSyllablesEs("teatro"), 3);
    assert.equal(countSyllablesEs("poeta"), 3);
    assert.equal(countSyllablesEs("día"), 2);
    assert.equal(countSyllablesEs("país"), 2);
    assert.equal(countSyllablesEs("aéreo"), 4);
  });

  it("treats a trailing y and an intervocalic h as syllable boundaries", () => {
    assert.equal(countSyllablesEs("rey"), 1);
    assert.equal(countSyllablesEs("hoy"), 1);
    assert.equal(countSyllablesEs("prohibir"), 3);
    assert.equal(countSyllablesEs("ahora"), 3);
  });

  it("returns 0 for non-words", () => {
    assert.equal(countSyllablesEs("123"), 0);
    assert.equal(countSyllablesEs(""), 0);
  });
});

describe("detectTextLanguage", () => {
  it("reports plain prose as English", () => {
    assert.equal(detectTextLanguage("The cat sat on the mat. The dog ran to the park."), "en");
    assert.equal(detectTextLanguage(""), "en");
  });

  it("detects Spanish from ñ, inverted punctuation or accented words", () => {
    assert.equal(detectTextLanguage("Este niño come pan."), "es");
    assert.equal(detectTextLanguage("¿Cómo estás?"), "es");
    assert.equal(detectTextLanguage("El rápido zorro marrón salta sobre el perro perezoso."), "es");
  });

  it("detects non-Latin scripts as other", () => {
    assert.equal(detectTextLanguage("这是一个测试。这是另一个测试。"), "other");
    assert.equal(detectTextLanguage("هذا نص عربي للاختبار."), "other");
  });
});

describe("readabilityStats", () => {
  it("scores simple prose as easy to read", () => {
    const text =
      "The cat sat on the mat. The dog ran to the park. We all had fun in the sun. It was a good day for a walk.";
    const s = readabilityStats(text);
    assert.equal(s.words, 27);
    assert.equal(s.sentences, 4);
    assert.ok(s.flesch >= 90, `expected easy prose, got Flesch ${s.flesch}`);
    assert.ok(s.grade <= 4, `expected low grade, got ${s.grade}`);
  });

  it("scores dense prose lower than simple prose", () => {
    const dense =
      "The conceptualization of interdisciplinary methodological frameworks necessitates a comprehensive re-evaluation of pre-existing paradigmatic assumptions.";
    const s = readabilityStats(dense);
    assert.ok(s.flesch < 40, `expected dense prose under 40, got ${s.flesch}`);
  });

  it("marks non-English prose as English-calibrated", () => {
    const s = readabilityStats("La información útil ayuda a los lectores. El texto es claro y directo.");
    assert.equal(s.nonEnglish, true);
  });

  it("handles empty text without dividing by zero", () => {
    const s = readabilityStats("");
    assert.equal(s.words, 0);
    assert.equal(s.avgSentenceWords, 0);
  });

  it("uses the Spanish syllable counter for Spanish text", () => {
    const text = "El gato se sentó en la alfombra. La casa es grande y bonita.";
    const s = readabilityStats(text);
    assert.equal(s.language, "es");
    assert.equal(s.words, 13);
    assert.equal(s.sentences, 2);
    // The English counter undercounts this to 19 (sentó and grande lose a
    // syllable each to the silent-e rule and accent stripping).
    assert.equal(s.syllables, 21);
    assert.equal(s.flesch, 64);
  });

  it("flags non-Latin text instead of scoring it as English", () => {
    const s = readabilityStats("这是一个测试。这是另一个测试。");
    assert.equal(s.language, "other");
  });

  it("reports English for plain prose", () => {
    const s = readabilityStats("The cat sat on the mat. The dog ran to the park.");
    assert.equal(s.language, "en");
  });
});

describe("extractTitle / extractMetaDescription", () => {
  const html = `<html><head><title>  My Page — Example  </title>
<meta name="viewport" content="width=device-width">
<meta content="A short summary of the page." name="description"></head></html>`;

  it("extracts and trims the title", () => {
    assert.equal(extractTitle(html), "My Page — Example");
  });

  it("extracts the description regardless of attribute order", () => {
    assert.equal(extractMetaDescription(html), "A short summary of the page.");
  });

  it("returns null when absent", () => {
    assert.equal(extractTitle("<p>no head</p>"), null);
    assert.equal(extractMetaDescription("<p>no head</p>"), null);
  });

  it("ignores a <title> inside an inline SVG, a <template> or a comment", () => {
    assert.equal(extractTitle(`<svg><title>Icon label</title></svg><h1>Real</h1>`), null);
    assert.equal(extractTitle(`<template><title>Template title</title></template>`), null);
    assert.equal(extractTitle(`<!-- <title>Commented</title> --><p>x</p>`), null);
  });

  it("still finds the document title when an SVG title comes first in the body", () => {
    assert.equal(extractTitle(`<body><svg><title>Menu</title></svg></body>`), null);
    assert.equal(
      extractTitle(`<head><title>Real Page</title></head><body><svg><title>Menu</title></svg></body>`),
      "Real Page",
    );
    // Real <title> after an earlier inert one.
    assert.equal(extractTitle(`<!-- <title>Old</title> --><title>Real Page</title>`), "Real Page");
  });

  it("ignores a meta description inside a <template> or a comment", () => {
    assert.equal(extractMetaDescription(`<template><meta name="description" content="inert"></template>`), null);
    assert.equal(extractMetaDescription(`<!-- <meta name="description" content="old"> -->`), null);
    assert.equal(
      extractMetaDescription(
        `<template><meta name="description" content="inert"></template><meta name="description" content="real">`,
      ),
      "real",
    );
  });
});

describe("estimatePixelWidth", () => {
  it("counts narrow characters cheaper than wide ones", () => {
    assert.ok(estimatePixelWidth("iiii") < estimatePixelWidth("WWWW"));
    assert.ok(estimatePixelWidth("short") < estimatePixelWidth("a much longer title that will be truncated"));
  });

  it("is monotonic in length for uniform text", () => {
    assert.ok(estimatePixelWidth("aaaaaaaaaa") > estimatePixelWidth("aaaaa"));
  });

  // Measured 2026-12-01 in headless Chrome (20px Arial, sans-serif, layout
  // widths) for the #74 calibration — these are real values, not guesses.
  // The refit table must stay within 5% of Chrome on every title here.
  it("matches headless-Chrome 20px Arial widths within 5%", () => {
    const cases: Array<[string, number]> = [
      ["How to Start a Vegetable Garden for Beginners", 418],
      ["Best Wireless Headphones 2026 - Top 10 Picks & Reviews", 522],
      ["Cheap Flights from New York to London - Compare & Save 40%", 569],
      ["COVID-19: Symptoms, Treatment & Prevention | CDC Guidelines", 579],
      ["The 100 Best Movies of All Time, Ranked by Critics (2026)", 517],
      ["Buy Nike Air Max 270 Men's Running Shoes - Black/White, Size 10", 593],
      ["WWWWWWWWWW", 189],
      ["IIIIIIIIII", 56],
      ["mmmmmmmmmm", 167],
    ];
    for (const [title, measured] of cases) {
      const est = estimatePixelWidth(title);
      assert.ok(
        Math.abs(est - measured) <= Math.max(3, measured * 0.05),
        `${title}: estimated ${est}px, Chrome measured ${measured}px`,
      );
    }
  });

  it("matches Chrome on non-Latin titles within 5%", () => {
    const cases: Array<[string, number]> = [
      ["日本語のタイトル：初心者向けガイドとヒント", 420],
      ["Как приготовить борщ: классический рецепт с фото", 480],
      ["مراجعة أفضل الهواتف الذكية لعام 2026", 326],
    ];
    for (const [title, measured] of cases) {
      const est = estimatePixelWidth(title);
      assert.ok(
        Math.abs(est - measured) <= Math.max(3, measured * 0.05),
        `${title}: estimated ${est}px, Chrome measured ${measured}px`,
      );
    }
  });

  it("gives CJK characters the full em width", () => {
    assert.equal(estimatePixelWidth("日本語"), 60);
  });

  it("counts digits at the tabular 11.1px", () => {
    assert.equal(estimatePixelWidth("0123456789"), 111);
  });

  it("scales linearly with font size (descriptions render at 14px)", () => {
    const title = "How to Start a Vegetable Garden for Beginners";
    assert.equal(estimatePixelWidth(title, 14), Math.round(estimatePixelWidth(title) * 0.7));
    // A 120-char description measured 746px at 14px in Chrome.
    const desc =
      "Learn how to grow fresh vegetables at home with our beginner-friendly guide, tips, and step-by-step plans for any space.";
    const est14 = estimatePixelWidth(desc, 14);
    assert.ok(Math.abs(est14 - 746) <= 746 * 0.05, `description: estimated ${est14}px, Chrome measured 746px`);
  });
});

describe("gradeContentSecurityPolicy", () => {
  it("passes a strict policy on every graded check", () => {
    const grades = gradeContentSecurityPolicy(
      "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(grades.length, 5);
    for (const g of grades) assert.equal(g.status, "pass");
  });

  it("fails unsafe-inline / unsafe-eval and warns on wildcard and missing directives", () => {
    const grades = gradeContentSecurityPolicy("default-src * 'unsafe-inline' 'unsafe-eval'", true);
    const byLabel = new Map(grades.map((g) => [g.label, g.status]));
    assert.equal(byLabel.get("CSP: no unsafe-inline / unsafe-eval"), "fail");
    assert.equal(byLabel.get("CSP: no wildcard sources"), "warn");
    assert.equal(byLabel.get("CSP: object-src and base-uri set"), "warn");
    assert.equal(byLabel.get("CSP: no insecure http: sources"), "pass");
    assert.equal(byLabel.get("CSP: no data: script sources"), "pass");
  });

  it("falls back to default-src when script-src is absent", () => {
    const grades = gradeContentSecurityPolicy(
      "default-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(grades[0].status, "fail");
  });

  it("fails http: sources on an HTTPS page but not on plain HTTP", () => {
    const policy =
      "default-src 'self' http:; script-src 'self' http://cdn.example.com; object-src 'none'; base-uri 'self'";
    assert.equal(gradeContentSecurityPolicy(policy, true)[3].status, "fail");
    assert.equal(gradeContentSecurityPolicy(policy, false)[3].status, "pass");
  });

  it("returns no checks without a policy and matches directive names case-insensitively", () => {
    assert.deepEqual(gradeContentSecurityPolicy(null, true), []);
    const grades = gradeContentSecurityPolicy(
      "SCRIPT-SRC 'UNSAFE-INLINE'; OBJECT-SRC 'none'; BASE-URI 'self'",
      true,
    );
    assert.equal(grades[0].status, "fail");
  });

  it("fails when scripts are unrestricted and passes an explicitly empty script-src", () => {
    const unrestricted = gradeContentSecurityPolicy("object-src 'none'; base-uri 'self'", true);
    assert.equal(unrestricted[0].status, "fail");
    assert.equal(unrestricted[1].status, "warn");
    const blocked = gradeContentSecurityPolicy("script-src; object-src 'none'; base-uri 'self'", true);
    for (const g of blocked) assert.equal(g.status, "pass");
  });

  it("catches permissive script-src-elem / script-src-attr overrides", () => {
    const grades = gradeContentSecurityPolicy(
      "script-src 'self'; script-src-elem * 'unsafe-inline'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(grades[0].status, "fail");
    assert.equal(grades[1].status, "warn");
  });

  it("warns on broad scheme and wildcard-host script sources", () => {
    for (const src of ["https:", "https://*", "https://*.example.com", "*.example.com"]) {
      const grades = gradeContentSecurityPolicy(
        `script-src 'self' ${src}; object-src 'none'; base-uri 'self'`,
        true,
      );
      assert.equal(grades[1].status, "warn", src);
    }
  });

  it("fails data: script sources", () => {
    const grades = gradeContentSecurityPolicy(
      "script-src 'self' data:; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(grades[4].label, "CSP: no data: script sources");
    assert.equal(grades[4].status, "fail");
  });

  it("warns on permissive object-src / base-uri values", () => {
    const statusOf = (policy: string) => {
      const grades = gradeContentSecurityPolicy(policy, true);
      return new Map(grades.map((g) => [g.label, g.status])).get("CSP: object-src and base-uri set");
    };
    assert.equal(
      statusOf("default-src 'self'; script-src 'self'; object-src *; base-uri 'self'"),
      "warn",
    );
    assert.equal(
      statusOf("default-src 'self'; script-src 'self'; object-src 'none'; base-uri *"),
      "warn",
    );
  });

  it("keeps only the first occurrence of a repeated directive", () => {
    const grades = gradeContentSecurityPolicy(
      "script-src 'self'; script-src * 'unsafe-inline'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(grades[0].status, "pass");
    assert.equal(grades[1].status, "pass");
  });

  it("ignores 'unsafe-inline' alongside a nonce or hash but not 'unsafe-eval'", () => {
    const nonce = gradeContentSecurityPolicy(
      "script-src 'nonce-r4nd0m' 'unsafe-inline'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(nonce[0].status, "pass");
    const hash = gradeContentSecurityPolicy(
      "script-src 'sha256-abc' 'unsafe-inline'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(hash[0].status, "pass");
    const evalStillFails = gradeContentSecurityPolicy(
      "script-src 'nonce-r4nd0m' 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(evalStillFails[0].status, "fail");
  });

  it("ignores http: in report-uri but warns on wildcards in non-script directives", () => {
    const report = gradeContentSecurityPolicy(
      "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; report-uri http://reports.example/csp",
      true,
    );
    assert.equal(report[3].status, "pass");
    const imgWildcard = gradeContentSecurityPolicy(
      "default-src 'self'; script-src 'self'; img-src *; object-src 'none'; base-uri 'self'",
      true,
    );
    assert.equal(imgWildcard[1].status, "warn");
  });
});

describe("collectSecurityHeaders", () => {
  it("reports every tracked header with its value or null", () => {
    const headers = new Headers({
      "strict-transport-security": "max-age=63072000",
      "x-content-type-options": "nosniff",
    });
    const found = collectSecurityHeaders(headers);
    assert.equal(found.length, SECURITY_HEADER_NAMES.length);
    const byName = new Map(found.map((h) => [h.name, h.value]));
    assert.equal(byName.get("strict-transport-security"), "max-age=63072000");
    assert.equal(byName.get("x-content-type-options"), "nosniff");
    assert.equal(byName.get("content-security-policy"), null);
  });
});

describe("classifyKeywordIntent", () => {
  it("reads buying words as commercial intent", () => {
    assert.equal(classifyKeywordIntent("best plumber austin"), "commercial");
    assert.equal(classifyKeywordIntent("plumber vs electrician"), "commercial");
  });

  it("reads question words as informational intent", () => {
    assert.equal(classifyKeywordIntent("how to fix a leaky tap"), "informational");
    assert.equal(classifyKeywordIntent("what is technical seo"), "informational");
  });

  it("reads price and near-me words as transactional intent", () => {
    assert.equal(classifyKeywordIntent("emergency plumber near me"), "transactional");
    assert.equal(classifyKeywordIntent("plumber cost per hour"), "transactional");
  });

  it("reads two categories as mixed intent", () => {
    assert.equal(classifyKeywordIntent("best plumber price"), "mixed");
  });

  it("defaults a bare topic keyword to informational", () => {
    assert.equal(classifyKeywordIntent("seo audit"), "informational");
  });
});

describe("keywordIntentSignals", () => {
  it("groups the matched signal words by category", () => {
    assert.deepEqual(keywordIntentSignals("best cheap plumber"), [
      { intent: "commercial", words: ["best"] },
      { intent: "transactional", words: ["cheap"] },
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    assert.deepEqual(keywordIntentSignals("plumber"), []);
  });

  it("finds signal words next to punctuation and hyphens (#249)", () => {
    assert.deepEqual(keywordIntentSignals("best seo tools,"), [{ intent: "commercial", words: ["best"] }]);
    assert.deepEqual(keywordIntentSignals("(best) seo tools"), [{ intent: "commercial", words: ["best"] }]);
    assert.deepEqual(keywordIntentSignals("buy shoes?"), [{ intent: "transactional", words: ["buy"] }]);
    assert.deepEqual(keywordIntentSignals("plumber near-me"), [{ intent: "transactional", words: ["near me"] }]);
    assert.deepEqual(keywordIntentSignals("gmail sign-in"), [{ intent: "navigational", words: ["sign in"] }]);
    assert.equal(classifyKeywordIntent("buy shoes?"), "transactional");
  });

  it("still matches whole words only", () => {
    assert.deepEqual(keywordIntentSignals("bestseller list"), []);
    assert.deepEqual(keywordIntentSignals("apple"), []);
  });
});

describe("countKeyword / hasKeyword (#248)", () => {
  it("matches the keyword as a whole word, not inside a longer one", () => {
    assert.equal(countKeyword("category, categories and subcategory", "cat"), 0);
    assert.equal(hasKeyword("concatenate", "cat"), false);
    assert.equal(countKeyword("A cat. Two cats? The cat-flap", "cat"), 2);
  });

  it("matches a phrase across any whitespace and ignores case", () => {
    assert.equal(countKeyword("SEO  Audit and seo\naudit", "seo audit"), 2);
    assert.equal(hasKeyword("seo auditing", "seo audit"), false);
  });

  it("treats regex characters in the keyword literally and works outside ASCII", () => {
    assert.equal(countKeyword("Learn c++ and C++20, not c", "c++"), 1);
    assert.equal(countKeyword("node.js or nodexjs", "node.js"), 1);
    assert.equal(countKeyword("Café menu; cafés", "café"), 1);
    assert.equal(countKeyword("anything", "   "), 0);
  });
});
