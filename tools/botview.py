#!/usr/bin/env python3
"""
BotView — see your website the way AI sees it.

Audits any website for AI visibility: llms.txt, AI-crawler rules in
robots.txt, structured data, and the basics an LLM needs to understand
and cite your site. Zero dependencies — Python standard library only.

Usage:
    python3 botview.py audit    https://example.com   # score + report
    python3 botview.py view     https://example.com   # the page as plain text (what an LLM reads)
    python3 botview.py generate https://example.com   # build an llms.txt from the sitemap
    python3 botview.py overview https://example.com   # site-wide Health Score from a sitemap sample
    python3 botview.py overview https://example.com --json
"""

import codecs
import html
import json
import re
import ssl
import sys
import urllib.request
import urllib.error
import zlib
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

VERSION = "0.1.0"
UA = "BotView/0.1 (+https://github.com/rootsiemen/botview)"

# Search bots (cite in AI answers) first, then training bots. Claude-Web
# was retired by Anthropic; OAI-SearchBot / Claude-SearchBot are current.
AI_BOTS = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot",
           "PerplexityBot", "GPTBot", "ClaudeBot", "Google-Extended",
           "CCBot", "Bytespider", "Meta-ExternalAgent"]


MAX_BODY_BYTES = 2_000_000


def _charset_from_content_type(content_type):
    """The charset parameter of a Content-Type value, or None."""
    if not content_type:
        return None
    m = re.search(r";\s*charset\s*=\s*(\"[^\"]*\"|'[^']*'|[^;\s]+)",
                  content_type, re.I)
    if not m:
        return None
    return m.group(1).strip("\"'").strip() or None


def _sniff_declared_charset(raw):
    """Charset declared in the markup, prescanned from the first 1024
    bytes as browsers do: an XML declaration's encoding, or the first
    <meta charset> / <meta http-equiv="Content-Type"> that declares one
    (commented-out metas do not count). The prescan decodes as cp1252,
    which maps bytes 1:1 enough that the ASCII syntax of the declaration
    reads correctly whatever the real charset is."""
    head = raw[:1024].decode("cp1252", "replace")
    m = re.match(r"\s*<\?xml\b[^>]*\bencoding\s*=\s*[\"']([^\"']+)[\"']",
                 head, re.I)
    if m:
        return m.group(1).strip() or None
    head = re.sub(r"<!--[\s\S]*?-->", " ", head)
    for tag in re.findall(r"<meta\b(?:[^>\"']+|\"[^\"]*\"|'[^']*')*>",
                          head, re.I):
        attrs = {}
        for name, dq, sq, bare in re.findall(
                r"([^\s\"'=<>\/]+)(?:\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s\"'>]+)))?",
                tag[5:-1]):
            attrs.setdefault(name.lower(), dq or sq or bare or "")
        if attrs.get("charset", "").strip():
            return attrs["charset"].strip()
        if attrs.get("http-equiv", "").strip().lower() == "content-type":
            declared = _charset_from_content_type(attrs.get("content", ""))
            if declared:
                return declared
    return None


# Encoding labels as browsers (WHATWG) read them, mapped to Python codecs:
# iso-8859-1 / ascii labels mean windows-1252, shift_jis means cp932, and
# a bare utf-16 label means little-endian.
_LABEL_CODECS = {
    "iso-8859-1": "cp1252", "iso8859-1": "cp1252", "iso88591": "cp1252",
    "latin1": "cp1252", "l1": "cp1252", "ascii": "cp1252",
    "us-ascii": "cp1252", "ansi_x3.4-1968": "cp1252",
    "windows-1252": "cp1252", "cp819": "cp1252",
    "shift_jis": "cp932", "shift-jis": "cp932", "sjis": "cp932",
    "windows-31j": "cp932", "ms932": "cp932", "csshiftjis": "cp932",
    "utf-16": "utf-16-le", "unicode": "utf-16-le",
    "utf8": "utf-8", "unicode-1-1-utf-8": "utf-8",
}


def _decode_with_label(raw, label):
    """Decode raw with an encoding label, or None if the label is unknown."""
    codec = _LABEL_CODECS.get(label.strip().lower(), label.strip())
    try:
        # A label can name a non-text codec ("base64", "zip") or one that
        # rejects the "replace" error handler; both are unknown labels
        # here, not fatal errors.
        return raw.decode(codec, "replace")
    except (LookupError, ValueError, UnicodeError):
        return None


