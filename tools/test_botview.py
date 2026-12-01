#!/usr/bin/env python3
"""Unit tests for the `audit` path in botview.py: page parsing,
robots.txt parsing, llms.txt detection, JSON-LD extraction and the
score computation for known inputs.

The network fetcher (botview.fetch) is stubbed — no real HTTP is made.
Run from the repo root:  python3 -m unittest discover -s tools -p "test_botview*.py" -v
"""

import unittest

import botview

PERFECT_PAGE = """<html><head><title>Perfect Page</title>
<meta name="description" content="A perfect page for AI crawlers.">
<link rel="canonical" href="https://example.com/">
<script type="application/ld+json">{"@context": "https://schema.org", "@type": "Article"}</script>
</head><body><h1>Perfect Heading</h1>
<p>Plenty of readable text here for any language model to learn from,
quote and cite. This paragraph exists so the text ratio stays well
above the threshold for readable content.</p></body></html>"""

LLMS_TXT = """# Example Site

> A perfect example site.

## Pages

- [Home](https://example.com/)
- [About](https://example.com/about)
- [Blog](https://example.com/blog)
"""

LLMS_TXT_FEW_LINKS = """# Example Site

- [Home](https://example.com/)
"""

ROBOTS_ALLOW_ALL = "User-agent: *\nAllow: /\n"

ROBOTS_BLOCK_ALL = "User-agent: *\nDisallow: /\n"

ROBOTS_BLOCK_GPTBOT = "User-agent: GPTBot\nDisallow: /\n"

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
</urlset>"""


def _audit_fixture(llms=(200, LLMS_TXT), llms_full=(200, ""),
                   robots=(200, ROBOTS_ALLOW_ALL),
                   sitemap=(200, SITEMAP), page=PERFECT_PAGE,
                   page_status=200):
    return {
        "https://example.com/": (page_status, page),
        "https://example.com/llms.txt": llms,
        "https://example.com/llms-full.txt": llms_full,
        "https://example.com/robots.txt": robots,
        "https://example.com/sitemap.xml": sitemap,
    }


class PageParserTest(unittest.TestCase):
    def parse(self, html):
        p = botview.PageParser()
        p.feed(html)
        p.close()
        return p

    def test_extracts_title_meta_canonical(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.title, "Perfect Page")
        self.assertEqual(p.meta_desc, "A perfect page for AI crawlers.")
        self.assertEqual(p.canonical, "https://example.com/")

    def test_single_h1(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.h1, ["Perfect Heading"])

    def test_multiple_h1_counted(self):
        p = self.parse("<html><body><h1>One</h1><h1>Two</h1></body></html>")
        self.assertEqual(p.h1, ["One", "Two"])

    def test_h1_with_nested_markup_counts_once(self):
        p = self.parse("<html><body><h1>Hello <span>World</span></h1></body></html>")
        self.assertEqual(p.h1, ["Hello World"])

    def test_json_ld_types_extracted(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.schema_types, ["Article"])

    def test_script_and_style_text_not_visible(self):
        p = self.parse("<html><head><style>.x { color: red; }</style>"
                       "<script>var x = 1;</script></head>"
                       "<body><p>Visible.</p></body></html>")
        self.assertEqual(p.text_parts, ["Visible."])
        self.assertEqual(p.schema_types, [])

    def test_no_title_or_meta(self):
        p = self.parse("<html><body><p>Text only.</p></body></html>")
        self.assertEqual(p.title, "")
        self.assertEqual(p.meta_desc, "")
        self.assertEqual(p.canonical, "")

    def test_meta_description_name_is_case_insensitive(self):
        p = self.parse('<html><head><meta NAME="Description" '
                       'content="Mixed case."></head><body></body></html>')
        self.assertEqual(p.meta_desc, "Mixed case.")

    def test_unclosed_h1_is_flushed_on_close(self):
        p = self.parse("<html><body><h1>Unclosed")
        self.assertEqual(p.h1, ["Unclosed"])

    def test_multiple_json_ld_types_extracted(self):
        p = self.parse("""<html><head>
