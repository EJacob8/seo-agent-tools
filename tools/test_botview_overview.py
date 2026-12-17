#!/usr/bin/env python3
"""Tests for the `overview` subcommand in botview.py.

The network fetcher (botview.fetch) is stubbed — no real HTTP is made.
Run:  python3 -m unittest test_botview_overview -v
"""

import gzip
import subprocess
import unittest
from types import SimpleNamespace
from unittest import mock

import botview

GOOD_PAGE = """<html><head><title>Good Page</title>
<meta name="description" content="A fine page.">
<link rel="canonical" href="https://example.com/good">
<script type="application/ld+json">{"@type": "Article"}</script>
</head><body><h1>Heading</h1><p>Some readable text here.</p></body></html>"""

BARE_PAGE = """<html><head></head><body><p>Text only.</p></body></html>"""

SITEMAP = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/good</loc></url>
  <url><loc>https://example.com/bare</loc></url>
  <url><loc>https://example.com/gone</loc></url>
</urlset>"""

INDEX = """<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
  <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
</sitemapindex>"""


class OverviewTest(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = botview.fetch

    def tearDown(self):
        botview.fetch = self._orig_fetch

    def stub(self, mapping):
        def fake_fetch(url, timeout=30):
            return mapping.get(url, (404, ""))
        botview.fetch = fake_fetch

    def test_parse_sitemap_urlset(self):
        urls, children = botview.parse_sitemap(SITEMAP)
        self.assertEqual(len(urls), 3)
        self.assertEqual(urls[0], "https://example.com/good")
        self.assertEqual(children, [])

    def test_parse_sitemap_index(self):
        urls, children = botview.parse_sitemap(INDEX)
        self.assertEqual(urls, [])
        self.assertEqual(children, [
            "https://example.com/sitemap-pages.xml",
            "https://example.com/sitemap-posts.xml",
        ])

    def test_parse_sitemap_cdata_loc(self):
        urls, children = botview.parse_sitemap(
            "<urlset><url><loc><![CDATA[https://example.com/a?x=1&y=2]]>"
            "</loc></url></urlset>")
        self.assertEqual(urls, ["https://example.com/a?x=1&y=2"])
        self.assertEqual(children, [])

    def test_parse_sitemap_namespace_prefixed_index(self):
        urls, children = botview.parse_sitemap(
            '<sm:sitemapindex xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">'
            "<sm:sitemap><sm:loc>https://example.com/s1.xml</sm:loc>"
            "</sm:sitemap></sm:sitemapindex>")
        self.assertEqual(urls, [])
        self.assertEqual(children, ["https://example.com/s1.xml"])

    def test_parse_sitemap_namespace_prefixed_urlset(self):
        urls, children = botview.parse_sitemap(
            "<sm:urlset><sm:url><sm:loc>https://example.com/a</sm:loc>"
            "</sm:url></sm:urlset>")
        self.assertEqual(urls, ["https://example.com/a"])
        self.assertEqual(children, [])

    def test_parse_sitemap_unescapes_ampersand(self):
        urls, children = botview.parse_sitemap(
            "<urlset><url><loc>https://example.com/a?x=1&amp;y=2</loc>"
            "</url></urlset>")
        self.assertEqual(urls, ["https://example.com/a?x=1&y=2"])
        self.assertEqual(children, [])

    def test_parse_sitemap_empty_and_garbage(self):
        self.assertEqual(botview.parse_sitemap(""), ([], []))
        self.assertEqual(botview.parse_sitemap("not xml at all"), ([], []))

    def test_discover_sitemaps_from_robots(self):
        robots = ("User-agent: *\nDisallow: /admin/\n"
                  "Sitemap: https://example.com/custom-sitemap.xml\n")
        self.stub({"https://example.com/robots.txt": (200, robots)})
        found = botview.discover_sitemaps("https://example.com")
        self.assertEqual(found[0], "https://example.com/custom-sitemap.xml")
        self.assertIn("https://example.com/sitemap.xml", found)

    def test_discover_sitemaps_falls_back_to_default(self):
        self.stub({"https://example.com/robots.txt": (404, "")})
        self.assertEqual(botview.discover_sitemaps("https://example.com"),
                         ["https://example.com/sitemap.xml"])

    def test_collect_follows_sitemap_index(self):
        self.stub({
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (200, INDEX),
            "https://example.com/sitemap-pages.xml": (200, SITEMAP),
            "https://example.com/sitemap-posts.xml": (200, SITEMAP),
        })
        urls = botview.collect_sitemap_urls("https://example.com")
        # Same 3 URLs in both child sitemaps: deduplicated.
        self.assertEqual(urls, ["https://example.com/good",
                                "https://example.com/bare",
                                "https://example.com/gone"])

    def test_sample_urls_caps_at_150_and_spreads(self):
        urls = [f"https://example.com/p{i}" for i in range(300)]
        sampled = botview.sample_urls(urls)
        self.assertEqual(len(sampled), 150)
        self.assertEqual(sampled[0], urls[0])
        self.assertEqual(sampled[-1], urls[298])
        # Even spread: consecutive samples are 2 apart.
        self.assertEqual(sampled[1], urls[2])
        self.assertEqual(botview.sample_urls(urls[:10]), urls[:10])

    def test_check_page_scores(self):
        self.stub({"https://example.com/good": (200, GOOD_PAGE),
                   "https://example.com/bare": (200, BARE_PAGE),
                   "https://example.com/gone": (404, "")})
        good = botview.check_page("https://example.com/good")
        self.assertEqual(good["score"], 100)
        self.assertEqual(good["issues"], [])
        bare = botview.check_page("https://example.com/bare")
        self.assertEqual(bare["score"], 25)  # reachable only
        self.assertIn("Missing title", bare["issues"])
        self.assertIn("Missing meta description", bare["issues"])
        self.assertIn("Missing or multiple H1", bare["issues"])
        self.assertIn("No structured data (JSON-LD)", bare["issues"])
        gone = botview.check_page("https://example.com/gone")
        self.assertEqual(gone["score"], 0)
        self.assertTrue(gone["issues"][0].startswith("Unreachable"))

    def test_overview_aggregates_score_and_issues(self):
        self.stub({
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (200, SITEMAP),
            "https://example.com/good": (200, GOOD_PAGE),
            "https://example.com/bare": (200, BARE_PAGE),
            "https://example.com/gone": (404, ""),
        })
        r = botview.overview("https://example.com")
        self.assertEqual(r["pages_checked"], 3)
        self.assertEqual(r["urls_found"], 3)
        # Mean of 100, 25, 0 -> 42 (rounded).
        self.assertEqual(r["health_score"], 42)
        by_issue = {i["issue"]: i["count"] for i in r["issues"]}
        self.assertEqual(by_issue["Missing title"], 1)
        self.assertEqual(by_issue["No structured data (JSON-LD)"], 1)
        self.assertTrue(any(i["issue"].startswith("Unreachable")
                            for i in r["issues"]))
        # Most frequent issue first.
        self.assertEqual(r["issues"][0]["count"],
                         max(i["count"] for i in r["issues"]))

    def test_overview_detects_orphan_pages(self):
        def page(title, *hrefs):
            links = "".join(f'<a href="{h}">x</a>' for h in hrefs)
            return (f"<html><head><title>{title}</title>"
                    f'<meta name="description" content="d {title}">'
                    f"</head><body><h1>{title}</h1>{links}</body></html>")
        sitemap = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/a</loc></url>
  <url><loc>https://example.com/b</loc></url>
  <url><loc>https://example.com/c</loc></url>
</urlset>"""
        self.stub({
            "https://example.com/robots.txt": (404, ""),
            "https://example.com/sitemap.xml": (200, sitemap),
            "https://example.com/": (200, page("Home", "/a")),
            "https://example.com/a": (200, page("A", "/b")),
            "https://example.com/b": (200, page("B")),
            "https://example.com/c": (200, page("C")),
        })
        r = botview.overview("https://example.com")
        # / is the entry point (exempt), /a and /b have inbound links,
        # only /c is an orphan.
        self.assertEqual(r["orphan_pages"], ["https://example.com/c"])
        by_issue = {i["issue"]: i["count"] for i in r["issues"]}
        self.assertEqual(
            by_issue["Orphan page (no inbound internal links)"], 1)

    def test_overview_no_sitemap(self):
        self.stub({"https://example.com/robots.txt": (404, ""),
                   "https://example.com/sitemap.xml": (404, "")})
        r = botview.overview("https://example.com")
        self.assertIn("error", r)