def _decode_body(raw, content_type=None):
    """Decode a fetched body with its declared charset, not always UTF-8
    (#216): a byte-order mark wins first, then the Content-Type charset,
    then a charset sniffed from the markup, then UTF-8. An unknown label
    is skipped, so a bogus header charset still lets a valid
    <meta charset> apply. A <meta> declaring utf-16 is read as utf-8, as
    in browsers: the declaration itself was ASCII-compatible, so the
    bytes cannot be utf-16.

    A body that is a gzip file (a sitemap.xml.gz served as is, detected by
    its magic bytes 1f 8b rather than the URL) is decompressed first, up to
    MAX_BODY_BYTES of output. A corrupt one decodes to "" so callers report
    no content instead of parsing compressed bytes. HTTP Content-Encoding
    is not involved: neither fetcher asks for it.
    """
    if raw[:2] == b"\x1f\x8b":
        try:
            raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(
                raw, MAX_BODY_BYTES)
        except zlib.error:
            return ""
    for bom, codec in ((codecs.BOM_UTF8, "utf-8"),
                       (codecs.BOM_UTF32_LE, "utf-32"),
                       (codecs.BOM_UTF32_BE, "utf-32"),
                       (codecs.BOM_UTF16_LE, "utf-16"),
                       (codecs.BOM_UTF16_BE, "utf-16")):
        if raw.startswith(bom):
            return raw.decode(codec, "replace")
    from_markup = _sniff_declared_charset(raw)
    if from_markup and from_markup.lower().startswith("utf-16"):
        from_markup = "utf-8"
    for label in (_charset_from_content_type(content_type), from_markup):
        if label:
            decoded = _decode_with_label(raw, label)
            if decoded is not None:
                return decoded
    return raw.decode("utf-8", "replace")


def _fetch_curl(url, timeout):
    """Fetcher via the curl binary (HTTP/2, proxy-friendly).

    Primary path: urllib is HTTP/1.1-only and several hosts (Vercel /
    Cloudflare) close the connection early for it, returning 0 bytes —
    which used to make healthy pages look like they had no title/H1.
    """
    import subprocess
    try:
        out = subprocess.run(
            ["curl", "-s", "-L", "--http2", "--max-time", str(timeout),
             "-A", UA, "-w", "\n%{http_code}\n%{content_type}", url],
            capture_output=True, timeout=timeout + 5)
        # Write-out trailer: "\n<http_code>\n<content_type>" after the body.
        head, _, content_type = out.stdout.rpartition(b"\n")
        raw, _, code = head.rpartition(b"\n")
        code = code.decode("ascii", "replace")
        if not code.isdigit():
            # No content_type in the trailer: the last line is the code.
            raw, code, content_type = head, content_type.decode(
                "ascii", "replace"), b""
        return (int(code) if code.isdigit() else None,
                _decode_body(raw, content_type.decode("ascii", "replace")))
    except Exception as e:  # noqa: BLE001
        return None, str(e)


def fetch(url, timeout=30):
    """Return (status, text) or (None, error)."""
    status, body = _fetch_curl(url, timeout)
    if status is not None and body:
        return status, body
    ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            raw = r.read(MAX_BODY_BYTES)
            return r.status, _decode_body(raw, r.headers.get("Content-Type"))
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception:  # noqa: BLE001
        return status, body


