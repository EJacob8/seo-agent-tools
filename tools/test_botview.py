#!/usr/bin/env python3
"""Unit tests for the `audit` path in botview.py: page parsing,
robots.txt parsing, llms.txt detection, JSON-LD extraction and the
score computation for known inputs.

The network fetcher (botview.fetch) is stubbed — no real HTTP is made.
Run from the repo root:  python3 -m unittest discover -s tools -p "test_botview*.py" -v
"""

import contextlib
import io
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

PREFIXED_CDATA_SITEMAP = """<urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
<sm:url><sm:loc>https://example.com/a?x=1&amp;y=2</sm:loc></sm:url>
<url><loc><![CDATA[https://example.com/b]]></loc></url></urlset>"""

SITEMAP_INDEX = """<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/posts.xml</loc></sitemap>
  <sitemap><loc>https://example.com/pages.xml</loc></sitemap>
</sitemapindex>"""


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

    def test_canonical_multi_value_rel(self):
        # rel is a space-separated token list: "alternate canonical"
        # is a canonical link.
        p = self.parse('<link rel="alternate canonical" '
                       'href="https://example.com/multi">')
        self.assertEqual(p.canonical, "https://example.com/multi")

    def test_canonical_rel_case_insensitive(self):
        p = self.parse('<link rel="Canonical" '
                       'href="https://example.com/case">')
        self.assertEqual(p.canonical, "https://example.com/case")

    def test_non_canonical_rel_ignored(self):
        p = self.parse('<link rel="alternate" '
                       'href="https://example.com/feed">')
        self.assertEqual(p.canonical, "")

    def test_valueless_meta_and_link_attrs_do_not_crash(self):
        # HTMLParser reports a valueless attribute as None; calling
        # .lower() on it used to crash the whole audit, and a later
        # real description/canonical on the same page was never read.
        p = self.parse('<meta name><link rel>'
                       '<meta name="description" content="Real desc.">'
                       '<link rel="canonical" href="https://example.com/">')
        self.assertEqual(p.meta_desc, "Real desc.")
        self.assertEqual(p.canonical, "https://example.com/")

    def test_valueless_content_and_href_stay_empty_strings(self):
        p = self.parse('<meta name="description"><link rel="canonical">')
        self.assertEqual(p.meta_desc, "")
        self.assertEqual(p.canonical, "")

    def test_single_h1(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.h1, ["Perfect Heading"])

    def test_multiple_h1_counted(self):
        p = self.parse("<html><body><h1>One</h1><h1>Two</h1></body></html>")
        self.assertEqual(p.h1, ["One", "Two"])

    def test_h1_with_nested_markup_counts_once(self):
        p = self.parse("<html><body><h1>Hello <span>World</span></h1></body></html>")
        self.assertEqual(p.h1, ["Hello World"])

    def test_h1_text_in_text_parts(self):
        # Issue #70: the heading is readable text too — it must also
        # appear in text_parts (what view() prints and audit() measures),
        # once, in document order, without changing the h1 list.
        p = self.parse("<html><head><title>T</title></head><body>"
                       "<h1>Main Heading Text</h1><p>Body copy here.</p>"
                       "</body></html>")
        self.assertEqual(p.h1, ["Main Heading Text"])
        self.assertEqual(p.text_parts, ["Main Heading Text", "Body copy here."])

    def test_multiple_h1_in_text_parts_in_order(self):
        p = self.parse("<html><body><h1>One</h1><p>Middle.</p>"
                       "<h1>Two</h1></body></html>")
        self.assertEqual(p.h1, ["One", "Two"])
        self.assertEqual(p.text_parts, ["One", "Middle.", "Two"])

    def test_h1_with_nested_markup_in_text_parts_once(self):
        # Chunks split by inline markup join into one text_parts entry,
        # not one per chunk.
        p = self.parse("<html><body><h1>Hello <span>World</span></h1></body></html>")
        self.assertEqual(p.text_parts, ["Hello World"])

    def test_unclosed_h1_in_text_parts_once(self):
        # close() flushes an unclosed <h1> exactly once — no double-count.
        p = self.parse("<html><body><h1>Unclosed Heading</body></html>")
        self.assertEqual(p.h1, ["Unclosed Heading"])
        self.assertEqual(p.text_parts, ["Unclosed Heading"])

    def test_empty_h1_adds_no_text_part(self):
        p = self.parse("<html><body><h1>   </h1><p>Body copy.</p></body></html>")
        self.assertEqual(p.h1, [""])
        self.assertEqual(p.text_parts, ["Body copy."])

    def test_view_prints_h1(self):
        # view() prints text_parts as "the page as plain text" — the
        # heading must show up there, not just in p.h1.
        import io
        from unittest.mock import patch
        html = ("<html><head><title>T</title></head><body>"
                "<h1>Main Heading Text</h1><p>Body copy here.</p>"
                "</body></html>")
        with patch.object(botview, "fetch", return_value=(200, html)):
            with patch("sys.stdout", new=io.StringIO()) as out:
                botview.view("https://example.com/")
        self.assertIn("Main Heading Text", out.getvalue())
        self.assertIn("Body copy here.", out.getvalue())
    def test_h1_with_br_is_a_word_boundary(self):
        # A <br> inside a heading separates words, it does not join
        # them: "Buy<br>shoes" is "Buy shoes", not "Buyshoes".
        p = self.parse("<html><body><h1>Buy<br>shoes</h1></body></html>")
        self.assertEqual(p.h1, ["Buy shoes"])
        p = self.parse("<html><body><h1>Buy<br/>shoes</h1></body></html>")
        self.assertEqual(p.h1, ["Buy shoes"])

    def test_br_outside_h1_is_ignored(self):
        p = self.parse("<html><body><p>One<br>Two</p></body></html>")
        self.assertEqual(p.h1, [])
        self.assertEqual(p.text_parts, ["One", "Two"])

    def test_json_ld_types_extracted(self):
        p = self.parse(PERFECT_PAGE)
        self.assertEqual(p.schema_types, ["Article"])

    def test_json_ld_type_case_whitespace_and_params(self):
        # A script type is a MIME type: the essence is
        # case-insensitive and may carry parameters.
        for type_attr in ("Application/LD+JSON",
                          " application/ld+json ",
                          "application/ld+json; charset=utf-8"):
            with self.subTest(type=type_attr):
                p = self.parse(
                    f'<script type="{type_attr}">'
                    '{"@type": "Article"}</script>')
                self.assertEqual(p.schema_types, ["Article"])

    def test_non_json_ld_script_type_ignored(self):
        p = self.parse(
            '<script type="application/json; charset=utf-8">'
            '{"@type": "Article"}</script>')
        self.assertEqual(p.schema_types, [])

    def test_json_ld_array_types_extracted(self):
        p = self.parse(
            '<script type="application/ld+json">'
            '{"@context": "https://schema.org", "@type": ["Product", "Offer"], "name": "x"}'
            "</script>")
        self.assertEqual(p.schema_types, ["Product", "Offer"])

    def test_json_ld_graph_types_extracted(self):
        p = self.parse(
            '<script type="application/ld+json">'
            '{"@context": "https://schema.org", "@graph": [{"@type": "WebSite"}, {"@type": "Organization"}]}'
            "</script>")
        self.assertEqual(p.schema_types, ["WebSite", "Organization"])

    def test_json_ld_malformed_array_does_not_raise(self):
        p = self.parse('<script type="application/ld+json">{"@type": ["Broken"</script>')
        self.assertEqual(p.schema_types, [])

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

    def test_svg_title_is_not_the_document_title(self):
        # An inline SVG's <title> is the graphic's accessible name.
        # With no document title it must not earn the Title tag check,
        # and its text is not readable page copy either.
        p = self.parse("<html><head></head><body>"
                       "<svg><title>Search icon</title></svg>"
                       "<p>Readable copy.</p></body></html>")
        self.assertEqual(p.title, "")
        self.assertEqual(p.text_parts, ["Readable copy."])

    def test_svg_title_not_appended_to_document_title(self):
        p = self.parse("<html><head><title>Real Page Title</title></head>"
                       "<body><svg><title>Menu</title></svg>"
                       "<h1>Heading</h1></body></html>")
        self.assertEqual(p.title, "Real Page Title")
        self.assertEqual(p.h1, ["Heading"])

    def test_template_content_is_inert(self):
        # <template> content is not rendered until cloned by script,
        # so it must not supply the title, H1, links, structured data
        # or readable text the audit scores.
        p = self.parse(
            "<html><head><title>Real</title></head><body>"
            "<template><title>Template Title</title>"
            "<h1>Template H1</h1><a href=\"/tpl\">t</a>"
            "<script type=\"application/ld+json\">"
            "{\"@type\": \"Product\"}</script></template>"
            "<p>Body copy.</p></body></html>")
        self.assertEqual(p.title, "Real")
        self.assertEqual(p.h1, [])
        self.assertEqual(p.links, [])
        self.assertEqual(p.schema_types, [])
        self.assertEqual(p.text_parts, ["Body copy."])

    def test_nested_template_stays_inert_until_outer_closes(self):
        p = self.parse(
            "<body><template><template><h1>Inner</h1></template>"
            "<h1>Still inert</h1></template>"
            "<h1>Real Heading</h1></body>")
        self.assertEqual(p.h1, ["Real Heading"])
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
        # Only a rule that blocks the site root counts as blocking an AI
        # crawler; path-only rules, wildcards included, do not.
        for rule in ("/admin/", "/private/*", "/*.pdf$"):
            with self.subTest(rule=rule):
                verdicts = botview.parse_robots(
                    "User-agent: *\nDisallow: %s\n" % rule)
                self.assertTrue(all(v == "allowed (not blocked)"
                                    for v in verdicts.values()))

    def test_root_patterns_block(self):
        # "/*", "/$" and "*" block the root as "/" does (RFC 9309
        # section 2.2.3), as robotsBlocks in seo-tools.ts reads them (#204).
        for rule in ("/*", "/$", "*"):
            with self.subTest(rule=rule):
                wildcard = botview.parse_robots(
                    "User-agent: *\nDisallow: %s\n" % rule)
                self.assertTrue(all(v == "blocked" for v in wildcard.values()))
                own = botview.parse_robots(
                    "User-agent: GPTBot\nDisallow: %s\n" % rule)
                self.assertEqual(own["GPTBot"], "blocked")
                self.assertEqual(own["ClaudeBot"], "allowed (not blocked)")

    def test_equally_specific_allow_wins_the_tie(self):
        # The longest matching pattern wins and Allow wins a tie: "/$" and
        # "/" are as specific as "/*" and "/", and a longer Disallow wins.
        for robots, verdict in (
            ("Disallow: /*\nAllow: /$\n", "allowed (not blocked)"),
            ("Disallow: /\nAllow: /\n", "allowed (not blocked)"),
            ("Disallow: /$\nAllow: /*\n", "allowed (not blocked)"),
            ("Disallow: /*\nAllow: /\n", "blocked"),
        ):
            with self.subTest(robots=robots):
                verdicts = botview.parse_robots("User-agent: *\n" + robots)
                self.assertEqual(verdicts["GPTBot"], verdict)

    def test_bom_does_not_drop_the_first_group(self):
        verdicts = botview.parse_robots("﻿User-agent: *\nDisallow: /\n")
        self.assertTrue(all(v == "blocked" for v in verdicts.values()))
        verdicts = botview.parse_robots(
            "﻿User-agent: GPTBot\nDisallow: /*\n")
        self.assertEqual(verdicts["GPTBot"], "blocked")

    def test_comments_and_case_insensitive_keys(self):
        robots = ("# comment\nUSER-AGENT: gptbot\nDISALLOW: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "blocked")

    def test_later_group_does_not_block_earlier_wildcard_group(self):
        # A User-agent line after rules starts a new group (RFC 9309
        # section 2.2.1): GPTBot's block must not leak into the earlier
        # "*" group, which only disallows /admin/.
        robots = ("User-agent: *\nDisallow: /admin/\n\n"
                  "User-agent: GPTBot\nDisallow: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "blocked")
        self.assertEqual(verdicts["ClaudeBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["PerplexityBot"], "allowed (not blocked)")

    def test_specific_group_overrides_wildcard_block(self):
        # The "*" group is a fallback only: a bot with its own group
        # follows that group, not the wildcard block.
        robots = ("User-agent: *\nDisallow: /\n\n"
                  "User-agent: GPTBot\nAllow: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")

    def test_specific_path_only_group_overrides_wildcard_block(self):
        robots = ("User-agent: *\nDisallow: /\n\n"
                  "User-agent: GPTBot\nDisallow: /admin/\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")

    def test_consecutive_user_agents_share_one_group(self):
        robots = ("User-agent: GPTBot\nUser-agent: ClaudeBot\n"
                  "Disallow: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "blocked")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")
        self.assertEqual(verdicts["PerplexityBot"], "allowed (not blocked)")

    def test_group_rules_do_not_leak_across_groups(self):
        # Issue #71: GPTBot's group only disallows /private; the later
        # wildcard group blocks everything. Per RFC 9309 GPTBot uses its
        # own group only, so it is not blocked.
        robots = ("User-agent: GPTBot\nDisallow: /private\n\n"
                  "User-agent: *\nDisallow: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")

    def test_allow_line_ends_group(self):
        robots = ("User-agent: GPTBot\nAllow: /\n\n"
                  "User-agent: *\nDisallow: /\n")
        verdicts = botview.parse_robots(robots)
        self.assertEqual(verdicts["GPTBot"], "allowed (not blocked)")
        self.assertEqual(verdicts["ClaudeBot"], "blocked")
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

    def test_sitemap_with_prefixed_and_cdata_locs_is_counted(self):
        self.stub(_audit_fixture(sitemap=(200, PREFIXED_CDATA_SITEMAP)))
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["Sitemap present"]["ok"])
        self.assertEqual(by_name["Sitemap present"]["detail"], "2 URLs")

    def test_sitemap_index_is_not_reported_empty(self):
        self.stub(_audit_fixture(sitemap=(200, SITEMAP_INDEX)))
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["Sitemap present"]["ok"])
        self.assertEqual(by_name["Sitemap present"]["detail"],
                         "sitemap index (2 sitemaps)")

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

    def test_sitemap_index_reports_children_not_urls(self):
        # A <sitemapindex> lists child sitemaps, not pages: the check
        # must not report its children as URLs (issue #69).
        self.stub(_audit_fixture(sitemap=(200, SITEMAP_INDEX)))
        r = botview.audit("https://example.com")
        self.assertEqual(r["score"], 100)
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["Sitemap present"]["ok"])
        self.assertEqual(by_name["Sitemap present"]["detail"],
                         "sitemap index (2 sitemaps)")

    def test_sitemap_index_single_child(self):
        single = SITEMAP_INDEX.replace(
            "  <sitemap><loc>https://example.com/pages.xml</loc></sitemap>\n",
            "")
        self.stub(_audit_fixture(sitemap=(200, single)))
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["Sitemap present"]["ok"])
        self.assertEqual(by_name["Sitemap present"]["detail"],
                         "sitemap index (1 sitemaps)")


class GenerateTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def test_generate_follows_sitemap_index(self):
        # The llms.txt draft must list real pages from the child
        # sitemaps, not the child sitemap files themselves (#69).
        self.stub({
            "https://example.com/": (200, PERFECT_PAGE),
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (200, SITEMAP_INDEX),
            "https://example.com/pages.xml": (200, SITEMAP),
            "https://example.com/posts.xml": (200, SITEMAP),
        })
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            botview.generate("https://example.com")
        out = buf.getvalue()
        self.assertIn("- [https://example.com/](https://example.com/)", out)
        self.assertIn("- [https://example.com/about](https://example.com/about)", out)
        self.assertNotIn("pages.xml", out)
        self.assertNotIn("posts.xml", out)

    def test_generate_plain_urlset_unchanged(self):
        self.stub({
            "https://example.com/": (200, PERFECT_PAGE),
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (200, SITEMAP),
        })
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            botview.generate("https://example.com")
        out = buf.getvalue()
        self.assertIn("- [https://example.com/about](https://example.com/about)", out)

    def test_generate_no_sitemap(self):
        self.stub({
            "https://example.com/": (200, PERFECT_PAGE),
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (404, ""),
        })
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            botview.generate("https://example.com")
        self.assertIn("No sitemap found", buf.getvalue())


class CheckPageTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def test_unclosed_h1_at_eof_counts(self):
        # check_page() used to feed the HTML without closing the
        # parser, so an <h1> left open at end-of-file was dropped and
        # the page was scored "Missing or multiple H1". With the
        # parser closed, the heading counts and the page scores 100.
        page = ('<html><head><title>Unclosed H1</title>'
                '<meta name="description" content="A page whose h1 '
                'never closes.">'
                '<script type="application/ld+json">'
                '{"@type": "Article"}</script></head>'
                '<body><h1>Unclosed Heading')
        self.stub({"https://example.com/page": (200, page)})
        r = botview.check_page("https://example.com/page")
        self.assertEqual(r["score"], 100)
        self.assertEqual(r["issues"], [])
    def test_scheme_is_added_when_missing(self):
        self.stub(_audit_fixture())
        r = botview.audit("example.com")
        self.assertEqual(r["site"], "https://example.com")
        self.assertEqual(r["score"], 100)

    def test_uppercase_scheme_is_not_doubled(self):
        # Scheme names are case-insensitive (RFC 3986 section 3.1):
        # "HTTPS://example.com" already has a scheme. The old
        # startswith("http") check prepended a second one, so the
        # audit fetched "https://HTTPS://example.com/" and failed.
        self.stub(_audit_fixture())
        r = botview.audit("HTTPS://example.com")
        self.assertEqual(r["site"], "https://example.com")
        self.assertEqual(r["score"], 100)

    def test_mixed_case_http_scheme_is_kept(self):
        self.stub({url.replace("https://", "http://"): resp
                   for url, resp in _audit_fixture().items()})
        r = botview.audit("Http://example.com")
        self.assertEqual(r["site"], "http://example.com")
        self.assertEqual(r["score"], 100)

    def test_bare_host_beginning_with_http_gets_a_scheme(self):
        # "httpbin.org" merely begins with the letters "http"; it has
        # no scheme. The old check mistook it for a full URL and the
        # fetches went out scheme-less ("httpbin.org/").
        self.stub({url.replace("example.com", "httpbin.org"): resp
                   for url, resp in _audit_fixture().items()})
        r = botview.audit("httpbin.org")
        self.assertEqual(r["site"], "https://httpbin.org")
        self.assertEqual(r["score"], 100)

    def test_protocol_relative_base_gets_https(self):
        self.stub(_audit_fixture())
        r = botview.audit("//example.com")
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