<script type="application/ld+json">{"@type": "Article"}</script>
<script type="application/ld+json">{"@type": "FAQPage"}</script>
<script>var x = "not json-ld";</script>
<style>.hidden { display: none; }</style>
</head><body><p>Visible.</p></body></html>""")
        self.assertEqual(p.schema_types, ["Article", "FAQPage"])
        self.assertEqual(p.text_parts, ["Visible."])


class ParseRobotsTest(unittest.TestCase):
    def test_no_robots_txt_is_unknown(self):
        verdicts = botview.parse_robots("")
        self.assertEqual(set(verdicts), set(botview.AI_BOTS))
        self.assertTrue(all(v == "unknown (no robots.txt)"
                            for v in verdicts.values()))

    def test_allow_all(self):
        verdicts = botview.parse_robots(ROBOTS_ALLOW_ALL)
        self.assertTrue(all(v == "allowed (not blocked)"
                            for v in verdicts.values()))

    def test_block_all_bots(self):
        verdicts = botview.parse_robots(ROBOTS_BLOCK_ALL)
        self.assertTrue(all(v == "blocked" for v in verdicts.values()))

    def test_block_one_bot_only(self):
        verdicts = botview.parse_robots(ROBOTS_BLOCK_GPTBOT)
        self.assertEqual(verdicts["GPTBot"], "blocked")
        self.assertEqual(verdicts["ClaudeBot"], "allowed (not blocked)")

    def test_path_disallow_is_not_a_block(self):
        # Only "Disallow: /" counts as blocking an AI crawler.
        verdicts = botview.parse_robots("User-agent: *\nDisallow: /admin/\n")
        self.assertTrue(all(v == "allowed (not blocked)"
                            for v in verdicts.values()))

    def test_comments_and_case_insensitive_keys(self):
        robots = ("# comment\nUSER-AGENT: gptbot\nDISALLOW: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "blocked")

    def test_missing_robots_none_reports_unknown(self):
        # #66 only tests "" — None takes the same falsy-text path.
        verdicts = botview.parse_robots(None)
        self.assertEqual(set(verdicts), set(botview.AI_BOTS))
        self.assertTrue(all(v == "unknown (no robots.txt)"
                            for v in verdicts.values()))

    def test_one_group_can_block_several_bots(self):
        verdicts = botview.parse_robots(
            "User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")
        self.assertEqual(verdicts["CCBot"], "allowed (not blocked)")

    def test_disallow_before_any_user_agent_blocks_nobody(self):
        verdicts = botview.parse_robots(
            "Disallow: /\nUser-agent: GPTBot\n")
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")

    def test_inline_comments_are_stripped(self):
        # #66 tests a whole-line "# comment"; this tests trailing comments.
        verdicts = botview.parse_robots(
            "User-agent: GPTBot # the OpenAI crawler\n"
            "Disallow: / # everything\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")


class AuditTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def test_perfect_page_scores_100(self):
        self.stub(_audit_fixture())
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 100)
        self.assertEqual(r["max"], 100)
        self.assertTrue(all(c["ok"] for c in r["checks"]))
        self.assertEqual(r["schema"], ["Article"])

    def test_missing_llms_txt_loses_22_points(self):
        self.stub(_audit_fixture(llms=(404, ""), llms_full=(404, "")))
        r = botview.audit("https://example.com")
        # llms.txt present & valid (16) + links to key pages (6);
        # llms-full.txt bonus (4) is also absent here, so 100 - 26.
        self.assertEqual(r["score"], 74)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertFalse(by_name["llms.txt present & valid"]["ok"])
        self.assertFalse(by_name["llms.txt links to key pages"]["ok"])
        self.assertFalse(by_name["llms-full.txt (bonus)"]["ok"])

    def test_blocked_ai_crawlers_lose_12_points(self):
        self.stub(_audit_fixture(robots=(200, ROBOTS_BLOCK_ALL)))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 88)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertFalse(by_name["AI crawlers not blocked"]["ok"])
        self.assertIn("GPTBot", by_name["AI crawlers not blocked"]["detail"])
        self.assertEqual(set(r["ai_bots"].values()), {"blocked"})

    def test_unreachable_homepage_returns_error(self):
        self.stub(_audit_fixture(page_status=None, page="connection refused"))
        r = botview.audit("https://example.com")
        self.assertIn("error", r)
        self.assertEqual(r["site"], "https://example.com")

    def test_bare_page_scores_low(self):
        bare = "<html><head></head><body><p>Text only.</p></body></html>"
        self.stub(_audit_fixture(page=bare, llms=(404, ""),
                                 llms_full=(404, ""), sitemap=(404, "")))
        r = botview.audit("https://example.com")
        # Homepage reachable (8) + readable text (8) + AI crawlers not
        # blocked (12); everything else fails.
        self.assertEqual(r["score"], 28)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertFalse(by_name["Title tag"]["ok"])
        self.assertFalse(by_name["Exactly one H1"]["ok"])
        self.assertFalse(by_name["Structured data (JSON-LD)"]["ok"])

    def test_scheme_is_added_when_missing(self):
        self.stub(_audit_fixture())
        r = botview.audit("example.com")
        self.assertEqual(r["site"], "https://example.com")
        self.assertEqual(r["score"], 100)

    def test_llms_txt_must_start_with_a_heading(self):
        self.stub(_audit_fixture(
            llms=(200, "Example Site\n\nNo heading.\n")))
        r = botview.audit("https://example.com")
        # Present (200) but invalid: -16 -6, llms-full still counts.
        self.assertEqual(r["score"], 78)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertFalse(by_name["llms.txt present & valid"]["ok"])
        self.assertEqual(by_name["llms.txt present & valid"]["detail"],
                         "found")

    def test_llms_txt_needs_at_least_three_links(self):
        self.stub(_audit_fixture(llms=(200, LLMS_TXT_FEW_LINKS)))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 94)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["llms.txt present & valid"]["ok"])
        self.assertFalse(by_name["llms.txt links to key pages"]["ok"])
        self.assertEqual(by_name["llms.txt links to key pages"]["detail"],
                         "1 links listed")

    def test_blocking_one_crawler_still_fails_the_check(self):
        self.stub(_audit_fixture(robots=(200, ROBOTS_BLOCK_GPTBOT)))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 88)
        self.assertEqual(r["ai_bots"]["GPTBot"], "blocked")
        self.assertEqual(r["ai_bots"]["ClaudeBot"], "allowed (not blocked)")

    def test_bare_page_scores_20(self):
        # Distinct from #66's test_bare_page_scores_low (28): truly bare
        # page, no robots.txt (404), no sitemap — only reachable (8) +
        # crawlers-not-blocked (12).
        bare = "<html><head></head><body></body></html>"
        self.stub(_audit_fixture(page=bare, llms=(404, ""),
                                 llms_full=(404, ""), robots=(404, ""),
                                 sitemap=(404, "")))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 20)
        self.assertEqual(r["max"], 100)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertFalse(by_name["Title tag"]["ok"])
        self.assertFalse(by_name["Exactly one H1"]["ok"])
        self.assertFalse(by_name["Structured data (JSON-LD)"]["ok"])
        self.assertFalse(by_name["Readable text content"]["ok"])
        self.assertFalse(by_name["Sitemap present"]["ok"])
        self.assertEqual(r["ai_bots"]["GPTBot"], "unknown (no robots.txt)")

    def test_homepage_fetch_failure_includes_error_detail(self):
        # #66 only asserts "error" in r; this pins the detail string.
        self.stub(_audit_fixture(page_status=None,
                                 page="connection refused"))
        r = botview.audit("https://example.com")
        self.assertIn("error", r)
        self.assertIn("connection refused", r["error"])


if __name__ == "__main__":
    unittest.main()