class PageParser(HTMLParser):
    """Extracts what an LLM crawler cares about from a page."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.meta_desc = ""
        self.canonical = ""
        # One entry per <h1> ELEMENT. Text chunks inside a single heading
        # (split by nested markup) are joined on close, so a heading whose
        # text spans <span> etc. is not miscounted as several headings.
        self.h1 = []
        self._current_h1 = None
        self.links = []
        self.schema_types = []
        self.text_parts = []
        self._in_title = False
        self._in_h1 = False
        self._skip = 0
        self._in_ldjson = False
        # Depth inside <template> (inert: its content is not rendered
        # until cloned by script) and inside inline <svg>, whose
        # <title> is the graphic's accessible name, not the document
        # title. Neither may supply the page title / H1 / links /
        # structured data the audit scores.
        self._template_depth = 0
        self._svg_depth = 0
        self._in_svg_title = 0

    def handle_starttag(self, tag, attrs):
        if tag == "template":
            self._template_depth += 1
            return
        if self._template_depth:
            return
        # HTMLParser reports a valueless attribute (<meta name>,
        # <link rel>) as None, not "". Normalise to "" so the
        # .lower() checks below cannot crash the whole audit on
        # such markup, and content/href never become None.
        a = {name: value or "" for name, value in attrs}
        if tag == "svg":
            self._svg_depth += 1
        elif tag == "title" and self._svg_depth:
            self._in_svg_title += 1
        elif tag == "title":
            self._in_title = True
        elif tag == "h1":
            # A second <h1> before the first closes starts a new heading —
            # flush the open one first instead of merging the two texts.
            self._flush_h1()
            self._current_h1 = []
            self._in_h1 = True
        elif tag == "br":
            # A line break inside a heading is a word boundary, not a
            # join: "<h1>Buy<br>shoes</h1>" reads "Buy shoes", not
            # "Buyshoes". Outside a heading this is a no-op.
            if self._current_h1 is not None:
                self._current_h1.append(" ")
        elif tag in ("script", "style", "noscript"):
            self._skip += 1
            # A script type is a MIME type: its essence is
            # case-insensitive and may carry parameters, so
            # "Application/LD+JSON" and
            # "application/ld+json; charset=utf-8" are JSON-LD too.
            # An exact string match missed them and the audit wrongly
            # reported "Structured data (JSON-LD): none found"
            # (10 points) on such pages.
            mime = (a.get("type") or "").split(";", 1)[0].strip().lower()
            if tag == "script" and mime == "application/ld+json":
                self._in_ldjson = True
        elif tag == "meta" and a.get("name", "").lower() == "description":
            self.meta_desc = a.get("content", "")
        elif tag == "link" and "canonical" in a.get("rel", "").lower().split():
            # rel is a space-separated token list (HTML spec) and is
            # case-insensitive: rel="alternate canonical" and
            # rel="Canonical" are canonical links too. An exact
            # string match missed them and the audit wrongly reported
            # "Canonical URL: missing" (6 points) on such pages.
            self.canonical = a.get("href", "")
        elif tag == "a" and a.get("href"):
            self.links.append(a["href"])

    def handle_endtag(self, tag):
        if tag == "template":
            self._template_depth = max(0, self._template_depth - 1)
            return
        if self._template_depth:
            return
        if tag == "svg":
            self._svg_depth = max(0, self._svg_depth - 1)
        elif tag == "title" and self._in_svg_title:
            self._in_svg_title -= 1
        elif tag == "title":
            self._in_title = False
        elif tag == "h1":
            self._in_h1 = False
            self._flush_h1()
        elif tag in ("script", "style", "noscript"):
            self._skip = max(0, self._skip - 1)
            if tag == "script":
                self._in_ldjson = False

    def handle_data(self, data):
        if self._template_depth or self._in_svg_title:
            return
        if self._in_ldjson:
            for m in re.findall(r'"@type"\s*:\s*"([^"]+)"', data):
                self.schema_types.append(m)
            # Array form: "@type": ["Product", "Offer"]. The bracket group is
            # parsed as JSON so nested objects never leak keys as types, and a
            # malformed block is skipped instead of raising.
            for m in re.findall(r'"@type"\s*:\s*(\[[^\]]*\])', data):
                try:
                    items = json.loads(m)
                except ValueError:
                    continue
                self.schema_types.extend(item for item in items if isinstance(item, str))
        if self._skip:
            return
        if self._in_h1:
            # Keep raw chunks: stripping each chunk would turn a word split
            # across inline markup ("Hel<b>lo</b>") into "Hel lo". The
            # joined heading is stripped once, at flush.
            if self._current_h1 is not None:
                self._current_h1.append(data)
            return
        text = data.strip()
        if not text:
            return
        if self._in_title:
            self.title += text
        else:
            self.text_parts.append(text)

    def _flush_h1(self):
        # None means no heading is open; an empty list means an (unclosed)
        # heading with no text yet, which still counts as one <h1>.
        if self._current_h1 is not None:
            heading = "".join(self._current_h1).strip()
            self.h1.append(heading)
            # The heading is readable text too: view() prints text_parts as
            # "the page as plain text", and audit() measures readable text
            # from it — so the heading belongs there as well. Appending here
            # (once per <h1> element, at its close) keeps document order and
            # cannot double-count: an unclosed heading is flushed exactly
            # once, by close(). Empty headings add nothing.
            if heading:
                self.text_parts.append(heading)
            self._current_h1 = None

    def close(self):
        # Let the parser deliver any buffered data first, then flush an
        # unclosed <h1> — flushing before super().close() could drop text
        # still sitting in the parser's buffer.
        super().close()
        self._flush_h1()


def _robots_pattern_match_len(pattern, path):
    """Length of `pattern` if it matches `path`, else -1.

    Mirrors robotsPatternToRegExp / robotsPatternMatchLen in seo-tools.ts
    (RFC 9309 section 2.2.3): `*` matches any run of characters, a trailing
    `$` anchors the end, anything else is literal, and the match is a prefix
    match from the start of the path. An empty pattern is no rule.
    """
    if not pattern:
        return -1
    anchored = pattern.endswith("$")
    body = pattern[:-1] if anchored else pattern
    regex = "^" + ".*".join(re.escape(part) for part in body.split("*"))
    if anchored:
        regex += "$"
    return len(pattern) if re.match(regex, path) else -1


def _root_blocked(groups):
    """Whether the merged `groups` block the site root, as robotsBlocks in
    seo-tools.ts decides it: the longest matching pattern wins, and Allow
    wins a tie (RFC 9309 section 2.2.2)."""
    best = -1
    blocked = False
    for g in groups:
        for pattern in g["disallow"]:
            n = _robots_pattern_match_len(pattern, "/")
            if n >= 0 and n > best:
                best, blocked = n, True
        for pattern in g["allow"]:
            n = _robots_pattern_match_len(pattern, "/")
            if n >= 0 and n >= best:
                best, blocked = n, False
    return blocked


def parse_robots(text):
    """Return {bot: 'allowed'|'blocked'|'not mentioned'} for AI bots."""
    if not text:
        return {b: "unknown (no robots.txt)" for b in AI_BOTS}
    # A UTF-8 BOM would otherwise stay on the first key, so the first
    # "User-agent" line was never recognised and its group was lost.
    if text.startswith("\ufeff"):
        text = text[1:]
    # Parse into user-agent groups (RFC 9309 section 2.2.1), mirroring
    # parseRobotsFull in seo-tools.ts: consecutive User-agent lines share
    # one group, and a User-agent line after any rule starts a new group.
    # The old parser accumulated every agent it had ever seen, so a later
    # group's "Disallow: /" also blocked agents from earlier groups --
    # e.g. a wildcard group that only disallowed /admin/ was reported as
    # blocking every AI crawler once a GPTBot-only block followed it.
    groups = []  # [{"agents": [...], "disallow": [...], "allow": [...]}]
    current = None
    last_was_agent = False
    for line in text.splitlines():
        line = line.split("#")[0].strip()
        if not line or ":" not in line:
            continue
        k, v = [x.strip() for x in line.split(":", 1)]
        k = k.lower()
        if k == "user-agent":
            if current is None or not last_was_agent:
                current = {"agents": [], "disallow": [], "allow": []}
                groups.append(current)
            current["agents"].append(v)
            last_was_agent = True
        else:
            # A Sitemap line does not terminate a group (section 2.2.4):
            # rules after it still belong to the current group.
            last_was_agent = False
            if current is not None and k in ("disallow", "allow"):
                current[k].append(v)
    out = {}
    for bot in AI_BOTS:
        # Groups naming the bot are merged; the wildcard "*" group is a
        # fallback that applies only when no group names the bot, so an
        # explicit "Allow: /" (or path-only rules) for one bot is not
        # overridden by a wildcard "Disallow: /".
        applicable = [g for g in groups
                      if bot.lower() in (a.lower() for a in g["agents"])]
        if not applicable:
            applicable = [g for g in groups if "*" in g["agents"]]
        # A crawler is blocked when the rules block the site root: "/",
        # and also "/*", "/$" or "*", which the web checker already reads
        # as blocking. Path-only rules ("/admin/") don't match the root,
        # and an equally specific Allow wins the tie.
        blocked = _root_blocked(applicable)
        out[bot] = "blocked" if blocked else "allowed (not blocked)"
    return out


def _with_scheme(base):
    """Return `base` with an http(s) scheme, adding https:// if missing.

    Scheme names are case-insensitive (RFC 3986 section 3.1), so
    "HTTPS://example.com" already has one. The old
    `base.startswith("http")` check prepended a second scheme there
    ("https://HTTPS://example.com", a nonsense host every fetch then
    failed on), and mistook a bare host that merely begins with
    "http" ("httpbin.org") for a URL that already had a scheme, so
    its fetches went out scheme-less. A protocol-relative
    "//example.com" gets https:.
    """
    base = base.strip()
    m = re.match(r"(https?)://", base, re.IGNORECASE)
    if m:
        return m.group(1).lower() + base[m.end(1):]
    if base.startswith("//"):
        return "https:" + base
    return "https://" + base


def audit(base):
    base = _with_scheme(base.rstrip("/"))
    checks = []  # (name, ok, detail, points, max_points)

    def add(name, ok, detail, pts, maxp=None):
        if maxp is None:
            maxp = pts
        checks.append({"check": name, "ok": bool(ok), "detail": detail,
                       "points": pts if ok else 0, "max": maxp})

    status, html = fetch(base + "/")
    if status is None:
        return {"site": base, "error": f"could not fetch homepage: {html}"}
    p = PageParser()
    p.feed(html)
    p.close()
    visible_text = " ".join(p.text_parts)
    text_ratio = len(visible_text) / max(len(html), 1)

    add("Homepage reachable (200)", status == 200, f"HTTP {status}", 8)
    add("Title tag", bool(p.title), p.title[:70] or "missing", 8)
    add("Meta description", bool(p.meta_desc),
        (p.meta_desc[:70] + "…") if p.meta_desc else "missing", 8)
    add("Canonical URL", bool(p.canonical), p.canonical or "missing", 6)
    add("Exactly one H1", len(p.h1) == 1,
        f"{len(p.h1)} H1 found" + (f": {p.h1[0][:50]}" if p.h1 else ""), 6)
    add("Structured data (JSON-LD)", bool(p.schema_types),
        ", ".join(sorted(set(p.schema_types))) or "none found", 10)
    add("Readable text content", text_ratio > 0.05,
        f"text is {text_ratio:.0%} of page weight "
        f"({len(visible_text)} chars an LLM can read)", 8)

    # llms.txt — the new standard file for AI crawlers
    s_llms, llms = fetch(base + "/llms.txt")
    llms_ok = s_llms == 200 and llms.lstrip().startswith("#")
    add("llms.txt present & valid", llms_ok,
        "found" if s_llms == 200 else f"HTTP {s_llms}",
        16)
    if llms_ok:
        links = re.findall(r"\[([^\]]+)\]\((https?://[^)]+)\)", llms)
        add("llms.txt links to key pages", len(links) >= 3,
            f"{len(links)} links listed", 6)
    else:
        add("llms.txt links to key pages", False, "no llms.txt", 0, 6)
    s_full, _ = fetch(base + "/llms-full.txt")
    add("llms-full.txt (bonus)", s_full == 200,
        "found" if s_full == 200 else "not present (optional)", 4)

    # robots.txt — are AI crawlers let in?
    s_robots, robots = fetch(base + "/robots.txt")
    if s_robots is None or s_robots == 0:
        # The fetch failed entirely (DNS/connection error): the file was
        # never read, so awarding "not blocked" would be a false positive.
        # curl reports status 000 (i.e. 0) when it gets no HTTP response,
        # so 0 is a failure too. A genuinely missing robots.txt
        # (404 / empty body) still means nothing is blocked and keeps the
        # old behaviour below.
        bot_rules = {b: "unknown (robots.txt fetch failed)"
                     for b in AI_BOTS}
        add("AI crawlers not blocked", False,
            "robots.txt fetch failed — could not verify", 0, 12)
    else:
        bot_rules = parse_robots(robots)
        blocked = [b for b, v in bot_rules.items() if v == "blocked"]
        add("AI crawlers not blocked", not blocked,
            ("blocked: " + ", ".join(blocked)) if blocked
            else "GPTBot, ClaudeBot, PerplexityBot… all allowed", 12)

    # sitemap — a <sitemapindex> lists child sitemaps, not pages, so
    # count via parse_sitemap() instead of raw <loc> matches: an index
    # with 2 children is not "2 URLs" (issue #69).
    s_sm, sm = fetch(base + "/sitemap.xml")
    sm_pages, sm_children = parse_sitemap(sm) if s_sm == 200 else ([], [])
    n_urls = len(sm_pages)
    if n_urls:
        sm_detail = f"{n_urls} URLs"
    elif sm_children:
        sm_detail = f"sitemap index ({len(sm_children)} sitemaps)"
    elif s_sm != 200:
        # A failed fetch is not the same as an empty sitemap: say so, so a
        # transient error is not misread as a missing sitemap (and --json
        # carries the HTTP status, as the sample report advises checking).
        sm_detail = (f"fetch failed (HTTP {s_sm})" if s_sm
                     else "fetch failed")
    else:
        sm_detail = "empty"
    add("Sitemap present", bool(sm_pages or sm_children), sm_detail, 8)

    score = sum(c["points"] for c in checks)
    max_score = sum(c["max"] for c in checks)
    return {"site": base, "score": score, "max": max_score,
            "title": p.title, "schema": sorted(set(p.schema_types)),
            "ai_bots": bot_rules, "checks": checks}


def print_report(r):
    if "error" in r:
        print(f"✗ {r['site']}: {r['error']}")
        return
    print(f"\n🔍 BotView audit — {r['site']}")
    print(f"   AI Visibility Score: {r['score']}/{r['max']}\n")
    for c in r["checks"]:
        mark = "✓" if c["ok"] else "✗"
        print(f"  {mark} {c['check']:<34} {c['detail']}")
    print("\n  AI crawlers:")
    for bot, v in r["ai_bots"].items():
        print(f"    {bot:<18} {v}")
    print()


def view(base):
    base = _with_scheme(base)
    status, html = fetch(base)
    if status is None:
        print(f"could not fetch: {html}")
        return
    p = PageParser()
    p.feed(html)
    p.close()
    print(f"# {p.title}\n")
    print("\n".join(x for x in p.text_parts if len(x) > 1)[:6000])
    print(f"\n--- {len(' '.join(p.text_parts))} chars of readable text "
          f"(this is all an AI model gets from this page)")


def generate(base):
    """Build an llms.txt draft from the site's sitemap."""
    base = _with_scheme(base).rstrip("/")
    # collect_sitemap_urls() follows sitemap indexes (breadth-first,
    # deduplicated) instead of regexing <loc> out of /sitemap.xml — an
    # index's <loc> entries are child sitemap files, not pages (#69).
    urls = collect_sitemap_urls(base)[:60]
    if not urls:
        print("No sitemap found — cannot generate. Add a sitemap first.")
        return
    _, home = fetch(base + "/")
    p = PageParser()
    p.feed(home)
    p.close()
    out = [f"# {p.title or urlparse(base).netloc}", ""]
    if p.meta_desc:
        out += [f"> {p.meta_desc}", ""]
    out += ["## Pages", ""]
    for u in urls:
        out.append(f"- [{u}]({u})")
    print("\n".join(out))


