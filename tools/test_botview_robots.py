#!/usr/bin/env python3
"""Regression tests for issue #104: `audit()` must not award
"AI crawlers not blocked" points when robots.txt cannot be fetched.

This file lives apart from tools/test_botview.py on purpose: that file
landed upstream after this fork's base (c246c4f), so adding it here
would be an add/add conflict on merge. Fold these tests into
test_botview.py once the fork is synced.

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

ROBOTS_ALLOW_ALL = "User-agent: *\nAllow: /\n"

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
</urlset>"""


def _audit_fixture(robots=(200, ROBOTS_ALLOW_ALL)):
    return {
        "https://example.com/": (200, PERFECT_PAGE),
        "https://example.com/llms.txt": (200, LLMS_TXT),
        "https://example.com/llms-full.txt": (200, ""),
        "https://example.com/robots.txt": robots,
        "https://example.com/sitemap.xml": (200, SITEMAP),
    }


class RobotsFetchFailureTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def _assert_fetch_failure(self, robots):
        # Shared expectations for a robots.txt fetch failure: the
        # "AI crawlers not blocked" check fails with 0/12 and every
        # other check still passes, so the score drops by exactly 12.
        self.stub(_audit_fixture(robots=robots))
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        check = by_name["AI crawlers not blocked"]
        self.assertFalse(check["ok"])
        self.assertEqual(check["points"], 0)
        self.assertEqual(check["max"], 12)
        self.assertIn("robots.txt fetch failed", check["detail"])
        self.assertEqual(r["score"], 88)
        self.assertEqual(r["max"], 100)
        self.assertTrue(all(
            v == "unknown (robots.txt fetch failed)"
            for v in r["ai_bots"].values()))

    def test_robots_fetch_failure_loses_12_points(self):
        # fetch() returns (None, <error string>) on DNS/connection failure.
        self._assert_fetch_failure(
            (None, "curl: (6) Could not resolve host"))

    def test_robots_fetch_status_zero_loses_12_points(self):
        # fetch() returns (0, "") when curl gets no HTTP response
        # (e.g. DNS failure / connection refused): same as a None failure.
        self._assert_fetch_failure((0, ""))


    def test_missing_robots_txt_still_allows_all_bots(self):
        # A genuine 404 / empty body means nothing is blocked, as before.
        self.stub(_audit_fixture(robots=(404, "")))
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        check = by_name["AI crawlers not blocked"]
        self.assertTrue(check["ok"])
        self.assertEqual(check["points"], 12)
        self.assertEqual(r["score"], 100)

    def test_allow_all_robots_still_passes(self):
        self.stub(_audit_fixture())
        r = botview.audit("https://example.com")
        by_name = {c["check"]: c for c in r["checks"]}
        self.assertTrue(by_name["AI crawlers not blocked"]["ok"])
        self.assertEqual(r["score"], 100)


if __name__ == "__main__":
    unittest.main()
