#!/usr/bin/env python3
"""Tests for the `audit` path in botview.py: robots.txt parsing,
llms.txt detection, JSON-LD extraction and the score computation.

The network fetcher (botview.fetch) is stubbed — no real HTTP is made.
Run:  python3 -m unittest test_botview -v
"""

import unittest

import botview

# A page that passes every audit check: title, meta description,
# canonical, exactly one H1, JSON-LD, plenty of readable text.
PERFECT_PAGE = """<html><head><title>Example Site</title>
<meta name="description" content="An example site for testing.">
<link rel="canonical" href="https://example.com/">
<script type="application/ld+json">{"@context": "https://schema.org", "@type": "Article", "headline": "Hello"}</script>
</head><body><h1>Welcome</h1><p>""" + ("Readable text an LLM can use. " * 20) + """</p></body></html>"""

BARE_PAGE = "<html><head></head><body></body></html>"

LLMS_TXT = """# Example Site

> An example site for testing.

## Pages

- [Home](https://example.com/)
- [About](https://example.com/about)
- [Blog](https://example.com/blog)
"""

LLMS_TXT_FEW_LINKS = """# Example Site

- [Home](https://example.com/)
"""

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
</urlset>"""

ROBOTS_ALLOW = "User-agent: *\nAllow: /\n"

ROBOTS_BLOCK_ALL = "".join(
    f"User-agent: {bot}\nDisallow: /\n" for bot in botview.AI_BOTS)


def perfect_site(**overrides):
    """fetch() mapping for a site that passes every audit check."""
    mapping = {
        "https://example.com/": (200, PERFECT_PAGE),
        "https://example.com/llms.txt": (200, LLMS_TXT),
        "https://example.com/llms-full.txt": (200, "# Full content\n"),
        "https://example.com/robots.txt": (200, ROBOTS_ALLOW),
        "https://example.com/sitemap.xml": (200, SITEMAP),
    }
    mapping.update(overrides)
    return mapping


class ParseRobotsTest(unittest.TestCase):
    def test_missing_robots_reports_unknown_for_every_bot(self):
        for text in ("", None):
            verdicts = botview.parse_robots(text)
            self.assertEqual(set(verdicts), set(botview.AI_BOTS))
            for bot in botview.AI_BOTS:
                self.assertEqual(verdicts[bot], "unknown (no robots.txt)")

    def test_named_bot_blocked_others_allowed(self):
        verdicts = botview.parse_robots(
            "User-agent: GPTBot\nDisallow: /\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")
        self.assertEqual(verdicts["ClaudeBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["PerplexityBot"], "allowed (not blocked)")

    def test_keys_and_agent_names_are_case_insensitive(self):
        verdicts = botview.parse_robots(
            "USER-AGENT: gptbot\nDISALLOW: /\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")

    def test_comments_are_stripped(self):
        verdicts = botview.parse_robots(
            "User-agent: GPTBot # the OpenAI crawler\n"
            "Disallow: / # everything\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")

    def test_non_root_disallow_does_not_block(self):
        verdicts = botview.parse_robots(
            "User-agent: GPTBot\nDisallow: /admin/\n")
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")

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

    def test_wildcard_group_does_not_block_named_bots(self):
        # parse_robots only matches explicitly named agents; a bare
        # "User-agent: *" group leaves every AI bot allowed.
        verdicts = botview.parse_robots("User-agent: *\nDisallow: /\n")
        for bot in botview.AI_BOTS:
            self.assertEqual(verdicts[bot], "allowed (not blocked)")


class PageParserTest(unittest.TestCase):
    def parse(self, html):
        p = botview.PageParser()
        p.feed(html)
        p.close()
        return p

    def test_extracts_title_meta_canonical_and_h1(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.title, "Example Site")
        self.assertEqual(p.meta_desc, "An example site for testing.")
        self.assertEqual(p.canonical, "https://example.com/")
        self.assertEqual(p.h1, ["Welcome"])

    def test_meta_description_name_is_case_insensitive(self):
        p = self.parse('<html><head><meta NAME="Description" '
                       'content="Mixed case."></head><body></body></html>')
        self.assertEqual(p.meta_desc, "Mixed case.")

    def test_h1_text_split_by_nested_markup_joins_into_one(self):
        p = self.parse("<html><body><h1>Hello <span>World</span></h1>"
                       "<h1>Second</h1></body></html>")
        self.assertEqual(p.h1, ["Hello World", "Second"])

    def test_unclosed_h1_is_flushed_on_close(self):
        p = self.parse("<html><body><h1>Unclosed")
        self.assertEqual(p.h1, ["Unclosed"])

    def test_json_ld_types_extracted_script_text_not_readable(self):
        p = self.parse("""<html><head>