# --- Site overview -------------------------------------------------------

MAX_OVERVIEW_URLS = 150
MAX_SITEMAPS = 20


def discover_sitemaps(base):
    """Sitemap URLs for a site: robots.txt `Sitemap:` lines first, then
    the conventional /sitemap.xml fallback. Relative entries are resolved
    against the site base."""
    base = base.rstrip("/")
    found = []
    _, robots = fetch(base + "/robots.txt")
    if robots:
        for line in robots.splitlines():
            line = line.split("#")[0].strip()
            if ":" not in line:
                continue
            k, v = [x.strip() for x in line.split(":", 1)]
            if k.lower() == "sitemap" and v:
                url = urljoin(base + "/", v)
                if url not in found:
                    found.append(url)
    default = base + "/sitemap.xml"
    if default not in found:
        found.append(default)
    return found


def parse_sitemap(text):
    """Split sitemap XML into (page_urls, child_sitemaps).

    A <sitemapindex> lists child sitemaps; a <urlset> lists pages.
    Anything else is treated as a page list."""
    if not text:
        return [], []
    # Allow an optional namespace prefix (<sm:loc>) and CDATA-wrapped
    # values; unescape XML entities (&amp; -> &) in plain values.
    # CDATA content is literal, so it is not unescaped.
    locs = []
    for cdata, plain in re.findall(
            r"<(?:[\w.-]+:)?loc(?:\s[^>]*)?>"
            r"(?:<!\[CDATA\[(.*?)\]\]>|([^<]+))"
            r"</(?:[\w.-]+:)?loc>", text, re.DOTALL):
        url = cdata.strip() if cdata else html.unescape(plain.strip())
        if url:
            locs.append(url)
    if re.search(r"<(?:[\w.-]+:)?sitemapindex(?:\s|>|/)", text):
        return [], locs
    return locs, []


