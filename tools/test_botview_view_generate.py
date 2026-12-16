#!/usr/bin/env python3
"""Tests for the `view` and `generate` subcommands in botview.py.

The network fetcher (botview.fetch) is stubbed — no real HTTP is made.
Output is captured with contextlib.redirect_stdout.
Run:  python3 -m unittest discover -s tools -p "test_botview*.py" -v
"""

import contextlib
import io
import unittest

import botview

VIEW_PAGE = """<html><head><title>Viewed Page</title>
<meta name="description" content="A page to view.">
</head><body><h1>View Heading</h1><p>Readable text for the view mode.</p></body></html>"""

HOME_PAGE = """<html><head><title>Example Site</title>
<meta name="description" content="A fine example site.">
</head><body><h1>Home</h1><p>Welcome.</p></body></html>"""

BARE_HOME = """<html><head></head><body><p>No title here.</p></body></html>"""

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
  <url><loc>https://example.com/blog</loc></url>
</urlset>"""

PREFIXED_CDATA_SITEMAP = """<urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
<sm:url><sm:loc>https://example.com/a?x=1&amp;y=2</sm:loc></sm:url>
<url><loc><![CDATA[https://example.com/b]]></loc></url></urlset>"""


def _big_sitemap(n):
    locs = "\n".join(
        f'  <url><loc>https://example.com/p{i}</loc></url>'
        for i in range(n))
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + locs + "\n</urlset>")


class ViewGenerateTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def capture(self, fn, *args):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            fn(*args)
        return buf.getvalue()

    # -- view ----------------------------------------------------------

    def test_view_fetch_failure(self):
        self.stub({"https://example.com": (None, "connection refused")})
        out = self.capture(botview.view, "https://example.com")
        self.assertIn("could not fetch", out)
        self.assertIn("connection refused", out)

    def test_view_prints_title_text_and_char_count(self):
        self.stub({"https://example.com": (200, VIEW_PAGE)})
        out = self.capture(botview.view, "https://example.com")
        self.assertIn("# Viewed Page", out)
        self.assertIn("Readable text for the view mode.", out)
        # Heading text is part of text_parts (issue #70), so the char
        # count covers the heading plus the readable paragraph.
        expected = len("View Heading Readable text for the view mode.")
        self.assertIn(f"--- {expected} chars of readable text", out)

    def test_view_adds_scheme_for_bare_host(self):
        self.stub({"https://example.com": (200, VIEW_PAGE)})
        out = self.capture(botview.view, "example.com")
        self.assertIn("# Viewed Page", out)

    # -- generate ------------------------------------------------------

    def test_generate_no_sitemap(self):
        self.stub({"https://example.com/sitemap.xml": (404, "")})
        out = self.capture(botview.generate, "https://example.com")
        self.assertIn("cannot generate", out)
        self.assertNotIn("## Pages", out)

    def test_generate_prints_llms_txt_draft(self):
        self.stub({
            "https://example.com/sitemap.xml": (200, SITEMAP),
            "https://example.com/": (200, HOME_PAGE),
        })
        out = self.capture(botview.generate, "https://example.com")
        self.assertIn("# Example Site", out)
        self.assertIn("> A fine example site.", out)
        self.assertIn("## Pages", out)
        self.assertIn("- [https://example.com/about]"
                      "(https://example.com/about)", out)
        self.assertIn("- [https://example.com/blog]"
                      "(https://example.com/blog)", out)

    def test_generate_without_meta_description_uses_host_as_title(self):
        self.stub({
            "https://example.com/sitemap.xml": (200, SITEMAP),
            "https://example.com/": (200, BARE_HOME),
        })
        out = self.capture(botview.generate, "https://example.com")
        self.assertIn("# example.com", out)
        self.assertNotIn("> ", out)
        self.assertIn("## Pages", out)

    def test_generate_caps_links_at_first_60_urls(self):
        self.stub({
            "https://example.com/sitemap.xml": (200, _big_sitemap(65)),
            "https://example.com/": (200, HOME_PAGE),
        })
        out = self.capture(botview.generate, "https://example.com")
        self.assertIn("https://example.com/p59", out)
        self.assertNotIn("https://example.com/p60", out)
        self.assertEqual(out.count("- [https://example.com/p"), 60)

    def test_generate_reads_prefixed_and_cdata_locs(self):
        self.stub({
            "https://example.com/sitemap.xml": (200, PREFIXED_CDATA_SITEMAP),
            "https://example.com/": (200, HOME_PAGE),
        })
        out = self.capture(botview.generate, "https://example.com")
        self.assertNotIn("cannot generate", out)
        self.assertIn("- [https://example.com/a?x=1&y=2]"
                      "(https://example.com/a?x=1&y=2)", out)
        self.assertIn("- [https://example.com/b](https://example.com/b)", out)
        self.assertNotIn("&amp;", out)


if __name__ == "__main__":
    unittest.main()