<script type="application/ld+json">{"@type": "Article"}</script>
<script type="application/ld+json">{"@type": "FAQPage"}</script>
<script>var x = "not json-ld";</script>
<style>.hidden { display: none; }</style>
</head><body><p>Visible.</p></body></html>""")
        self.assertEqual(p.schema_types, ["Article", "FAQPage"])
        self.assertEqual(p.text_parts, ["Visible."])


class AuditTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def check_by_name(self, result, name):
        return next(c for c in result["checks"] if c["check"] == name)

    def test_perfect_page_scores_100(self):
        self.stub(perfect_site())
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 100)
        self.assertEqual(r["max"], 100)
        self.assertTrue(all(c["ok"] for c in r["checks"]))
        self.assertEqual(r["title"], "Example Site")
        self.assertEqual(r["schema"], ["Article"])
        for bot in botview.AI_BOTS:
            self.assertEqual(r["ai_bots"][bot], "allowed (not blocked)")

    def test_scheme_is_added_when_missing(self):
        self.stub(perfect_site())
        r = botview.audit("example.com")
        self.assertEqual(r["site"], "https://example.com")
        self.assertEqual(r["score"], 100)

    def test_missing_llms_txt_loses_22_points(self):
        self.stub(perfect_site(**{
            "https://example.com/llms.txt": (404, ""),
            "https://example.com/llms-full.txt": (404, ""),
        }))
        r = botview.audit("https://example.com")
        # -16 (llms.txt present) -6 (llms.txt links) -4 (llms-full bonus)
        self.assertEqual(r["score"], 74)
        self.assertFalse(self.check_by_name(r, "llms.txt present & valid")["ok"])
        self.assertFalse(self.check_by_name(r, "llms.txt links to key pages")["ok"])
        self.assertFalse(self.check_by_name(r, "llms-full.txt (bonus)")["ok"])

    def test_llms_txt_must_start_with_a_heading(self):
        self.stub(perfect_site(**{
            "https://example.com/llms.txt": (200, "Example Site\n\nNo heading.\n"),
        }))
        r = botview.audit("https://example.com")
        # Present (200) but invalid: -16 -6, llms-full still counts.
        self.assertEqual(r["score"], 78)
        llms = self.check_by_name(r, "llms.txt present & valid")
        self.assertFalse(llms["ok"])
        self.assertEqual(llms["detail"], "found")

    def test_llms_txt_needs_at_least_three_links(self):
        self.stub(perfect_site(**{
            "https://example.com/llms.txt": (200, LLMS_TXT_FEW_LINKS),
        }))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 94)
        self.assertTrue(self.check_by_name(r, "llms.txt present & valid")["ok"])
        links = self.check_by_name(r, "llms.txt links to key pages")
        self.assertFalse(links["ok"])
        self.assertEqual(links["detail"], "1 links listed")

    def test_blocking_all_ai_crawlers_loses_12_points(self):
        self.stub(perfect_site(**{
            "https://example.com/robots.txt": (200, ROBOTS_BLOCK_ALL),
        }))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 88)
        for bot in botview.AI_BOTS:
            self.assertEqual(r["ai_bots"][bot], "blocked")
        blocked = self.check_by_name(r, "AI crawlers not blocked")
        self.assertFalse(blocked["ok"])
        self.assertIn("GPTBot", blocked["detail"])

    def test_blocking_one_crawler_still_fails_the_check(self):
        self.stub(perfect_site(**{
            "https://example.com/robots.txt":
                (200, "User-agent: GPTBot\nDisallow: /\n"),
        }))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 88)
        self.assertEqual(r["ai_bots"]["GPTBot"], "blocked")
        self.assertEqual(r["ai_bots"]["ClaudeBot"], "allowed (not blocked)")

    def test_bare_page_scores_20(self):
        self.stub({
            "https://example.com/": (200, BARE_PAGE),
            "https://example.com/llms.txt": (404, ""),
            "https://example.com/llms-full.txt": (404, ""),
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (404, ""),
        })
        r = botview.audit("https://example.com")
        # Only "Homepage reachable" (8) and "AI crawlers not blocked" (12):
        # no robots.txt means no bot is blocked.
        self.assertEqual(r["score"], 20)
        self.assertEqual(r["max"], 100)
        self.assertFalse(self.check_by_name(r, "Title tag")["ok"])
        self.assertFalse(self.check_by_name(r, "Exactly one H1")["ok"])
        self.assertFalse(self.check_by_name(r, "Structured data (JSON-LD)")["ok"])
        self.assertFalse(self.check_by_name(r, "Readable text content")["ok"])
        self.assertFalse(self.check_by_name(r, "Sitemap present")["ok"])
        self.assertEqual(r["ai_bots"]["GPTBot"], "unknown (no robots.txt)")

    def test_homepage_fetch_failure_returns_error(self):
        self.stub({"https://example.com/": (None, "connection refused")})
        r = botview.audit("https://example.com")
        self.assertIn("error", r)
        self.assertIn("connection refused", r["error"])


if __name__ == "__main__":
    unittest.main()