def collect_sitemap_urls(base, max_sitemaps=MAX_SITEMAPS):
    """Follow sitemap indexes (breadth-first) and return the deduplicated
    page URLs they list, in first-seen order."""
    urls, seen_sitemaps, queue = [], set(), discover_sitemaps(base)
    while queue and len(seen_sitemaps) < max_sitemaps:
        sm_url = queue.pop(0)
        if sm_url in seen_sitemaps:
            continue
        seen_sitemaps.add(sm_url)
        status, text = fetch(sm_url)
        if status != 200 or not text:
            continue
        page_urls, children = parse_sitemap(text)
        for u in page_urls:
            if u not in urls:
                urls.append(u)
        for child in children:
            if child not in seen_sitemaps and child not in queue:
                queue.append(child)
    return urls


def sample_urls(urls, limit=MAX_OVERVIEW_URLS):
    """Deterministic evenly-spread sample of at most `limit` URLs, so a
    10,000-URL sitemap still covers the whole site instead of only its
    first pages."""
    if len(urls) <= limit:
        return list(urls)
    step = len(urls) / limit
    return [urls[int(i * step)] for i in range(limit)]


def check_page(url):
    """Light per-page check: fetch + PageParser + the audit-style basics
    (reachable, title, meta description, H1, JSON-LD). Unlike audit(),
    it does not re-fetch llms.txt / robots.txt / the sitemap per URL."""
    issues = []
    status, html = fetch(url)
    if status != 200 or not html:
        detail = f"HTTP {status}" if status is not None else "fetch failed"
        return {"url": url, "status": status, "score": 0,
                "issues": [f"Unreachable ({detail})"]}
    p = PageParser()
    p.feed(html)
    # Close the parser so an unclosed <h1> at end-of-file is flushed
    # (PageParser.close does the flush); without this, overview mode
    # scored such a page as "Missing or multiple H1".
    p.close()
    score = 0
    if p.title:
        score += 25
    else:
        issues.append("Missing title")
    if p.meta_desc:
        score += 20
    else:
        issues.append("Missing meta description")
    if len(p.h1) == 1:
        score += 15
    else:
        issues.append("Missing or multiple H1")
    if p.schema_types:
        score += 15
    else:
        issues.append("No structured data (JSON-LD)")
    # Title/description are returned (not just scored) so overview()
    # can detect duplicates across pages — the parser already had
    # them; they used to be discarded here (competitor study, 2026-11-30).
    # Same for the same-host link targets (resolved absolute), which
    # overview() uses for orphan detection.
    from urllib.parse import urljoin, urlparse
    host = urlparse(url).netloc
    internal = sorted({
        urljoin(url, href).split("#")[0]
        for href in p.links
        if href and not href.startswith(("mailto:", "tel:", "javascript:"))
        and urlparse(urljoin(url, href)).netloc == host
    })
    return {"url": url, "status": status, "score": score + 25,
            "issues": issues, "title": p.title,
            "description": p.meta_desc, "internal_links": internal}