class GzipSitemapTest(unittest.TestCase):
    """Gzipped sitemaps go through the real fetchers: curl is stubbed by
    URL and urllib is made to fail, so no request leaves the machine."""

    def serve(self, routes):
        def fake_run(cmd, **kwargs):
            body = routes.get(cmd[-1])
            if body is None:
                return SimpleNamespace(stdout=b"\n404")
            return SimpleNamespace(stdout=body + b"\n200")

        def no_urllib(*args, **kwargs):
            raise OSError("network disabled in tests")

        for patcher in (mock.patch.object(subprocess, "run", fake_run),
                        mock.patch.object(botview.urllib.request, "urlopen",
                                          no_urllib)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_decode_body_plain_text_unchanged(self):
        self.assertEqual(botview._decode_body(SITEMAP.encode()), SITEMAP)

    def test_decode_body_gunzips_by_magic_bytes(self):
        self.assertEqual(botview._decode_body(gzip.compress(SITEMAP.encode())),
                         SITEMAP)

    def test_decode_body_corrupt_gzip_is_empty(self):
        self.assertEqual(botview._decode_body(b"\x1f\x8b\x08\x00garbage"), "")

    def test_decode_body_uses_content_type_charset(self):
        # "Café — déjà vu" in cp1252 bytes (#216).
        raw = "Café — déjà vu".encode("cp1252")
        self.assertEqual(
            botview._decode_body(raw, "text/html; charset=windows-1252"),
            "Café — déjà vu")
        # iso-8859-1 means windows-1252 in browsers: 0x93/0x94 are quotes.
        self.assertEqual(
            botview._decode_body(b"\x93quoted\x94",
                                 "text/html; charset=iso-8859-1"),
            "\u201cquoted\u201d")
        self.assertEqual(
            botview._decode_body("こんにちは".encode("shift_jis"),
                                 "text/html; charset=Shift_JIS"),
            "こんにちは")

    def test_decode_body_sniffs_meta_charset(self):
        raw = (b'<meta charset="windows-1252">'
               + "Café — déjà vu".encode("cp1252"))
        self.assertTrue(botview._decode_body(raw, "text/html")
                        .endswith("Café — déjà vu"))
        raw = (b'<meta http-equiv="Content-Type" '
               b'content="text/html; charset=windows-1252">'
               + "Café".encode("cp1252"))
        self.assertTrue(botview._decode_body(raw).endswith("Café"))
        # A commented-out meta does not count; a later real one does.
        raw = (b'<!-- <meta charset="utf-8"> -->'
               b'<meta charset="windows-1252">'
               + "Café".encode("cp1252"))
        self.assertTrue(botview._decode_body(raw).endswith("Café"))

    def test_decode_body_header_wins_and_unknown_labels_fall_back(self):
        raw = b'<meta charset="utf-8">' + "Café".encode("cp1252")
        self.assertTrue(
            botview._decode_body(raw, "text/html; charset=windows-1252")
            .endswith("Café"))
        raw = b'<meta charset="windows-1252">' + "Café".encode("cp1252")
        self.assertTrue(
            botview._decode_body(raw, "text/html; charset=bogus-charset")
            .endswith("Café"))
        self.assertEqual(
            botview._decode_body(b"plain", "text/html; charset=base64"),
            "plain")

    def test_decode_body_honours_bom(self):
        self.assertEqual(
            botview._decode_body("Hi".encode("utf-16"),
                                 "text/html; charset=utf-8"),
            "Hi")

    def test_fetch_decodes_with_curl_content_type(self):
        body = "<title>Café — déjà vu</title>".encode("cp1252")

        def fake_run(cmd, **kwargs):
            return SimpleNamespace(
                stdout=body + b"\n200\ntext/html; charset=windows-1252")

        with mock.patch.object(subprocess, "run", fake_run):
            status, text = botview.fetch("https://example.com/")
        self.assertEqual(status, 200)
        self.assertEqual(text, "<title>Café — déjà vu</title>")

    def test_decode_body_caps_decompressed_size(self):
        big = gzip.compress(b"a" * (botview.MAX_BODY_BYTES + 10))
        self.assertEqual(len(botview._decode_body(big)), botview.MAX_BODY_BYTES)

    def test_fetch_returns_gunzipped_sitemap(self):
        self.serve({"https://example.com/sitemap.xml.gz":
                    gzip.compress(SITEMAP.encode())})
        self.assertEqual(botview.fetch("https://example.com/sitemap.xml.gz"),
                         (200, SITEMAP))

    def test_collect_reads_robots_declared_gzip_index_and_children(self):
        gz_index = INDEX.replace(".xml<", ".xml.gz<")
        self.serve({
            "https://example.com/robots.txt":
                b"User-agent: *\nSitemap: https://example.com/sitemap.xml.gz\n",
            "https://example.com/sitemap.xml.gz": gzip.compress(gz_index.encode()),
            "https://example.com/sitemap-pages.xml.gz":
                gzip.compress(SITEMAP.encode()),
            "https://example.com/sitemap-posts.xml.gz":
                gzip.compress(SITEMAP.encode()),
        })
        urls = botview.collect_sitemap_urls("https://example.com")
        self.assertEqual(urls, ["https://example.com/good",
                                "https://example.com/bare",
                                "https://example.com/gone"])


if __name__ == "__main__":
    unittest.main()