def overview(base, max_urls=MAX_OVERVIEW_URLS):
    """Crawl a sample of the site's sitemap URLs and aggregate a
    site-wide Health Score plus the top recurring issues."""
    base = _with_scheme(base).rstrip("/")
    all_urls = collect_sitemap_urls(base)
    if not all_urls:
        return {"site": base, "error": "no sitemap found — cannot run "
                "an overview. Add a sitemap first."}
    sampled = sample_urls(all_urls, max_urls)
    pages = [check_page(u) for u in sampled]
    health = round(sum(p["score"] for p in pages) / len(pages)) if pages else 0
    counts = {}
    for p in pages:
        for issue in p["issues"]:
            counts[issue] = counts.get(issue, 0) + 1
    # Cross-page duplicates: the same title or meta description on
    # several pages is one of the most common site-wide defects, and
    # it is invisible to every per-page check (competitor study).
    from collections import Counter
    title_counts = Counter(p.get("title") for p in pages if p.get("title"))
    desc_counts = Counter(p.get("description") for p in pages
                          if p.get("description"))
    dup_titles = [{"title": t, "count": n} for t, n in
                  sorted(title_counts.items(), key=lambda kv: -kv[1])
                  if n > 1]
    dup_descs = [{"description": d, "count": n} for d, n in
                 sorted(desc_counts.items(), key=lambda kv: -kv[1])
                 if n > 1]
    if dup_titles:
        counts["Duplicate title tag across pages"] = sum(
            d["count"] for d in dup_titles)
    if dup_descs:
        counts["Duplicate meta description across pages"] = sum(
            d["count"] for d in dup_descs)
    # Orphan pages (competitor study): a sampled page that no OTHER
    # sampled page links to is reachable only via the sitemap — the
    # classic orphan pattern crawlers like SiteOne/SEOnaut report.
    # The base page itself is exempt (it is the entry point).
    def _norm(u):
        return u.rstrip("/")
    sampled = {_norm(p["url"]) for p in pages}
    inbound = {_norm(t) for p in pages
               for t in p.get("internal_links", [])
               if _norm(t) in sampled and _norm(t) != _norm(p["url"])}
    orphans = sorted(u for u in sampled
                     if u not in inbound and u != _norm(base))
    if orphans:
        counts["Orphan page (no inbound internal links)"] = len(orphans)
    top_issues = [{"issue": issue, "count": n,
                   "pages": f"{n}/{len(pages)}"}
                  for issue, n in sorted(counts.items(),
                                         key=lambda kv: (-kv[1], kv[0]))]
    return {"site": base, "health_score": health,
            "urls_found": len(all_urls), "pages_checked": len(pages),
            "issues": top_issues, "pages": pages,
            "duplicate_titles": dup_titles[:5],
            "duplicate_descriptions": dup_descs[:5],
            "orphan_pages": orphans}


def print_overview(r):
    if "error" in r:
        print(f"✗ {r['site']}: {r['error']}")
        return
    print(f"\n🔍 BotView site overview — {r['site']}")
    print(f"   Site Health Score: {r['health_score']}/100 "
          f"({r['pages_checked']} pages checked of {r['urls_found']} in sitemap)\n")
    if r["issues"]:
        print("  Top recurring issues:")
        for i in r["issues"]:
            print(f"    {i['count']:>3} pages  {i['issue']}")
    else:
        print("  No recurring issues — every sampled page passed all checks.")
    for d in r.get("duplicate_titles", []):
        print(f"  Duplicate title ×{d['count']}: “{d['title'][:70]}”")
    for d in r.get("duplicate_descriptions", []):
        print(f"  Duplicate description ×{d['count']}: "
              f"“{d['description'][:70]}”")
    for u in r.get("orphan_pages", [])[:10]:
        print(f"  Orphan page (no inbound internal links): {u}")
    worst = sorted(r["pages"], key=lambda p: p["score"])[:5]
    if worst and worst[0]["score"] < 100:
        print("\n  Lowest-scoring pages:")
        for p in worst:
            print(f"    {p['score']:>3}/100  {p['url']}")
            for issue in p["issues"]:
                print(f"             - {issue}")
    print()


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("audit", "view", "generate", "overview"):
        print(__doc__)
        sys.exit(1)
    cmd, target = sys.argv[1], sys.argv[2]
    if cmd == "audit":
        r = audit(target)
        if "--json" in sys.argv:
            print(json.dumps(r, indent=2))
        else:
            print_report(r)
    elif cmd == "view":
        view(target)
    elif cmd == "overview":
        max_urls = MAX_OVERVIEW_URLS
        if "--max-urls" in sys.argv:
            try:
                max_urls = int(sys.argv[sys.argv.index("--max-urls") + 1])
            except (ValueError, IndexError):
                pass
        r = overview(target, max_urls=max_urls)
        if "--json" in sys.argv:
            print(json.dumps(r, indent=2))
        else:
            print_overview(r)
    else:
        generate(target)
