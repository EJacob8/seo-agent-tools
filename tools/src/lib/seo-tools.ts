/**
 * SEO checker tools engine — live URL analysis for the clickable SEO
 * tools on frinjo.me (technical, schema, sitemap, on-page, meta tags,
 * robots.txt, AI readiness, images, headings, readability, SERP preview,
 * security headers and more).
 *
 * Every analyzer fetches the target page server-side and runs real checks
 * on the returned HTML / headers. Fetches are SSRF-guarded: only http and
 * https, and localhost / private / reserved hosts are rejected both as
 * literal hostnames and after DNS resolution, on every redirect hop.
 */

import { lookup } from "node:dns/promises";
import net from "node:net";
import { constants as zlibConstants, createGunzip } from "node:zlib";

export type SeoToolId =
  | "technical"
  | "schema"
  | "sitemap"
  | "onpage"
  | "metatags"
  | "robots"
  | "ai-readiness"
  | "images"
  | "local"
  | "backlinks"
  | "competitor"
  | "internal"
  | "brief"
  | "headings"
  | "readability"
  | "serp-preview"
  | "security-headers"
  | "hreflang"
  | "keyword-traffic";

export const SEO_TOOL_IDS: SeoToolId[] = [
  "technical",
  "schema",
  "sitemap",
  "onpage",
  "metatags",
  "robots",
  "ai-readiness",
  "images",
  "local",
  "backlinks",
  "competitor",
  "internal",
  "brief",
  "headings",
  "readability",
  "serp-preview",
  "security-headers",
  "hreflang",
  "keyword-traffic",
];

export type SeoCheckStatus = "pass" | "warn" | "fail";

export interface SeoCheck {
  label: string;
  status: SeoCheckStatus;
  detail: string;
}

export interface SeoResultItem {
  label: string;
  value: string;
  status?: SeoCheckStatus;
}

export interface SeoToolResult {
  tool: SeoToolId;
  url: string;
  finalUrl: string;
  fetchedAt: string;
  score: number;
  checks: SeoCheck[];
  summary: string;
  items?: SeoResultItem[];
  rawText?: string;
  compare?: {
    aLabel: string;
    bLabel: string;
    scoreA: number;
    scoreB: number;
    rows: { label: string; a: string; b: string }[];
  };
  error?: string;
}

const UA =
  "Mozilla/5.0 (compatible; FrinjoSeoChecker/1.0; +https://frinjo.me/seo)";
const TIMEOUT_MS = 10_000;
const MAX_BODY = 2 * 1024 * 1024;

/* ---------------- SSRF protection ---------------- */

/** Parses a valid IPv6 literal (with optional zone ID or embedded dotted-quad IPv4) into 16 bytes. */
function parseIPv6Bytes(ip: string): Uint8Array | null {
  const withoutZone = ip.split("%")[0].toLowerCase();
  const parts = withoutZone.split("::");
  if (parts.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const octets = tok.split(".").map(Number);
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const head = parseGroups(parts[0]);
  const tail = parts.length === 2 ? parseGroups(parts[1]) : [];
  if (!head || !tail) return null;

  const missing = 8 - (head.length + tail.length);
  if ((parts.length === 1 && missing !== 0) || (parts.length === 2 && missing < 1)) return null;

  const hextets = [...head, ...new Array<number>(missing).fill(0), ...tail];
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[i * 2] = (hextets[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = hextets[i] & 0xff;
  }
  return bytes;
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    const [a, b] = p;
    if (a === 0) return true; // 0.0.0.0/8 "this host"
    if (a === 10) return true; // private
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 192 && b === 0) return true; // 192.0.0.0/24 + 192.0.2.0/24 (TEST-NET-1)
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared space
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51) return true; // TEST-NET-2
    if (a === 203 && b === 0) return true; // TEST-NET-3 (203.0.113.0/24)
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const b = parseIPv6Bytes(ip);
    if (!b) return true;
    const isZeroPrefix96 =
      b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0 &&
      b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] === 0 &&
      b[8] === 0 && b[9] === 0 && b[10] === 0 && b[11] === 0;
    const v4Tail = `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
    // :: (unspecified) and ::1 (loopback)
    if (isZeroPrefix96 && b[12] === 0 && b[13] === 0 && b[14] === 0 && (b[15] === 0 || b[15] === 1)) return true;
    // IPv4-compatible ::/96 (e.g. ::127.0.0.1, ::7f00:1, ::10.0.0.1)
    if (isZeroPrefix96) return isPrivateIp(v4Tail);
    // IPv4-mapped ::ffff:0:0/96
    if (
      b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0 &&
      b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] === 0 &&
      b[8] === 0 && b[9] === 0 && b[10] === 0xff && b[11] === 0xff
    ) {
      return isPrivateIp(v4Tail);
    }
    // NAT64 well-known prefix 64:ff9b::/96 (RFC 6052)
    if (
      b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b &&
      b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] === 0 &&
      b[8] === 0 && b[9] === 0 && b[10] === 0 && b[11] === 0
    ) {
      return isPrivateIp(v4Tail);
    }
    // NAT64 local-use prefix 64:ff9b:1::/48 (RFC 8215)
    if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0x00 && b[5] === 0x01) {
      return true;
    }
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // link-local fe80::/10
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true; // site-local fec0::/10 (deprecated)
    if ((b[0] & 0xfe) === 0xfc) return true; // unique local fc00::/7
    if (b[0] === 0xff) return true; // multicast ff00::/8
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation 2001:db8::/32
    // Teredo 2001::/32 tunnels IPv4 (the server address is embedded in the
    // next 32 bits), so it is never a legitimate public web target.
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true;
    // Benchmarking 2001:2::/48
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x02 && b[4] === 0x00 && b[5] === 0x00) return true;
    // 6to4 2002::/16 embeds an IPv4 address in bits 16-48 (e.g.
    // 2002:7f00:0001:: embeds 127.0.0.1); block the whole special-use
    // range rather than only the embedded-private cases.
    if (b[0] === 0x20 && b[1] === 0x02) return true;
    // Discard-only 100::/64
    if (
      b[0] === 0x01 && b[1] === 0x00 && b[2] === 0x00 && b[3] === 0x00 &&
      b[4] === 0x00 && b[5] === 0x00 && b[6] === 0x00 && b[7] === 0x00
    ) {
      return true;
    }
    return false;
  }
  return true; // not a parseable IP — treat as unsafe when used as an IP
}

/** Returns an error message when the URL must not be fetched, else null. */
export async function assertSafeUrl(u: URL): Promise<string | null> {
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return "Only http:// and https:// URLs can be checked.";
  }
  const host = u.hostname.toLowerCase();
  if (!host) return "That URL has no host name.";
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home") ||
    host.endsWith(".lan") ||
    host.endsWith(".intranet")
  ) {
    return "Local and internal addresses can't be checked — enter a public website URL.";
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) {
    if (isPrivateIp(bare)) {
      return "Private, loopback and reserved IP addresses can't be checked.";
    }
    return null;
  }
  // Resolve and reject hostnames that point at private addresses.
  try {
    const records = await lookup(host, { all: true, verbatim: true });
    for (const r of records) {
      // 198.18.0.0/15 is the benchmarking range (RFC 2544): never a real
      // internal target, but fake-IP proxies map every public host into it.
      // Ignore it in DNS results only — a literal 198.18 IP stays blocked
      // by the isIP branch above, and all true private ranges still block.
      const benchmark =
        net.isIPv4(r.address) && (r.address.startsWith("198.18.") || r.address.startsWith("198.19."));
      if (isPrivateIp(r.address) && !benchmark) {
        return "That host resolves to a private IP address, so it can't be checked.";
      }
    }
  } catch {
    // DNS failure will surface as a fetch error below.
  }
  return null;
}

export class SeoFetchError extends Error {}

export interface FetchResult {
  status: number;
  headers: Headers;
  body: string;
  finalUrl: string;
  ms: number;
  redirects: number;
  /** With `measureOnly`, the body bytes read off the wire (see fetchSafe). */
  bytes?: number;
}

interface FetchSafeOptions {
  /**
   * Count the body's bytes instead of decoding it, stopping once more than
   * `maxBody` bytes have arrived; `body` is left empty. A response that
   * declares a positive Content-Length is not read at all. Used to weigh
   * image files without keeping them (#203).
   */
  measureOnly?: boolean;
}

/** True when `bytes` start with the gzip magic number (1f 8b). */
function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Decompress a gzip file to bytes, stopping at `maxBytes`. A truncated
 * stream (the compressed body was capped) yields what it has; a corrupt
 * one throws.
 */
async function gunzipBytes(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const gunzip = createGunzip({ finishFlush: zlibConstants.Z_SYNC_FLUSH });
  gunzip.end(data);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of gunzip) {
    const bytes = chunk as Uint8Array;
    chunks.push(bytes);
    total += bytes.length;
    if (total > maxBytes) {
      gunzip.destroy();
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/** The `charset` parameter of a Content-Type header value, if it declares one. */
function charsetFromContentType(contentType: string | null | undefined): string | null {
  const m = (contentType ?? "").match(/;\s*charset\s*=\s*("[^"]*"|'[^']*'|[^;\s]+)/i);
  if (!m) return null;
  const label = m[1].replace(/^["']|["']$/g, "").trim();
  return label || null;
}

/**
 * Charset declared in the markup itself, sniffed from the first 1024
 * bytes the way browsers prescan: a `<meta charset>` or
 * `<meta http-equiv="Content-Type">` (first one that declares a charset
 * wins; commented-out or non-rendered metas do not count), or an XML
 * declaration's `encoding` for sitemaps. The prescan decodes as
 * windows-1252, which maps bytes 1:1 enough that the ASCII syntax of the
 * declaration itself reads correctly whatever the real charset is.
 */
function sniffDeclaredCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 1024));
  const xml = head.match(/^\s*<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i);
  if (xml) return xml[1].trim() || null;
  for (const tag of allTags(stripNonRenderedBlocks(head), "meta")) {
    const attrs = tagAttributes(tag);
    const charset = (attrs.get("charset") ?? "").trim();
    if (charset) return charset;
    if ((attrs.get("http-equiv") ?? "").trim().toLowerCase() === "content-type") {
      const declared = charsetFromContentType(attrs.get("content") ?? "");
      if (declared) return declared;
    }
  }
  return null;
}

/**
 * Decode a fetched body with its declared charset instead of assuming
 * UTF-8 (#216): a byte-order mark wins first, then the Content-Type
 * charset, then a charset sniffed from the markup, then UTF-8. A label
 * TextDecoder does not know is skipped, not fatal, so a bogus header
 * charset still lets a valid `<meta charset>` apply. Labels follow the
 * WHATWG encoding standard via TextDecoder, so `iso-8859-1` decodes as
 * windows-1252 (smart quotes and all), as in browsers. A `<meta>`
 * declaring utf-16 is read as utf-8, also as in browsers: the
 * declaration itself was ASCII-compatible, so the bytes cannot be
 * utf-16.
 */
export function decodeBodyBytes(bytes: Uint8Array, contentType?: string | null): string {
  const bomLabel =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? "utf-8"
      : bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff
          ? "utf-16be"
          : null;
  if (bomLabel) return new TextDecoder(bomLabel).decode(bytes);
  const fromHeader = charsetFromContentType(contentType);
  const fromMarkup = sniffDeclaredCharset(bytes);
  const candidates = [
    fromHeader,
    fromMarkup && /^utf-16/i.test(fromMarkup) ? "utf-8" : fromMarkup,
  ];
  for (const label of candidates) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Unknown encoding label: try the next source, then UTF-8.
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Fetch with manual redirect following; every hop is SSRF-checked.
 *
 * A body that is a gzip file (a `sitemap.xml.gz` served as is, detected by
 * its magic bytes rather than the URL) is decompressed before it is returned.
 * HTTP `Content-Encoding: gzip` is already undone by `fetch` itself.
 */
export async function fetchSafe(input: string, maxBody = MAX_BODY, opts: FetchSafeOptions = {}): Promise<FetchResult> {
  let current = input;
  let redirects = 0;
  const start = Date.now();
  for (;;) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      throw new SeoFetchError("That doesn't look like a valid URL.");
    }
    const err = await assertSafeUrl(u);
    if (err) throw new SeoFetchError(err);
    let res: Response;
    try {
      res = await fetch(current, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/xml,text/plain,*/*",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new SeoFetchError(
        `Could not fetch ${current} — the site is unreachable or took longer than ${TIMEOUT_MS / 1000}s to respond.`,
      );
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (loc && redirects < 5) {
        current = new URL(loc, current).toString();
        redirects++;
        continue;
      }
    }
    if (opts.measureOnly) {
      let bytes = 0;
      try {
        if (res.body && !(Number(res.headers.get("content-length")) > 0)) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.length;
            if (bytes > maxBody) {
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        } else {
          await res.body?.cancel().catch(() => undefined);
        }
      } catch {
        // keep the count so far
      }
      return { status: res.status, headers: res.headers, body: "", bytes, finalUrl: current, ms: Date.now() - start, redirects };
    }
    let body = "";
    // Buffer the raw bytes (capped at maxBody) and decode once at the
    // end: the charset may be declared in the Content-Type header or in
    // a <meta> tag inside the body itself, and neither can be honoured
    // by streaming the bytes through a UTF-8 decoder as they arrive
    // (#216).
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let gzipped = false;
    try {
      if (res.body) {
        const reader = res.body.getReader();
        let first = true;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (first) {
            first = false;
            gzipped = isGzip(value);
          }
          chunks.push(value);
          totalBytes += value.length;
          if (totalBytes > maxBody) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      } else {
        chunks.push(new Uint8Array(await res.arrayBuffer()));
      }
    } catch {
      // keep whatever partial body arrived
    }
    try {
      const raw = Buffer.concat(chunks).subarray(0, maxBody);
      const bytes = gzipped ? await gunzipBytes(raw, maxBody) : raw;
      body = decodeBodyBytes(bytes, res.headers.get("content-type")).slice(0, maxBody);
    } catch {
      // A corrupt gzip body decodes to no content, as before.
      body = "";
    }
    return { status: res.status, headers: res.headers, body, finalUrl: current, ms: Date.now() - start, redirects };
  }
}

/** fetchSafe that never throws — returns null on any failure. */
async function fetchSafeOrNull(
  input: string,
  maxBody = MAX_BODY,
  opts: FetchSafeOptions = {},
): Promise<FetchResult | null> {
  try {
    return await fetchSafe(input, maxBody, opts);
  } catch {
    return null;
  }
}

export function normalizeUrl(input: string): string | null {
  let u = input.trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try {
    const parsed = new URL(u);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    // A URL with user:password@ is refused, never fetched or returned:
    // fetch() won't take one, and the password used to be echoed back in
    // the result's url and finalUrl (#218).
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Whether the input, read the way normalizeUrl() reads it, carries a username or password. */
export function urlHasCredentials(input: string): boolean {
  let u = input.trim();
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try {
    const parsed = new URL(u);
    return parsed.username !== "" || parsed.password !== "";
  } catch {
    return /^\s*(?:https?:\/\/)?[^\/?#\s]*@/i.test(input);
  }
}

/**
 * The input with any `user:password@` removed, so an error result can name
 * the URL without repeating the password. Everything else is kept as typed.
 */
export function withoutCredentials(input: string): string {
  return input.replace(/^(\s*(?:[a-z][a-z0-9+.-]*:\/\/)?)[^\/?#\s]*@/i, "$1");
}

const CREDENTIALS_ERROR =
  "Remove the username and password from the URL — this checker only audits public pages, and credentials in a URL are never sent.";

/* ---------------- tiny HTML helpers (no dependencies) ---------------- */

// Attribute text for one tag. A `>` inside a single- or double-quoted
// attribute value is data, not the end of the tag, so quoted values are
// consumed whole instead of stopping the scan at the first `>`.
const TAG_ATTRS = String.raw`(?:[^>"']+|"[^"]*"|'[^']*')*`;

function stripTags(s: string): string {
  // Decode entities in a single pass (#213): chained replaces decoded
  // &amp; first, so the literal text "&amp;lt;" collapsed to "<" instead
  // of "&lt;", and named/numeric entities such as &rsquo; or &#8217;
  // were left raw in titles, headings and word counts.
  return decodeHtmlEntities(s.replace(/<(?:[^>"']+|"[^"]*"|'[^']*')*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

// Same non-rendered blocks as the headings and readability helpers: comments,
// script, style, noscript, inert <template> content and SVG labels.
function visibleText(html: string): string {
  return stripTags(stripNonRenderedBlocks(html));
}

function attr(tag: string, name: string): string | null {
  // Exact attribute names only: require whitespace before the name so
  // data-src/data-alt/data-href are not read as src/alt/href (a hyphen is
  // a non-word character, so \b would match inside data-* names). Asking
  // for "data-src" itself still works — the full name follows whitespace.
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

// A tag name must end at whitespace, "/" or ">": a hyphen is a non-word
// character, so \b would let custom elements such as <meta-x>, <img-foo>
// and <h1-x> match the meta/img/heading scans (#221).
function allTags(html: string, name: string): string[] {
  return html.match(new RegExp(`<${name}(?=[\\s/>])${TAG_ATTRS}>`, "gi")) ?? [];
}

function tagContents(html: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}(?=[\\s/>])${TAG_ATTRS}>([\\s\\S]*?)</${name}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.push(stripTags(m[1]));
  return out;
}

function getTitle(html: string): string | null {
  const t = tagContents(stripNonRenderedBlocks(html), "title")[0];
  return t ? t : null;
}

function getMeta(html: string, key: string, byProperty = false): string | null {
  for (const tag of allTags(stripNonRenderedBlocks(html), "meta")) {
    const k = byProperty ? attr(tag, "property") : attr(tag, "name");
    if (k && k.toLowerCase() === key.toLowerCase()) return attr(tag, "content");
  }
  return null;
}

// Robots metas a page can be deindexed with: the generic one and the
// crawler-specific ones for the engines this tool reports on.
const ROBOTS_META_NAMES: { name: string; engine: string }[] = [
  { name: "robots", engine: "search engines" },
  { name: "googlebot", engine: "Google" },
  { name: "bingbot", engine: "Bing" },
];

interface RobotsMetaDirective {
  name: string;
  engine: string;
  content: string;
  noindex: boolean;
}

/**
 * The robots, googlebot and bingbot metas the page declares, each marked
 * `noindex` when its content carries `noindex` or `none` (which means
 * noindex, nofollow). Only the generic robots meta used to be read, and only
 * for "noindex", so `content="none"` and `<meta name="googlebot"
 * content="noindex">` were reported as indexable (#228).
 */
function robotsMetaDirectives(html: string): RobotsMetaDirective[] {
  const found: RobotsMetaDirective[] = [];
  for (const { name, engine } of ROBOTS_META_NAMES) {
    const content = getMeta(html, name);
    if (content === null) continue;
    const tokens = content.toLowerCase().split(/[\s,]+/);
    found.push({ name, engine, content, noindex: tokens.includes("noindex") || tokens.includes("none") });
  }
  return found;
}

/** "Robots meta: “none” (noindex, nofollow) — this page asks search engines NOT to index it." */
function noindexDetail(d: RobotsMetaDirective): string {
  const label = d.name === "robots" ? "Robots meta" : `${d.name} meta`;
  const none = d.content.toLowerCase().split(/[\s,]+/).includes("none") ? " (“none” means noindex, nofollow)" : "";
  return `${label}: “${d.content}”${none} — this page asks ${d.engine} NOT to index it.`;
}

/**
 * The character encoding the page declares in its markup: `<meta charset>`
 * first, else `<meta http-equiv="Content-Type" content="…; charset=…">`.
 * Both checkers asked getMeta() for `name="content-type"`, which the standard
 * http-equiv form never has, and scanned raw HTML for `<meta charset>`, so a
 * commented-out tag counted (#223). Comments and other non-rendered blocks
 * are skipped here.
 */
function declaredCharset(html: string): { charset: string; via: "meta charset" | "http-equiv" } | null {
  const metas = allTags(stripNonRenderedBlocks(html), "meta").map(tagAttributes);
  const charsetTag = metas.find((a) => (a.get("charset") ?? "").trim() !== "");
  if (charsetTag) return { charset: (charsetTag.get("charset") ?? "").trim(), via: "meta charset" };
  for (const a of metas) {
    if ((a.get("http-equiv") ?? "").trim().toLowerCase() !== "content-type") continue;
    const m = (a.get("content") ?? "").match(/charset\s*=\s*["']?([^\s;"']+)/i);
    if (m) return { charset: m[1], via: "http-equiv" };
  }
  return null;
}

/**
 * A tag's attributes by lowercase name, read one attribute at a time so text
 * inside a quoted value is never taken for another attribute: attr() would
 * read the `charset=UTF-8"` inside `content="text/html; charset=UTF-8"` as a
 * charset attribute. The first occurrence of a name wins, as in HTML.
 */
function tagAttributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  const body = tag.replace(/^<[^\s>\/]+/, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(/([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = m[1].toLowerCase();
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/**
 * Every canonical href declared on the page, in document order, with
 * empty/whitespace-only hrefs dropped: an empty canonical is not a
 * canonical, and letting the first (empty) tag win hides a valid one
 * declared after it. Duplicates are kept so callers can count tags;
 * use a Set for the distinct values.
 */
function getCanonicals(html: string): string[] {
  const hrefs: string[] = [];
  for (const tag of allTags(stripNonRenderedBlocks(html), "link")) {
    const rel = attr(tag, "rel");
    if (rel && rel.toLowerCase().split(/\s+/).includes("canonical")) {
      const href = attr(tag, "href")?.trim();
      if (href) hrefs.push(href);
    }
  }
  return hrefs;
}

function getCanonical(html: string): string | null {
  return getCanonicals(html)[0] ?? null;
}

/**
 * The favicon href: the first rendered `<link>` whose rel has the token
 * `icon` (which covers `shortcut icon`) and a non-empty href. A substring
 * test let `mask-icon` (Safari's monochrome pinned-tab SVG) or
 * `apple-touch-icon` alone stand in for a favicon, and the raw-HTML scan
 * counted a commented-out or `<template>` link (#222).
 */
function getFavicon(html: string): string | null {
  for (const tag of allTags(stripNonRenderedBlocks(html), "link")) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const href = (attr(tag, "href") ?? "").trim();
    if (rel.includes("icon") && href) return href;
  }
  return null;
}

export interface ImgInfo {
  src: string;
  alt: string | null;
  format: string;
  lazy: boolean;
  hasDims: boolean;
}

function imageFormatOf(url: string): string {
  const clean = url.split(/[?#]/)[0];
  const ext = clean.includes(".") ? clean.slice(clean.lastIndexOf(".") + 1).toLowerCase() : "";
  return ["jpg", "jpeg", "png", "webp", "avif", "svg", "gif", "bmp", "ico"].includes(ext)
    ? ext
    : "unknown";
}

/** Commas inside URL tokens are data (CDN transforms, data URIs). */
function srcsetParts(srcset: string): string[] {
  const parts: string[] = [];
  let i = 0;
  while (i < srcset.length) {
    while (i < srcset.length && /[\s,]/.test(srcset[i])) i++;
    const start = i;
    while (i < srcset.length && !/\s/.test(srcset[i])) i++;
    if (start === i) break;

    // A trailing comma ends a descriptorless candidate. Otherwise
    // include the descriptor up to the next comma.
    if (srcset[i - 1] === ",") {
      let end = i;
      while (srcset[end - 1] === ",") end--;
      parts.push(srcset.slice(start, end));
    } else {
      while (i < srcset.length && srcset[i] !== ",") i++;
      parts.push(srcset.slice(start, i));
    }
  }
  return parts;
}

/** Candidate URLs from a srcset attribute, in document order. */
function srcsetCandidates(srcset: string | null): string[] {
  if (!srcset) return [];
  const out: string[] = [];
  for (const part of srcsetParts(srcset)) {
    const url = part.trim().split(/\s+/)[0];
    if (url) out.push(url);
  }
  return out;
}

/**
 * The largest srcset candidate (by w/x descriptor), or the first when no
 * descriptor is present. This is the URL sampled for reachability/weight
 * when an <img> has no src of its own.
 */
function bestSrcsetCandidate(srcset: string | null): string | null {
  if (!srcset) return null;
  let best: string | null = null;
  let bestWeight = -1;
  for (const part of srcsetParts(srcset)) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const descriptor = tokens[1] ? tokens[1].match(/^(\d+(?:\.\d+)?)(?:w|x)$/i) : null;
    const weight = descriptor ? Number(descriptor[1]) : 0;
    if (weight > bestWeight) {
      best = tokens[0];
      bestWeight = weight;
    }
  }
  return best;
}

export function collectImages(html: string, base: string): ImgInfo[] {
  const out: ImgInfo[] = [];
  // Walk <picture> blocks and standalone <img> tags in document order so a
  // picture's <source> candidates are credited to the <img> inside it,
  // while alt/dimensions/lazy keep reading from that <img> as before.
  const re = /<picture(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>[\s\S]*?<\/picture>|<img(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/gi;
  const renderedHtml = stripNonRenderedBlocks(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(renderedHtml))) {
    const block = m[0];
    const isPicture = /^<picture(?=[\s/>])/i.test(block);
    const tag = isPicture ? allTags(block, "img")[0] : block;
    if (!tag) continue;
    const sourceTags = isPicture ? allTags(block, "source") : [];
    const imgSrcset = attr(tag, "srcset");
    const sourceCandidates: string[] = [];
    const typeFormats: string[] = [];
    for (const sourceTag of sourceTags) {
      for (const candidate of srcsetCandidates(attr(sourceTag, "srcset"))) {
        sourceCandidates.push(candidate);
      }
      const sourceSrc = attr(sourceTag, "src");
      if (sourceSrc) sourceCandidates.push(sourceSrc);
      const type = (attr(sourceTag, "type") ?? "").toLowerCase();
      if (type === "image/webp") typeFormats.push("webp");
      else if (type === "image/avif") typeFormats.push("avif");
    }
    // An empty/missing src must never resolve to the page URL itself:
    // fall back to a srcset candidate, and leave src empty when the
    // markup offers no fetchable URL at all.
    const rawSrc =
      attr(tag, "src") ||
      attr(tag, "data-src") ||
      bestSrcsetCandidate(imgSrcset) ||
      sourceCandidates[0] ||
      "";
    let src = rawSrc;
    if (rawSrc) {
      try {
        src = new URL(rawSrc, base).toString();
      } catch {
        // keep raw
      }
    }
    const offered = [rawSrc, ...srcsetCandidates(imgSrcset), ...sourceCandidates];
    const offeredFormats = offered.map(imageFormatOf);
    // If any offered candidate (or a <source type>) is WebP/AVIF, modern
    // browsers get a modern format even when the fallback <img src> is a
    // legacy JPEG/PNG. Plain <img src> pages score exactly as before.
    const modern =
      typeFormats[0] ?? offeredFormats.find((f) => f === "webp" || f === "avif");
    let format = imageFormatOf(src);
    if (modern) format = modern;
    else if (format === "unknown") {
      format = offeredFormats.find((f) => f !== "unknown") ?? "unknown";
    }
    out.push({
      src,
      alt: attr(tag, "alt"),
      format,
      lazy: (attr(tag, "loading") ?? "").toLowerCase() === "lazy",
      hasDims: attr(tag, "width") !== null && attr(tag, "height") !== null,
    });
  }
  return out;
}

function countLinks(html: string, finalUrl: string): { internal: number; external: number } {
  let internal = 0;
  let external = 0;
  const origin = new URL(finalUrl).origin;
  for (const tag of allTags(stripNonRenderedBlocks(html), "a")) {
    const href = attr(tag, "href");
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
    try {
      const u = new URL(href, finalUrl);
      if (u.origin === origin) internal++;
      else if (/^https?:$/.test(u.protocol)) external++;
    } catch {
      // ignore malformed hrefs
    }
  }
  return { internal, external };
}

/* ---------------- check plumbing ---------------- */

interface WCheck extends SeoCheck {
  weight: number;
  earned: number;
}

function mk(label: string, status: SeoCheckStatus, detail: string, weight = 1): WCheck {
  return { label, status, detail, weight, earned: status === "pass" ? 1 : status === "warn" ? 0.5 : 0 };
}

function finish(
  tool: SeoToolId,
  url: string,
  page: FetchResult,
  checks: WCheck[],
  summary: string,
  extra?: Partial<SeoToolResult>,
): SeoToolResult {
  const max = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + c.weight * c.earned, 0);
  return {
    tool,
    url,
    finalUrl: page.finalUrl,
    fetchedAt: new Date().toISOString(),
    score: max ? Math.round((got / max) * 100) : 0,
    checks: checks.map(({ label, status, detail }) => ({ label, status, detail })),
    summary,
    ...extra,
  };
}

function failCount(checks: WCheck[]): number {
  return checks.filter((c) => c.status === "fail").length;
}

/* ---------------- robots.txt parsing ---------------- */

export interface RobotsGroup {
  agents: string[];
  disallow: string[];
  allow: string[];
}

export interface RobotsParsed {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/** RFC 9309 §2.5: crawlers MUST process at least 500 KiB of robots.txt. */
export const ROBOTS_MAX_BYTES = 500 * 1024;

export function parseRobotsFull(text: string): RobotsParsed {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  // A UTF-8 BOM (common from Windows editors) would otherwise make
  // the first key "\ufeffuser-agent" and silently drop the first
  // group. Strip it up front, before the byte cap, mirroring
  // BotView's parse_robots().
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // RFC 9309 §2.5: content past the 500 KiB cap is ignored. Slice by bytes
  // (not code units) so a multi-byte character split by the cap is dropped
  // by the decoder instead of corrupting the parse.
  const bytes = new TextEncoder().encode(text);
  const capped =
    bytes.length > ROBOTS_MAX_BYTES
      ? new TextDecoder().decode(bytes.subarray(0, ROBOTS_MAX_BYTES))
      : text;
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of capped.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    if (k === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallow: [], allow: [] };
        groups.push(current);
      }
      current.agents.push(v);
      lastWasAgent = true;
    } else if (k === "sitemap") {
      sitemaps.push(v);
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
      if (!current) continue;
      if (k === "disallow") current.disallow.push(v);
      if (k === "allow") current.allow.push(v);
    }
  }
  return { groups, sitemaps };
}

/**
 * Convert a robots.txt path pattern to a RegExp (RFC 9309 §2.2.3).
 * `*` matches 0 or more of any character; a trailing `$` anchors the match
 * at the end of the path; anything else matches literally. The match is
 * anchored at the start of the path but is a prefix match unless `$` is
 * present — exactly like the old literal `startsWith` behaviour for plain
 * patterns such as `/foo`. Returns null for an empty pattern (no rule).
 */
function robotsPatternToRegExp(pattern: string): RegExp | null {
  if (!pattern) return null;
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  let src = "^";
  for (const ch of body) {
    if (ch === "*") src += ".*";
    else if ("\\^$.|+?()[]{}".includes(ch)) src += "\\" + ch;
    else src += ch;
  }
  if (anchored) src += "$";
  return new RegExp(src);
}

/**
 * Length of `pattern` (in octets) if it matches `path`, else -1.
 * Specificity (RFC 9309 §2.2.2) is the length of the matching pattern:
 * the most specific match is the one with the most octets.
 */
function robotsPatternMatchLen(pattern: string, path: string): number {
  const re = robotsPatternToRegExp(pattern);
  if (!re) return -1;
  return re.test(path) ? pattern.length : -1;
}

/**
 * Is `path` blocked for `agent`? RFC 9309 §2.2.1–§2.2.2:
 * - All groups matching the agent are merged; the `*` group applies only
 *   when no group matches the agent.
 * - Longest (most-octet) match wins; Allow beats Disallow on ties.
 * - `/robots.txt` itself is implicitly allowed.
 * - No matching rule (or no group at all) means allowed.
 */
export function robotsBlocks(parsed: RobotsParsed, agent: string, path: string): boolean {
  if (path === "/robots.txt") return false;
  const a = agent.toLowerCase();
  const exact = parsed.groups.filter((g) => g.agents.some((x) => x.toLowerCase() === a));
  const groups =
    exact.length > 0 ? exact : parsed.groups.filter((g) => g.agents.includes("*"));
  if (groups.length === 0) return false;
  let bestLen = -1;
  let blocked = false;
  for (const g of groups) {
    for (const d of g.disallow) {
      const len = robotsPatternMatchLen(d, path);
      if (len >= 0 && len > bestLen) {
        bestLen = len;
        blocked = true;
      }
    }
    for (const al of g.allow) {
      const len = robotsPatternMatchLen(al, path);
      if (len >= 0 && len >= bestLen) {
        bestLen = len;
        blocked = false;
      }
    }
  }
  return blocked;
}

// AI crawlers split by purpose (2026-11-30 competitor study): SEARCH
// bots fetch pages to answer and cite in AI search — blocking them
// removes the site from AI answers. TRAINING bots collect model
// training data — blocking them is a legitimate choice that does not
// affect citations. Anthropic retired Claude-Web; the current search
// crawlers are OAI-SearchBot and Claude-SearchBot.
export const AI_SEARCH_BOTS = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "PerplexityBot"];
export const AI_TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot", "Bytespider", "Meta-ExternalAgent"];
export const AI_CRAWLERS = [...AI_SEARCH_BOTS, ...AI_TRAINING_BOTS];

/* ---------------- 1. Technical SEO ---------------- */

async function analyzeTechnical(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const final = new URL(page.finalUrl);
  const checks: WCheck[] = [];
  checks.push(
    mk(
      "HTTP status",
      page.status === 200 ? "pass" : page.status < 400 ? "warn" : "fail",
      `Server returned ${page.status} for the final URL.`,
      2,
    ),
  );
  checks.push(
    mk(
      "HTTPS",
      final.protocol === "https:" ? "pass" : "fail",
      final.protocol === "https:" ? "Final URL is served over HTTPS." : `Final URL uses ${final.protocol} — not secure.`,
      2,
    ),
  );
  checks.push(
    mk(
      "Redirects",
      page.redirects === 0 ? "pass" : page.redirects <= 2 ? "warn" : "fail",
      page.redirects === 0
        ? "The URL responds directly, with no redirect chain."
        : `The URL redirects ${page.redirects} time${page.redirects === 1 ? "" : "s"} before the final page.`,
    ),
  );
  checks.push(
    mk(
      "Response time",
      page.ms < 800 ? "pass" : page.ms < 2000 ? "warn" : "fail",
      `Server responded in ${page.ms.toLocaleString()} ms (time to full HTML download).`,
    ),
  );
  const kb = Math.round(page.body.length / 1024);
  checks.push(
    mk(
      "HTML size",
      page.body.length < 200 * 1024 ? "pass" : page.body.length < 500 * 1024 ? "warn" : "fail",
      `The HTML document is ${kb.toLocaleString()} KB before compression.`,
    ),
  );
  const title = getTitle(html);
  checks.push(mk("Title tag", title ? "pass" : "fail", title ? `Title found: “${title}”` : "No <title> tag found.", 2));
  const desc = getMeta(html, "description");
  checks.push(
    mk("Meta description", desc ? "pass" : "fail", desc ? "A meta description is present." : "No meta description found.", 2),
  );
  const canonicals = getCanonicals(html);
  const distinctCanonicals = [...new Set(canonicals)];
  const canonical = distinctCanonicals[0] ?? null;
  checks.push(
    mk(
      "Canonical URL",
      canonical && distinctCanonicals.length === 1 ? "pass" : "warn",
      !canonical
        ? "No canonical link tag — search engines will guess the preferred URL."
        : distinctCanonicals.length > 1
          ? `${canonicals.length} canonical link tags declare ${distinctCanonicals.length} different URLs (${distinctCanonicals.join(", ")}) — search engines may ignore conflicting canonicals entirely. Keep exactly one.`
          : `Canonical: ${canonical}`,
    ),
  );
  // Canonical target (competitor study): presence alone proves
  // nothing — a canonical pointing at a 404 or a noindexed page
  // silently discards this page's signals. Fetch and judge it.
  if (canonical) {
    // A canonical href is commonly relative ("/about") or
    // protocol-relative ("//example.com/about"): resolve it against the
    // fetched page URL before comparing or fetching it, or a perfectly
    // valid canonical is reported as unreachable.
    let canonicalUrl: string | null = null;
    try {
      canonicalUrl = new URL(canonical, page.finalUrl).toString();
    } catch {
      canonicalUrl = null;
    }
    const canonicalTarget = canonicalUrl ?? canonical;
    const canonNorm = canonicalTarget.replace(/\/$/, "");
    const selfNorm = page.finalUrl.replace(/\/$/, "");
    if (canonNorm === selfNorm) {
      checks.push(
        mk("Canonical target valid", "pass", "The canonical is self-referencing — this page declares itself the preferred version.", 2),
      );
    } else {
      const target = canonicalUrl ? await fetchSafeOrNull(canonicalUrl) : null;
      const targetNoindex = target
        ? robotsMetaDirectives(target.body).some((d) => d.noindex) ||
          /noindex/i.test(target.headers.get("x-robots-tag") ?? "")
        : false;
      checks.push(
        mk(
          "Canonical target valid",
          !target || target.status >= 400 ? "fail" : targetNoindex ? "fail" : "pass",
          !target
            ? `Canonical target ${canonicalTarget} could not be fetched — the canonical points at an unreachable page, so search engines will likely ignore it.`
            : target.status >= 400
              ? `Canonical target ${canonicalTarget} returns HTTP ${target.status} — canonicalizing to a broken page throws this page's signals away.`
              : targetNoindex
                ? `Canonical target ${canonicalTarget} is itself noindexed — the chain leads nowhere indexable.`
                : `Canonical target ${canonicalTarget} returns HTTP ${target.status} and is indexable.`,
          2,
        ),
      );
    }
  }
  // Resource count (competitor study): render-blocking weight is the
  // cheapest performance proxy available without a browser — count
  // the script / stylesheet / image requests the HTML declares.
  // Count via allTags()+attr(): a lazy quoted-attribute scan for src/rel
  // backtracks catastrophically on pages with many script tags.
  const resourceCount =
    allTags(html, "script").filter((t) => attr(t, "src") !== null).length +
    allTags(html, "link").filter((t) => (attr(t, "rel") ?? "").toLowerCase().includes("stylesheet")).length +
    allTags(html, "img").filter((t) => attr(t, "src") !== null).length;
  checks.push(
    mk(
      "Resource requests (HTML-declared)",
      resourceCount <= 50 ? "pass" : resourceCount <= 100 ? "warn" : "fail",
      `${resourceCount} script/stylesheet/image request(s) declared in the HTML. Every request is a round-trip before first paint settles; heavily-built pages routinely declare 100+.`,
      1,
    ),
  );
  const robotsMeta = (getMeta(html, "robots") ?? "").toLowerCase();
  const noindexMetas = robotsMetaDirectives(html).filter((d) => d.noindex);
  checks.push(
    mk(
      "Robots meta",
      noindexMetas.length > 0 ? "fail" : "pass",
      noindexMetas.length > 0
        ? noindexMetas.map(noindexDetail).join(" ")
        : robotsMeta
          ? `Robots meta: “${robotsMeta}”`
          : "No robots meta tag — the page is indexable by default.",
      2,
    ),
  );
  // X-Robots-Tag is the HTTP-header twin of the robots meta tag and
  // overrides it; a header set by a CDN/host can noindex a page whose
  // HTML looks perfectly indexable (competitor-study gap, 2026-11-30).
  const xRobots = (page.headers.get("x-robots-tag") ?? "").toLowerCase();
  checks.push(
    mk(
      "X-Robots-Tag header",
      /noindex/.test(xRobots) ? "fail" : /nofollow/.test(xRobots) ? "warn" : "pass",
      xRobots
        ? `X-Robots-Tag: “${xRobots}”${/noindex/.test(xRobots) ? " — the HTTP header tells search engines NOT to index this page, whatever the HTML says." : ""}`
        : "No X-Robots-Tag header — no header-level indexing restrictions.",
      2,
    ),
  );
  const h1s = tagContents(stripNonRenderedBlocks(html), "h1");
  checks.push(
    mk(
      "H1 heading",
      h1s.length === 1 ? "pass" : h1s.length === 0 ? "fail" : "warn",
      h1s.length === 0 ? "No H1 heading found." : h1s.length === 1 ? `Exactly one H1: “${h1s[0]}”` : `${h1s.length} H1 headings found — a page should have exactly one.`,
    ),
  );
  const viewport = getMeta(html, "viewport");
  checks.push(
    mk("Mobile viewport", viewport ? "pass" : "fail", viewport ? `Viewport: ${viewport}` : "No viewport meta tag — the page will render zoomed-out on phones."),
  );
  const charset = declaredCharset(html);
  checks.push(
    mk(
      "Character encoding",
      charset ? "pass" : "warn",
      !charset ? "No charset declaration found in the HTML." : charset.via === "meta charset" ? `Charset declared: ${charset.charset}` : `Charset declared via http-equiv: ${charset.charset}`,
    ),
  );
  const origin = final.origin;
  const [robotsRes, sitemapRes] = await Promise.all([
    fetchSafeOrNull(origin + "/robots.txt", 256 * 1024),
    fetchSafeOrNull(origin + "/sitemap.xml", 256 * 1024),
  ]);
  const robotsState = robotsAvailability(robotsRes);
  checks.push(
    mk(
      "robots.txt reachable",
      robotsState === "found" ? "pass" : robotsState === "absent" ? "warn" : "fail",
      robotsState === "found"
        ? `${origin}/robots.txt returns 200.`
        : robotsState === "absent"
          ? `${origin}/robots.txt returns ${robotsRes?.status} — no robots.txt, so everything may be crawled (RFC 9309).`
          : `${origin}/robots.txt could not be read (${robotsRes ? `HTTP ${robotsRes.status}` : "no response"}) — crawlers treat that as disallowing the whole site.`,
    ),
  );
  checks.push(
    mk(
      "sitemap.xml reachable",
      sitemapRes && sitemapRes.status === 200 ? "pass" : "warn",
      sitemapRes && sitemapRes.status === 200 ? `${origin}/sitemap.xml returns 200.` : `${origin}/sitemap.xml could not be fetched (status ${sitemapRes?.status ?? "error"}).`,
    ),
  );
  const fails = failCount(checks);
  return finish(
    "technical",
    url,
    page,
    checks,
    fails === 0
      ? "Technical foundations look solid — the page is reachable, secure, indexable and well-formed."
      : `${fails} technical problem${fails === 1 ? "" : "s"} found. Fix the red items first: they are the ones that block crawling and indexing.`,
  );
}

/* ---------------- 2. Schema / structured data ---------------- */

const REQUIRED_FIELDS: Record<string, string[]> = {
  Article: ["headline"],
  BlogPosting: ["headline"],
  NewsArticle: ["headline"],
  Organization: ["name"],
  LocalBusiness: ["name"],
  FAQPage: ["mainEntity"],
  Product: ["name", "offers"],
  BreadcrumbList: ["itemListElement"],
  WebSite: ["name"],
  Person: ["name"],
  Recipe: ["name"],
  Event: ["name", "startDate"],
  VideoObject: ["name", "thumbnailUrl", "uploadDate"],
  HowTo: ["name", "step"],
};

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (cur && typeof cur === "object") cur = (cur as Record<string, unknown>)[part];
    else return undefined;
  }
  return cur;
}

/**
 * Whether a required schema field carries no value: absent, null, false, a
 * blank string, or an empty array or object. Only undefined and "" used to
 * count, so `"headline": null` or `"offers": []` passed (#230).
 */
function isMissingSchemaValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

interface TypedSchemaNode {
  type: string;
  node: Record<string, unknown>;
}

// A script `type` is a MIME type: its essence is case-insensitive and it may
// carry parameters, so `Application/LD+JSON`, ` application/ld+json ` and
// `application/ld+json; charset=utf-8` are JSON-LD too (as in BotView). The
// attribute may also be unquoted.
function isJsonLdScript(attrs: string): boolean {
  const m = attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const type = m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
  return type.split(";")[0].trim().toLowerCase() === "application/ld+json";
}

/**
 * Remove HTML comments and `<template>`, `<noscript>` and `<svg>` contents,
 * keeping every other `<script>` element. Structured data inside a comment or
 * an inert template never reaches a crawler (#202); a crawler that runs
 * scripts reads `<noscript>` as plain text, and a `<script>` inside inline SVG
 * is an SVG script, not JSON-LD, so stripNonRenderedBlocks drops both for
 * every other check (#233). JSON-LD itself lives in `<script>`, which
 * stripNonRenderedBlocks also removes, hence this separate pass. Scripts are
 * matched in the same pass, so a `<!--` inside a script's text is not taken
 * for a comment, while a script inside one of those blocks goes with it.
 */
function stripInertMarkup(html: string): string {
  return html.replace(
    /<script(?=[\s/>])[^>]*>[\s\S]*?<\/script\s*>|<!--[\s\S]*?-->|<(template|noscript|svg)(?=[\s/>])[^>]*>[\s\S]*?<\/\1\s*>/gi,
    (block) => (/^<script/i.test(block) ? block : " "),
  );
}

function readJsonLd(html: string) {
  const parsed: unknown[] = [];
  let blockCount = 0;
  let invalid = 0;
  for (const [, attrs, inner] of stripInertMarkup(html).matchAll(/<script(?=[\s/>])((?:[^>"']+|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!isJsonLdScript(attrs)) continue;
    blockCount++;
    try {
      parsed.push(JSON.parse(inner.trim()));
    } catch {
      invalid++;
    }
  }
  return { blockCount, parsed, invalid };
}

/**
 * A JSON-LD `@type` as its bare schema.org name. Types may be written in full,
 * as `https://schema.org/Product`, `http://www.schema.org/Product` or the
 * compact `schema:Product`; REQUIRED_FIELDS, the offer-price check and the
 * local and competitor checks all key on `Product`, so a full IRI got none of
 * them (#229). Types from any other vocabulary are kept as written.
 */
function schemaTypeName(type: string): string {
  return type.trim().replace(/^(?:https?:\/\/(?:www\.)?schema\.org\/|schema:)/i, "");
}

function collectSchemaNodes(parsed: unknown[]): TypedSchemaNode[] {
  const typedNodes: TypedSchemaNode[] = [];
  const pending = parsed.slice().reverse();
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    if (!Array.isArray(node)) {
      const rec = node as Record<string, unknown>;
      const types = rec["@type"];
      if (typeof types === "string") {
        typedNodes.push({ type: schemaTypeName(types), node: rec });
      } else if (Array.isArray(types)) {
        for (const type of types) {
          if (typeof type === "string") typedNodes.push({ type: schemaTypeName(type), node: rec });
        }
      }
    }
    const values = Array.isArray(node) ? node : Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) pending.push(values[i]);
  }
  return typedNodes;
}

function schemaTypeSet(nodes: TypedSchemaNode[]): Set<string> {
  return new Set(nodes.map(({ type }) => type));
}

async function analyzeSchema(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const checks: WCheck[] = [];
  const { blockCount, parsed, invalid } = readJsonLd(html);
  checks.push(
    mk(
      "JSON-LD present",
      blockCount > 0 ? "pass" : "fail",
      blockCount > 0 ? `${blockCount} JSON-LD block${blockCount === 1 ? "" : "s"} found on the page.` : "No JSON-LD structured data found — the page is invisible to rich results.",
      3,
    ),
  );
  if (blockCount > 0) {
    checks.push(
      mk(
        "JSON-LD is valid JSON",
        invalid === 0 ? "pass" : "fail",
        invalid === 0 ? "Every JSON-LD block parses as valid JSON." : `${invalid} of ${blockCount} JSON-LD block(s) contain invalid JSON and will be ignored by Google.`,
        2,
      ),
    );
  }
  const typedNodes = collectSchemaNodes(parsed);
  const typeNames = [...schemaTypeSet(typedNodes)].sort();
  checks.push(
    mk(
      "Schema types found",
      typeNames.length > 0 ? "pass" : "warn",
      typeNames.length > 0 ? `Types detected: ${typeNames.join(", ")}.` : "Blocks parse but declare no @type.",
      2,
    ),
  );
  const hasContext = parsed.some(
    (p) => p && typeof p === "object" && "@context" in (p as Record<string, unknown>),
  );
  if (blockCount > 0) {
    checks.push(
      mk("@context declared", hasContext ? "pass" : "warn", hasContext ? "Top-level @context is declared (schema.org)." : "No top-level @context found — nested @graph blocks may still carry it."),
    );
  }
  // Per-type required fields.
  const checkedTypes = new Set<string>();
  for (const { type, node } of typedNodes) {
    const req = REQUIRED_FIELDS[type];
    if (!req || checkedTypes.has(type)) continue;
    checkedTypes.add(type);
    const missing = req.filter((f) => isMissingSchemaValue(getPath(node, f)));
    checks.push(
      mk(
        `${type} required fields`,
        missing.length === 0 ? "pass" : "warn",
        missing.length === 0
          ? `${type} includes its required field${req.length === 1 ? "" : "s"} (${req.join(", ")}).`
          : `${type} is missing or leaves empty recommended required field(s): ${missing.join(", ")}.`,
      ),
    );
  }
  // Nested depth (2026-11-30 competitor study): top-level field presence
  // is not enough — Google requires the fields INSIDE offers / mainEntity
  // / itemListElement, which the shallow check above cannot see.
  const firstOf = (v: unknown): Record<string, unknown> | null => {
    const o = Array.isArray(v) ? v[0] : v;
    return o && typeof o === "object" ? (o as Record<string, unknown>) : null;
  };
  const depthChecked = new Set<string>();
  for (const { type, node } of typedNodes) {
    if (depthChecked.has(type)) continue;
    if (type === "Product") {
      depthChecked.add(type);
      const offer = firstOf(node["offers"]);
      const has = (v: unknown) => v !== undefined && v !== null && v !== "";
      const price = offer ? getPath(offer, "price") : undefined;
      // An AggregateOffer (marketplaces, price comparison) gives a range as
      // lowPrice/highPrice instead of price; Google accepts lowPrice plus
      // priceCurrency for product rich results (#231).
      const lowPrice = offer ? getPath(offer, "lowPrice") : undefined;
      const highPrice = offer ? getPath(offer, "highPrice") : undefined;
      const currency = offer ? getPath(offer, "priceCurrency") : undefined;
      const priced = (has(price) || has(lowPrice)) && Boolean(currency);
      checks.push(
        mk(
          "Product offer price",
          priced ? "pass" : "fail",
          offer
            ? priced
              ? has(price)
                ? `Offer carries price (${String(price)}) and currency (${String(currency)}) — eligible for price rich results.`
                : `Offer carries a price range (${String(lowPrice)}${has(highPrice) ? `–${String(highPrice)}` : " and up"}) and currency (${String(currency)}) — eligible for price rich results.`
              : "Product has offers but the offer lacks price (or lowPrice for an AggregateOffer) and/or priceCurrency — Google requires both for price rich results, so the listing shows no price."
            : "Product declares no offers object — Google cannot show a price for it.",
          2,
        ),
      );
    } else if (type === "FAQPage") {
      depthChecked.add(type);
      const entities = Array.isArray(node["mainEntity"]) ? node["mainEntity"] : node["mainEntity"] ? [node["mainEntity"]] : [];
      const incomplete = entities.filter((q) => {
        const ans = q && typeof q === "object" ? firstOf((q as Record<string, unknown>)["acceptedAnswer"]) : null;
        return !ans || !getPath(ans, "text");
      }).length;
      checks.push(
        mk(
          "FAQ answers complete",
          entities.length > 0 && incomplete === 0 ? "pass" : "warn",
          entities.length === 0
            ? "FAQPage declares no questions in mainEntity."
            : incomplete === 0
              ? `All ${entities.length} question(s) carry an acceptedAnswer with text.`
              : `${incomplete} of ${entities.length} question(s) lack an acceptedAnswer text — those cannot appear as FAQ rich results.`,
        ),
      );
    } else if (type === "BreadcrumbList") {
      depthChecked.add(type);
      const items = Array.isArray(node["itemListElement"]) ? node["itemListElement"] : [];
      const incomplete = items.filter((it) => {
        const rec = it && typeof it === "object" ? (it as Record<string, unknown>) : null;
        return !rec || !rec["name"] || !rec["item"];
      }).length;
      checks.push(
        mk(
          "Breadcrumb items complete",
          items.length > 0 && incomplete === 0 ? "pass" : "warn",
          items.length === 0
            ? "BreadcrumbList declares no itemListElement entries."
            : incomplete === 0
              ? `All ${items.length} breadcrumb item(s) carry both name and item URL.`
              : `${incomplete} of ${items.length} breadcrumb item(s) lack a name or item URL — Google may drop the whole trail.`,
        ),
      );
    }
  }
  const microdata = stripInertMarkup(html).match(/itemtype\s*=\s*["'][^"']*schema\.org[^"']*["']/gi) ?? [];
  checks.push(
    mk(
      "Microdata",
      microdata.length > 0 ? "pass" : "warn",
      microdata.length > 0 ? `${microdata.length} element(s) carry schema.org microdata (itemtype).` : "No schema.org microdata found — fine if JSON-LD covers everything, but worth knowing.",
    ),
  );
  const fails = failCount(checks);
  return finish(
    "schema",
    url,
    page,
    checks,
    typeNames.length > 0
      ? `Found ${typeNames.length} schema type${typeNames.length === 1 ? "" : "s"}: ${typeNames.join(", ")}.${fails ? " Fix the red items — invalid JSON-LD is silently ignored by search engines." : ""}`
      : "No usable structured data on this page. Adding JSON-LD is the fastest route to rich results.",
    { items: typeNames.map((t) => ({ label: t, value: "JSON-LD", status: "pass" as const })) },
  );
}

/* ---------------- 3. Sitemap ---------------- */

function extractLocs(xml: string): string[] {
  // A <loc> may carry a namespace prefix (<sm:loc>), wrap its value in
  // CDATA, or XML-escape it (&amp; -> &): all three are legal sitemap
  // XML. Before this fix only a bare <loc>…</loc> was read, so a valid
  // sitemap using any of them reported "0 URLs listed" — and an escaped
  // URL was sampled literally (with "&amp;" in it) and reported dead.
  // CDATA content is literal, so it is not entity-decoded; plain
  // values are. Mirrors the BotView parse_sitemap() fix (issue #149).
  const out: string[] = [];
  for (const m of xml.matchAll(
    /<(?:[\w.-]+:)?loc(?:\s(?:[^>"']+|"[^"]*"|'[^']*')*)?>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/(?:[\w.-]+:)?loc>/gi,
  )) {
    const url = (m[1] ?? decodeHtmlEntities(m[2] ?? "")).trim();
    if (url) out.push(url);
  }
  return out;
}

async function analyzeSitemap(url: string, page: FetchResult): Promise<SeoToolResult> {
  const origin = new URL(page.finalUrl).origin;
  const checks: WCheck[] = [];
  let sitemapRes = await fetchSafeOrNull(origin + "/sitemap.xml");
  let sitemapUrl = origin + "/sitemap.xml";
  let declaredTried = 0;
  if (!sitemapRes || sitemapRes.status !== 200) {
    // Fall back to the Sitemap: lines in robots.txt, trying each declared
    // sitemap in order until one answers 200 — a stale first declaration
    // must not hide a healthy second one (#236). Relative values resolve
    // against the origin, as a crawler would resolve them.
    const robotsRes = await fetchSafeOrNull(origin + "/robots.txt", 256 * 1024);
    const declared = robotsRes && robotsRes.status === 200 ? parseRobotsFull(robotsRes.body).sitemaps : [];
    const seen = new Set<string>();
    for (const value of declared) {
      let candidate: string;
      try {
        candidate = new URL(value, origin + "/").href;
      } catch {
        continue;
      }
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      declaredTried++;
      const res = await fetchSafeOrNull(candidate);
      if (res && res.status === 200) {
        sitemapUrl = candidate;
        sitemapRes = res;
        break;
      }
    }
  }
  const found = !!sitemapRes && sitemapRes.status === 200;
  checks.push(
    mk(
      "Sitemap exists",
      found ? "pass" : "fail",
      found
        ? `Sitemap found at ${sitemapUrl}.`
        : declaredTried > 0
          ? `No sitemap at ${origin}/sitemap.xml, and none of the ${declaredTried} sitemap(s) declared in robots.txt could be fetched.`
          : `No sitemap at ${origin}/sitemap.xml and none declared in robots.txt.`,
      3,
    ),
  );
  if (!found || !sitemapRes) {
    return finish("sitemap", url, page, checks, "No sitemap could be fetched. Without one, search engines must discover every page by following links.");
  }
  const xml = sitemapRes.body;
  const isIndex = /<(?:[\w.-]+:)?sitemapindex(?:\s|>|\/)/i.test(xml);
  // The format check used to pass unconditionally, so a host serving its
  // HTML shell with 200 at /sitemap.xml passed it as "a standard URL
  // sitemap" (#235). A sitemap is XML with a <urlset> or <sitemapindex>.
  const isUrlset = /<(?:[\w.-]+:)?urlset(?:\s|>|\/)/i.test(xml);
  const validFormat = isIndex || isUrlset;
  const contentType = (sitemapRes.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const isHtml = /^\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+html(?=[\s/>])|<html(?=[\s/>]))/i.test(xml.replace(/^\uFEFF/, "")) || contentType === "text/html";
  checks.push(
    mk(
      "Sitemap format",
      validFormat ? "pass" : "fail",
      isIndex
        ? "This is a sitemap index that points to child sitemaps."
        : isUrlset
          ? "This is a standard URL sitemap (urlset)."
          : isHtml
            ? `${sitemapUrl} answers with an HTML page${contentType ? ` (Content-Type: ${contentType})` : ""}, not sitemap XML — search engines cannot read any URLs from it.`
            : `${sitemapUrl} has no <urlset> or <sitemapindex> element, so it is not sitemap XML — search engines cannot read any URLs from it.`,
    ),
  );
  let urls: string[] = [];
  let childCount = 0;
  if (isIndex) {
    const children = extractLocs(xml).slice(0, 10);
    childCount = extractLocs(xml).length;
    for (const child of children) {
      const childRes = await fetchSafeOrNull(child);
      if (childRes && childRes.status === 200) urls.push(...extractLocs(childRes.body));
      if (urls.length > 5000) break;
    }
  } else {
    urls = extractLocs(xml);
  }
  checks.push(
    mk(
      "URL count",
      urls.length > 0 ? "pass" : "fail",
      isIndex
        ? `${childCount} child sitemap(s); counted ${urls.length.toLocaleString()} URLs across the first ${Math.min(childCount, 10)} children.`
        : `${urls.length.toLocaleString()} URLs listed in the sitemap.`,
      2,
    ),
  );
  const lastmodCount = (xml.match(/<(?:[\w.-]+:)?lastmod>/gi) ?? []).length;
  checks.push(
    mk(
      "<lastmod> dates",
      lastmodCount > 0 ? "pass" : "warn",
      lastmodCount > 0 ? `${lastmodCount.toLocaleString()} <lastmod> entries in the top-level sitemap help crawlers prioritise fresh pages.` : "No <lastmod> dates — Google can still crawl, but fresh content gets no priority signal.",
    ),
  );
  // Sample-check up to 5 URLs.
  const sample = urls.slice(0, 5);
  let okCount = 0;
  const sampleItems: SeoResultItem[] = [];
  for (const u of sample) {
    const r = await fetchSafeOrNull(u, 64 * 1024);
    const status = r ? r.status : 0;
    if (status === 200) okCount++;
    sampleItems.push({ label: u, value: status ? `HTTP ${status}` : "unreachable", status: status === 200 ? "pass" : "fail" });
  }
  checks.push(
    mk(
      "Sampled URLs are live",
      sample.length === 0 ? "warn" : okCount === sample.length ? "pass" : okCount >= 3 ? "warn" : "fail",
      sample.length === 0
        ? "No URLs available to sample."
        : `${okCount} of ${sample.length} sampled URLs returned 200. Dead URLs in a sitemap waste crawl budget.`,
      2,
    ),
  );
  return finish(
    "sitemap",
    url,
    page,
    checks,
    !validFormat
      ? `${sitemapUrl} does not serve sitemap XML${isHtml ? " (it is an HTML page)" : ""} — replace it with a <urlset> or <sitemapindex> file.`
      : `Sitemap lists ${urls.length.toLocaleString()} URLs.${okCount < sample.length ? " Some sampled URLs are not live — prune them." : " Sampled URLs are all live."}`,
    { items: sampleItems },
  );
}

/* ---------------- 4. On-page SEO ---------------- */

async function analyzeOnPage(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const checks: WCheck[] = [];
  const title = getTitle(html);
  const tLen = title?.length ?? 0;
  checks.push(
    mk(
      "Title length",
      !title ? "fail" : titleDistance(tLen) === 0 ? "pass" : titleDistance(tLen) <= 10 ? "warn" : "fail",
      title ? `Title is ${tLen} characters: “${title}” (aim for 30–60).` : "No title tag found.",
      2,
    ),
  );
  const desc = getMeta(html, "description");
  const dLen = desc?.length ?? 0;
  checks.push(
    mk(
      "Meta description length",
      !desc ? "fail" : dLen >= 120 && dLen <= 160 ? "pass" : dLen >= 70 && dLen <= 180 ? "warn" : "fail",
      desc ? `Description is ${dLen} characters (aim for 120–160).` : "No meta description found.",
      2,
    ),
  );
  const headingHtml = stripNonRenderedBlocks(html);
  const h1s = tagContents(headingHtml, "h1");
  const h2s = tagContents(headingHtml, "h2");
  const h3s = tagContents(headingHtml, "h3");
  checks.push(
    mk("H1 count", h1s.length === 1 ? "pass" : h1s.length === 0 ? "fail" : "warn", `${h1s.length} H1 heading(s)${h1s[0] ? `: “${h1s[0]}”` : ""}.`, 2),
  );
  checks.push(
    mk("H2 / H3 structure", h2s.length >= 2 ? "pass" : h2s.length === 1 ? "warn" : "fail", `${h2s.length} H2 and ${h3s.length} H3 headings structure the page.`),
  );
  // Heading order: first heading on the page should be the H1.
  const firstHeading = headingHtml.match(/<h([1-6])(?=[\s/>])/i);
  checks.push(
    mk(
      "Heading order",
      firstHeading && firstHeading[1] === "1" ? "pass" : "warn",
      firstHeading ? `The first heading in the document is an H${firstHeading[1]}${firstHeading[1] === "1" ? " — correct." : " — it should be the H1."}` : "No headings found at all.",
    ),
  );
  const text = visibleText(html);
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  checks.push(
    mk(
      "Word count",
      words >= 600 ? "pass" : words >= 300 ? "warn" : "fail",
      `${words.toLocaleString()} words of readable text. Thin pages (under ~300 words) rarely rank for anything competitive.`,
      2,
    ),
  );
  const links = countLinks(html, page.finalUrl);
  checks.push(
    mk("Internal links", links.internal >= 3 ? "pass" : links.internal > 0 ? "warn" : "fail", `${links.internal} internal links point to other pages on this site.`),
  );
  checks.push(
    mk("External links", links.external > 0 ? "pass" : "warn", `${links.external} external links. A few authoritative outbound links are a healthy signal; zero can look insular.`),
  );
  const images = collectImages(html, page.finalUrl);
  const missingAlt = images.filter((i) => i.alt === null || i.alt.trim() === "").length;
  checks.push(
    mk(
      "Image alt text",
      images.length === 0 ? "warn" : missingAlt === 0 ? "pass" : missingAlt <= Math.ceil(images.length * 0.25) ? "warn" : "fail",
      images.length === 0 ? "No images on the page." : `${images.length} images, ${missingAlt} missing alt text.`,
    ),
  );
  const ratio = html.length ? Math.round((text.length / html.length) * 100) : 0;
  checks.push(
    mk("Text-to-HTML ratio", ratio >= 10 ? "pass" : ratio >= 5 ? "warn" : "fail", `Readable text is about ${ratio}% of the HTML — the rest is markup, scripts and styles.`),
  );
  return finish(
    "onpage",
    url,
    page,
    checks,
    `On-page basics scored from the live HTML: ${words.toLocaleString()} words, ${links.internal} internal links, ${h2s.length} H2 sections.`,
  );
}

/* ---------------- 5. Meta tags ---------------- */

async function analyzeMetaTags(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const checks: WCheck[] = [];
  const items: SeoResultItem[] = [];
  const add = (label: string, value: string | null, weight = 1, missingStatus: SeoCheckStatus = "fail") => {
    checks.push(
      mk(label, value ? "pass" : missingStatus, value ? `${label}: “${value.length > 140 ? value.slice(0, 140) + "…" : value}”` : `No ${label.toLowerCase()} found.`, weight),
    );
    items.push({ label, value: value ?? "— missing —", status: value ? "pass" : missingStatus });
  };
  add("Title tag", getTitle(html), 2);
  add("Meta description", getMeta(html, "description"), 2);
  const canonicals = getCanonicals(html);
  const distinctCanonicals = [...new Set(canonicals)];
  if (distinctCanonicals.length > 1) {
    // Conflicting canonicals: search engines may ignore all of them,
    // so this warns instead of passing on the first tag alone.
    checks.push(
      mk(
        "Canonical URL",
        "warn",
        `${canonicals.length} canonical link tags declare ${distinctCanonicals.length} different URLs (${distinctCanonicals.join(", ")}) — keep exactly one.`,
      ),
    );
    items.push({ label: "Canonical URL", value: distinctCanonicals.join(", "), status: "warn" });
  } else {
    add("Canonical URL", distinctCanonicals[0] ?? null, 1, "warn");
  }
  add("Open Graph title", getMeta(html, "og:title", true));
  add("Open Graph description", getMeta(html, "og:description", true));
  add("Open Graph image", getMeta(html, "og:image", true), 1, "warn");
  add("Open Graph type", getMeta(html, "og:type", true), 1, "warn");
  const twitterCard = getMeta(html, "twitter:card");
  add("Twitter card", twitterCard, 1, "warn");
  const robotsMeta = getMeta(html, "robots");
  const robotsDirectives = robotsMetaDirectives(html);
  const noindexMetas = robotsDirectives.filter((d) => d.noindex);
  checks.push(
    mk(
      "Robots meta",
      noindexMetas.length > 0 ? "fail" : "pass",
      noindexMetas.length > 0
        ? noindexMetas.map(noindexDetail).join(" ")
        : robotsMeta
          ? `Robots meta: “${robotsMeta}”`
          : "Not set — page is indexable by default (good).",
    ),
  );
  items.push({ label: "Robots meta", value: robotsMeta ?? "not set (indexable)", status: robotsDirectives.some((d) => d.name === "robots" && d.noindex) ? "fail" : "pass" });
  for (const d of robotsDirectives) {
    if (d.name !== "robots") items.push({ label: `${d.name} meta`, value: d.content, status: d.noindex ? "fail" : "pass" });
  }
  add("Viewport", getMeta(html, "viewport"));
  add("Charset", declaredCharset(html)?.charset ?? null);
  add("Favicon", getFavicon(html), 1, "warn");
  const langTag = html.match(/<html(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/i)?.[0];
  const lang = langTag ? attr(langTag, "lang") : null;
  add("Language (html lang)", lang, 1, "warn");
  const fails = failCount(checks);
  return finish(
    "metatags",
    url,
    page,
    checks,
    fails === 0
      ? "All core meta tags are in place — the values below are exactly what search engines and social platforms read."
      : `${fails} core tag(s) missing. The table below shows every value this page actually serves.`,
    { items },
  );
}

/* ---------------- 6. robots.txt ---------------- */

/**
 * How a robots.txt fetch answered, per RFC 9309 section 2.3.1: a 2xx is a
 * file to read, a 4xx (404, 410…) means there is none and every path may
 * be crawled, and a 5xx or no answer is "unreachable", which crawlers
 * treat as disallowing the whole site. Every non-200 used to score as a
 * failure, a missing file the same as a broken server (#225).
 */
function robotsAvailability(res: FetchResult | null): "found" | "absent" | "unreachable" {
  if (!res || res.status >= 500) return "unreachable";
  if (res.status === 200) return "found";
  return res.status >= 400 ? "absent" : "unreachable";
}

async function analyzeRobots(url: string, page: FetchResult): Promise<SeoToolResult> {
  const origin = new URL(page.finalUrl).origin;
  const checks: WCheck[] = [];
  const res = await fetchSafeOrNull(origin + "/robots.txt", 512 * 1024);
  const availability = robotsAvailability(res);
  const exists = availability === "found";
  checks.push(
    mk(
      "robots.txt exists",
      exists ? "pass" : availability === "absent" ? "warn" : "fail",
      exists
        ? `${origin}/robots.txt returns 200.`
        : availability === "absent"
          ? `${origin}/robots.txt returns ${res?.status} — there is no robots.txt, so crawlers may crawl everything (RFC 9309). That is valid; add one if you want to declare your sitemap or keep crawlers out of some paths.`
          : `${origin}/robots.txt could not be read (${res ? `HTTP ${res.status}` : "no response"}) — crawlers treat an unreachable robots.txt as disallowing the whole site until it answers again (RFC 9309).`,
      3,
    ),
  );
  if (!exists || !res) {
    return finish(
      "robots",
      url,
      page,
      checks,
      availability === "absent"
        ? "No robots.txt found. Every crawler — including AI crawlers — is allowed by default."
        : "robots.txt could not be read. Until it answers with 200 or 404, crawlers may stop crawling the whole site.",
    );
  }
  const parsed = parseRobotsFull(res.body);
  checks.push(
    mk("User-agent groups", parsed.groups.length > 0 ? "pass" : "warn", `${parsed.groups.length} user-agent group(s) defined: ${parsed.groups.map((g) => g.agents.join(", ")).join(" · ") || "none"}.`),
  );
  checks.push(
    mk(
      "Sitemap declared",
      parsed.sitemaps.length > 0 ? "pass" : "warn",
      parsed.sitemaps.length > 0 ? `Sitemap line(s): ${parsed.sitemaps.join(", ")}.` : "No Sitemap: line in robots.txt — add one so crawlers find your sitemap even if the URL changes.",
      2,
    ),
  );
  const starBlocked = robotsBlocks(parsed, "Googlebot", "/");
  checks.push(
    mk(
      "Homepage crawlable",
      starBlocked ? "fail" : "pass",
      starBlocked ? "The rules block / for general crawlers — the homepage itself is disallowed!" : "The homepage path / is not disallowed for general crawlers.",
      2,
    ),
  );
  for (const bot of AI_CRAWLERS) {
    const blockedRoot = robotsBlocks(parsed, bot, "/");
    const mentioned = parsed.groups.some((g) => g.agents.some((a) => a.toLowerCase() === bot.toLowerCase()));
    checks.push(
      mk(
        `${bot} access`,
        blockedRoot ? "warn" : "pass",
        blockedRoot
          ? `${bot} is fully blocked (Disallow: /)${mentioned ? "" : " via the * group"}.`
          : mentioned
            ? `${bot} has its own group and is not blocked from /.`
            : `${bot} is not mentioned — allowed by default under the general rules.`,
      ),
    );
  }
  const important = ["/blog", "/tools", "/services", "/products", "/shop"];
  const blockedImportant = important.filter((p) => robotsBlocks(parsed, "Googlebot", p + "/x"));
  checks.push(
    mk(
      "Important paths open",
      blockedImportant.length === 0 ? "pass" : "warn",
      blockedImportant.length === 0
        ? "Common content paths (/blog, /tools, /services…) are not disallowed."
        : `These common paths appear disallowed for general crawlers: ${blockedImportant.join(", ")}.`,
    ),
  );
  const items: SeoResultItem[] = parsed.groups.map((g) => ({
    label: `User-agent: ${g.agents.join(", ")}`,
    value: [
      ...g.disallow.map((d) => `Disallow: ${d || "(empty — allow all)"}`),
      ...g.allow.map((a) => `Allow: ${a}`),
    ].join(" · ") || "No rules",
  }));
  return finish(
    "robots",
    url,
    page,
    checks,
    `${parsed.groups.length} rule group(s) in robots.txt. AI crawlers: ${AI_CRAWLERS.map((b) => `${b} ${robotsBlocks(parsed, b, "/") ? "blocked" : "allowed"}`).join(", ")}.`,
    { items, rawText: res.body.slice(0, 4000) },
  );
}

/* ---------------- 7. AI readiness (BotView-lite) ---------------- */

async function analyzeAiReadiness(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const origin = new URL(page.finalUrl).origin;
  const checks: WCheck[] = [];
  const [llmsRes, robotsRes] = await Promise.all([
    fetchSafeOrNull(origin + "/llms.txt", 256 * 1024),
    fetchSafeOrNull(origin + "/robots.txt", 256 * 1024),
  ]);
  // An llms.txt is markdown that opens with a "# Title" heading. A host that
  // answers every path with its HTML shell gives a 200 full of https://
  // asset URLs, which used to pass both checks (#211). Like BotView, require
  // the heading and count markdown links, not raw URLs.
  const llmsBody = llmsRes && llmsRes.status === 200 ? llmsRes.body.replace(/^\uFEFF/, "").trimStart() : "";
  const llmsServed = llmsBody.length > 0;
  const llmsOk = llmsServed && /^#[ \t]+\S/.test(llmsBody);
  checks.push(
    mk(
      "llms.txt present",
      llmsOk ? "pass" : "fail",
      llmsOk && llmsRes
        ? `${origin}/llms.txt exists (${Math.round(llmsRes.body.length / 1024)} KB) — AI crawlers get a clean map of your key pages.`
        : llmsServed
          ? `${origin}/llms.txt answers HTTP 200 but is not an llms.txt: ${llmsBody.startsWith("<") ? "it is an HTML page" : "it does not open with a markdown “# Title” heading"}. AI engines have to guess your site structure.`
          : `No llms.txt at ${origin}/llms.txt — AI engines have to guess your site structure.`,
      3,
    ),
  );
  if (llmsOk) {
    const links = (llmsBody.match(/\[[^\]]+\]\(\s*https?:\/\/[^)\s]+[^)]*\)/g) ?? []).length;
    checks.push(
      mk("llms.txt links to key pages", links >= 3 ? "pass" : "warn", `llms.txt contains ${links} link(s); at least 3 key-page links is a good baseline.`),
    );
  }
  const robotsText = robotsRes && robotsRes.status === 200 ? robotsRes.body : null;
  const parsed = robotsText ? parseRobotsFull(robotsText) : null;
  // Only a 4xx answer (404, 410…) means "no robots.txt, everything allowed".
  // No response or a 5xx leaves the rules unknown, and RFC 9309 section
  // 2.3.1.4 has crawlers treat a 5xx robots.txt as a complete disallow, so
  // neither may pass as "allowed by default" (#210; BotView already fails
  // a robots.txt fetch that got no response).
  const robotsUnverified = !parsed && (!robotsRes || robotsRes.status >= 500);
  const robotsUnverifiedDetail = !robotsRes
    ? `${origin}/robots.txt did not answer, so whether AI crawlers are allowed could not be verified.`
    : `${origin}/robots.txt answered HTTP ${robotsRes.status}. Under RFC 9309 crawlers treat a 5xx robots.txt as disallowing the whole site until it recovers, so AI crawlers may be locked out.`;
  const blockedSearch = parsed ? AI_SEARCH_BOTS.filter((b) => robotsBlocks(parsed, b, "/")) : [];
  const blockedTraining = parsed ? AI_TRAINING_BOTS.filter((b) => robotsBlocks(parsed, b, "/")) : [];
  const blockedBots = [...blockedSearch, ...blockedTraining];
  checks.push(
    mk(
      "AI search bots allowed",
      robotsUnverified ? (robotsRes ? "fail" : "warn") : !parsed ? "pass" : blockedSearch.length === 0 ? "pass" : "fail",
      robotsUnverified
        ? robotsUnverifiedDetail
        : !parsed
          ? "No robots.txt — AI search bots are allowed by default."
          : blockedSearch.length === 0
            ? `${AI_SEARCH_BOTS.join(", ")} can all read this site — these are the crawlers that fetch pages to cite in ChatGPT, Claude and Perplexity answers.`
            : `Blocked AI search crawlers: ${blockedSearch.join(", ")}. These fetch pages to cite in AI answers — blocked engines cannot cite you at all.`,
      3,
    ),
  );
  checks.push(
    mk(
      "AI training bots",
      robotsUnverified ? "warn" : !parsed ? "pass" : blockedTraining.length === 0 ? "pass" : "warn",
      robotsUnverified
        ? robotsUnverifiedDetail
        : !parsed
          ? "No robots.txt — AI training crawlers are allowed by default."
          : blockedTraining.length === 0
            ? "Training crawlers (GPTBot, ClaudeBot, CCBot…) are allowed — your content may be used to train models."
            : `Training crawlers blocked: ${blockedTraining.join(", ")}. That is a legitimate rights choice and does NOT affect AI search citations — only the search bots above decide those.`,
      1,
    ),
  );
  const schemaBlocks = html.match(/application\/ld\+json/i);
  checks.push(
    mk("Structured data for machines", schemaBlocks ? "pass" : "fail", schemaBlocks ? "JSON-LD structured data is present — AI engines parse facts from it directly." : "No JSON-LD found — AI engines must infer every fact from prose.", 2),
  );
  const text = visibleText(html);
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  checks.push(
    mk(
      "Readable text in raw HTML",
      words >= 300 ? "pass" : words >= 100 ? "warn" : "fail",
      `${words.toLocaleString()} words are readable in the raw HTML without running JavaScript. Most AI crawlers do not execute JS — this is all they see.`,
      2,
    ),
  );
  const semantic = ["<article", "<main", "<header", "<nav", "<section"].filter((t) => html.toLowerCase().includes(t));
  checks.push(
    mk("Semantic HTML structure", semantic.length >= 3 ? "pass" : semantic.length > 0 ? "warn" : "fail", `Semantic landmarks found: ${semantic.map((s) => s.slice(1)).join(", ") || "none"}. Landmarks help machines segment and quote content.`),
  );
  const headingHtml = stripNonRenderedBlocks(html);
  const h1s = tagContents(headingHtml, "h1");
  const h2s = tagContents(headingHtml, "h2");
  checks.push(
    mk(
      "Clear headings to quote",
      h1s.length === 1 && h2s.length >= 2 ? "pass" : h2s.length > 0 ? "warn" : "fail",
      `1 H1 (${h1s.length} found) and ${h2s.length} H2 sections — question-shaped headings with short answers under them are what AI answers quote.`,
    ),
  );
  const ratio = html.length ? Math.round((text.length / html.length) * 100) : 0;
  checks.push(
    mk("Content extractability", ratio >= 10 ? "pass" : ratio >= 5 ? "warn" : "fail", `Readable text is ~${ratio}% of the HTML. Low ratios mean content is buried in markup or rendered client-side.`),
  );
  return finish(
    "ai-readiness",
    url,
    page,
    checks,
    llmsOk && !robotsUnverified && blockedBots.length === 0
      ? "This site is well set up for AI search: llms.txt exists and no major AI crawler is blocked."
      : "AI search readiness has gaps — for the full 25+ check version, run BotView (linked below).",
  );
}

/* ---------------- 8. Image SEO ---------------- */

/** An image over this many bytes fails the weight check (warn past 200 KB). */
const IMAGE_WEIGHT_FAIL_BYTES = 500_000;

async function analyzeImages(url: string, page: FetchResult): Promise<SeoToolResult> {
  const images = collectImages(page.body, page.finalUrl);
  const checks: WCheck[] = [];
  checks.push(
    mk("Images found", images.length > 0 ? "pass" : "warn", `${images.length} <img> element(s) on the page.`, 2),
  );
  if (images.length === 0) {
    return finish("images", url, page, checks, "No images to audit on this page.");
  }
  const missingAlt = images.filter((i) => i.alt === null);
  const emptyAlt = images.filter((i) => i.alt !== null && i.alt.trim() === "");
  const withAlt = images.length - missingAlt.length - emptyAlt.length;
  checks.push(
    mk(
      "Alt text coverage",
      missingAlt.length === 0 ? "pass" : missingAlt.length <= Math.ceil(images.length * 0.25) ? "warn" : "fail",
      `${withAlt} images have descriptive alt text, ${emptyAlt.length} have empty alt (decorative), ${missingAlt.length} are missing the alt attribute entirely.`,
      3,
    ),
  );
  const noDims = images.filter((i) => !i.hasDims);
  checks.push(
    mk(
      "Width & height attributes",
      noDims.length === 0 ? "pass" : noDims.length <= images.length / 2 ? "warn" : "fail",
      `${images.length - noDims.length} of ${images.length} images declare width and height. Missing dimensions cause layout shift (CLS).`,
      2,
    ),
  );
  // Judge lazy loading by position, not by "any image is lazy" (#240): the
  // first image is the likely hero / LCP element and should load eagerly,
  // while the images after it are the below-the-fold ones that should be
  // lazy. A page that lazy-loads its hero used to pass like a tuned one.
  const lazy = images.filter((i) => i.lazy);
  const heroLazy = images[0].lazy;
  const lazyBelow = images.slice(1).filter((i) => i.lazy).length;
  checks.push(
    mk(
      "Lazy loading",
      heroLazy ? "warn" : images.length === 1 || lazyBelow > 0 ? "pass" : "warn",
      `${lazy.length} of ${images.length} images use loading="lazy". ${
        heroLazy
          ? `The first image (${images[0].src || "no src"}), most likely the hero, is lazy too — lazy-loading the LCP image delays it; load it eagerly, ideally with fetchpriority="high".`
          : images.length === 1
            ? "The only image loads eagerly, which is right for a hero."
            : lazyBelow > 0
              ? "The first image loads eagerly and images further down are lazy."
              : "Below-the-fold images should be lazy; the hero image should not."
      }`,
    ),
  );
  // SVG counts as optimal: a vector file is resolution-independent and
  // usually smaller than any raster, so converting it to WebP is never the
  // advice. An icon- or illustration-only page used to fail here (#239).
  const modern = images.filter((i) => i.format === "webp" || i.format === "avif" || i.format === "svg");
  const vectors = modern.filter((i) => i.format === "svg").length;
  checks.push(
    mk(
      "Modern formats (WebP/AVIF)",
      modern.length === images.length ? "pass" : modern.length > 0 ? "warn" : "fail",
      `${modern.length} of ${images.length} images use WebP or AVIF${vectors > 0 ? ` or are SVG vectors (${vectors})` : ""}. Legacy JPEG/PNG files are typically 25–50% heavier.`,
    ),
  );
  // Fetch the actual files (competitor study, 2026-11-30): the audit
  // used to trust the markup alone, so a 404 image or a 2 MB hero
  // scored exactly like a healthy one. Up to 12 unique http(s) srcs.
  // A file served without Content-Length (chunked, most CDNs and image
  // proxies) is weighed by counting its bytes, up to just past the 500 KB
  // fail line, without keeping them: the old 1 KB text read made every such
  // image look 1 KB, so the weight check never fired on it (#203).
  const uniqueSrcs = [...new Set(images.map((i) => i.src))]
    .filter((s) => s.length > 0 && s !== page.finalUrl && /^https?:\/\//i.test(s))
    .slice(0, 12);
  if (uniqueSrcs.length > 0) {
    const fetched = await Promise.all(
      uniqueSrcs.map(async (src) => ({
        src,
        res: await fetchSafeOrNull(src, IMAGE_WEIGHT_FAIL_BYTES, { measureOnly: true }),
      })),
    );
    const broken = fetched.filter((f) => !f.res || f.res.status >= 400);
    checks.push(
      mk(
        "Image files reachable",
        broken.length === 0 ? "pass" : broken.length > uniqueSrcs.length / 2 ? "fail" : "warn",
        broken.length === 0
          ? `All ${uniqueSrcs.length} sampled image file(s) return HTTP 200.`
          : `${broken.length} of ${uniqueSrcs.length} sampled image(s) are broken (HTTP ≥ 400 or unreachable): ${broken.slice(0, 3).map((f) => f.src).join(", ")}${broken.length > 3 ? "…" : ""}`,
        3,
      ),
    );
    const sized = fetched
      .filter((f) => f.res && f.res.status < 400)
      .map((f) => {
        const declared = Number(f.res!.headers.get("content-length"));
        const bytes = f.res!.bytes ?? 0;
        // Reading stopped past the fail line, so the file is at least this big.
        return { src: f.src, size: declared || bytes, capped: !declared && bytes > IMAGE_WEIGHT_FAIL_BYTES };
      });
    const kb = (s: { size: number; capped: boolean }) => `${Math.round(s.size / 1024)}${s.capped ? "+" : ""} KB`;
    const oversized = sized.filter((s) => s.size > 200_000);
    checks.push(
      mk(
        "Image file weight",
        oversized.length === 0 ? "pass" : oversized.some((s) => s.size > IMAGE_WEIGHT_FAIL_BYTES) ? "fail" : "warn",
        oversized.length === 0
          ? `No sampled image exceeds 200 KB${sized.length ? ` (largest: ${Math.round(Math.max(...sized.map((s) => s.size)) / 1024)} KB)` : ""}.`
          : `${oversized.length} sampled image(s) exceed 200 KB: ${oversized.slice(0, 3).map(kb).join(", ")} — oversized images are the top page-weight cause on most sites.`,
        2,
      ),
    );
  }
  const items: SeoResultItem[] = images.slice(0, 50).map((i) => ({
    label: i.src.length > 90 ? i.src.slice(0, 90) + "…" : i.src,
    value: `alt: ${i.alt === null ? "MISSING" : i.alt.trim() === "" ? "(empty)" : `“${i.alt.slice(0, 60)}”`} · ${i.format} · ${i.lazy ? "lazy" : "eager"} · ${i.hasDims ? "dimensions set" : "no dimensions"}`,
    status: i.alt === null ? "fail" : i.alt.trim() === "" ? "warn" : "pass",
  }));
  return finish(
    "images",
    url,
    page,
    checks,
    `${images.length} images audited: ${missingAlt.length} missing alt, ${noDims.length} without dimensions, ${modern.length} in modern formats.`,
    { items },
  );
}

/* ---------------- link collection with anchors ---------------- */

export interface LinkInfo {
  href: string;
  anchor: string;
  rel: string;
  internal: boolean;
  domain: string;
}

/**
 * A link's anchor text: its text, or when it has none, the alt text of the
 * images inside it (what Google reads as an image link's anchor), then its
 * aria-label, then its title. Only the text used to count, so a labelled
 * image or icon link was reported as "(no anchor text)" (#244).
 */
function linkAnchorText(tag: string, inner: string): string {
  const text = stripTags(inner);
  if (text) return text;
  const alts = (inner.match(/<img(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/gi) ?? [])
    .map((img) => (attr(img, "alt") ?? "").trim())
    .filter(Boolean);
  if (alts.length > 0) return stripTags(alts.join(" "));
  for (const name of ["aria-label", "title"]) {
    const value = stripTags(attr(tag, name) ?? "");
    if (value) return value;
  }
  return "(no anchor text)";
}

export function collectLinks(html: string, finalUrl: string): LinkInfo[] {
  const out: LinkInfo[] = [];
  const origin = new URL(finalUrl).origin;
  const re = /<a(?=[\s/>])((?:[^>"']+|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/gi;
  const renderedHtml = stripNonRenderedBlocks(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(renderedHtml))) {
    const tag = `<a${m[1]}>`;
    const href = attr(tag, "href");
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
    let u: URL;
    try {
      u = new URL(href, finalUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    out.push({
      href: u.toString(),
      anchor: linkAnchorText(tag, m[2]),
      rel: (attr(tag, "rel") ?? "").toLowerCase(),
      internal: u.origin === origin,
      domain: u.hostname.replace(/^www\./, ""),
    });
  }
  return out;
}

/**
 * In-page fragment links (`#pricing`, or a same-page URL ending in
 * `#pricing`) whose target does not exist on the page, as `#fragment`
 * strings, deduplicated. collectLinks()/countLinks() skip `#` hrefs, so a
 * table of contents full of dead anchors used to pass the broken-link spot
 * check cleanly (#246). A target is any element's `id`, or a legacy
 * `<a name="…">`, in rendered markup only — an id inside a comment or
 * <template> is not a target a visitor can land on. A bare `#` and `#top`
 * always resolve (top of the page), and fragments are percent-decoded
 * before matching, as browsers do; id matching itself is case-sensitive.
 * Fragments on other pages are left to that page's own audit.
 */
export function findBrokenFragmentLinks(html: string, finalUrl: string): string[] {
  const renderedHtml = stripNonRenderedBlocks(html);
  const targets = new Set<string>();
  for (const tag of renderedHtml.match(new RegExp(`<[a-z][a-z0-9-]*\\b${TAG_ATTRS}>`, "gi")) ?? []) {
    const id = attr(tag, "id");
    if (id) targets.add(id);
    if (/^<a\b/i.test(tag)) {
      const name = attr(tag, "name");
      if (name) targets.add(name);
    }
  }
  const page = new URL(finalUrl);
  page.hash = "";
  const broken: string[] = [];
  const seen = new Set<string>();
  for (const tag of allTags(renderedHtml, "a")) {
    const href = attr(tag, "href");
    if (!href) continue;
    let u: URL;
    try {
      u = new URL(href, finalUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || !u.hash) continue;
    const raw = u.hash.slice(1);
    u.hash = "";
    if (u.toString() !== page.toString()) continue;
    let fragment = raw;
    try {
      fragment = decodeURIComponent(raw);
    } catch {
      // A malformed % escape is matched as written.
    }
    if (!fragment || fragment.toLowerCase() === "top" || targets.has(fragment) || seen.has(fragment)) continue;
    seen.add(fragment);
    broken.push(`#${raw}`);
  }
  return broken;
}

/* ---------------- 9. Local SEO ---------------- */

async function analyzeLocal(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const checks: WCheck[] = [];
  const items: SeoResultItem[] = [];
  // Schema types on the page.
  const types = schemaTypeSet(collectSchemaNodes(readJsonLd(html).parsed));
  const localTypes = [...types].filter((t) => /LocalBusiness|Store|Restaurant|Dentist|Attorney|Plumber|Electrician|HVAC|ProfessionalService|MedicalBusiness|AutoRepair/i.test(t));
  checks.push(
    mk(
      "LocalBusiness schema",
      localTypes.length > 0 ? "pass" : types.has("Organization") ? "warn" : "fail",
      localTypes.length > 0
        ? `Local schema found: ${localTypes.join(", ")}.`
        : types.has("Organization")
          ? "Organization schema exists but no LocalBusiness subtype — local searches get weaker signals."
          : "No LocalBusiness or Organization schema found. Local businesses should declare who and where they are in JSON-LD.",
      3,
    ),
  );
  if (localTypes.length > 0 || types.size > 0) {
    items.push({ label: "Schema types", value: [...types].join(", ") || "none", status: localTypes.length > 0 ? "pass" : "warn" });
  }
  const text = visibleText(html);
  // Tap-to-call links count even when the visible anchor text is just
  // "Call us", and international (+country code) numbers count alongside
  // North-American 3-3-4 numbers. A candidate must hold 7–15 digits
  // (the E.164 range) so short codes and stray "+2026"-style text fail.
  const telHref = stripNonRenderedBlocks(html).match(/href\s*=\s*(?:"tel:([^"]+)"|'tel:([^']+)'|tel:([^\s>"']+))/i);
  const telNumber = telHref ? (telHref[1] ?? telHref[2] ?? telHref[3]).split(";")[0].trim() : undefined;
  const digitCount = (s: string) => s.replace(/\D/g, "").length;
  const phoneFromTel =
    telNumber && /^\+?[\d\s.()-]+$/.test(telNumber) && digitCount(telNumber) >= 7 && digitCount(telNumber) <= 15 ? telNumber : undefined;
  const intlCandidate = text.match(/\+\d{7,15}\b|\+\d{1,3}(?:[\s.-]\(?\d{1,7}\)?){2,5}/)?.[0]?.trim();
  const phoneFromText =
    text.match(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/)?.[0] ??
    (intlCandidate && digitCount(intlCandidate) >= 7 && digitCount(intlCandidate) <= 15 ? intlCandidate : undefined);
  const phone = phoneFromTel ?? phoneFromText;
  checks.push(
    mk(
      "Phone number on page",
      phone ? "pass" : "fail",
      phone
        ? `Phone number found ${phoneFromTel ? "in a tel: link" : "in page text"}: ${phone}.`
        : "No phone number or tel: link found on the page — local customers need a tap-to-call number.",
      2,
    ),
  );
  if (phone) items.push({ label: "Phone", value: phone, status: "pass" });
  const street = text.match(/\b\d{1,6}\s+[A-Z][A-Za-z0-9.' ]{2,40}?\b(Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Suite|Ste|Highway|Hwy|Court|Ct|Parkway|Pkwy)\b\.?/i)?.[0];
  const zip = text.match(/\b\d{5}(-\d{4})?\b/)?.[0];
  checks.push(
    mk(
      "Address signals",
      street && zip ? "pass" : street || zip ? "warn" : "fail",
      street && zip
        ? `Street address and ZIP found: “${street}”, ${zip}. Consistent NAP (name, address, phone) is a core local ranking factor.`
        : "Full street address + ZIP not found in the page text. Add the exact address you use on your Google Business Profile.",
      2,
    ),
  );
  if (street) items.push({ label: "Address", value: street + (zip ? `, ${zip}` : ""), status: "pass" });
  const mapsLink =
    /href\s*=\s*["'][^"']*(google\.com\/maps|maps\.google|goo\.gl\/maps|maps\.app\.goo\.gl)/i.test(html) ||
    /<iframe(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*?\bsrc\s*=\s*["'][^"']*google\.com\/maps\/embed/i.test(html);
  checks.push(
    mk("Google Maps link or embed", mapsLink ? "pass" : "warn", mapsLink ? "The page links to or embeds Google Maps — visitors can get directions in one tap." : "No Google Maps link or embedded map found. A directions link is one of the highest-converting elements on a local page."),
  );
  const hoursInSchema = /"openingHours/i.test(html);
  const hoursInText = /(open(ing)?\s*hours|mon(day)?\s*[–-]\s*fri|9\s*(am|a\.m\.)\s*[–-]\s*5\s*(pm|p\.m\.))/i.test(text);
  checks.push(
    mk(
      "Opening hours",
      hoursInSchema ? "pass" : hoursInText ? "warn" : "fail",
      hoursInSchema
        ? "Opening hours are declared in structured data (openingHours)."
        : hoursInText
          ? "Opening hours appear in the text but not in schema — add openingHours to your LocalBusiness JSON-LD."
          : "No opening hours found in schema or text. 'Open now' searches can't match this page.",
    ),
  );
  const hasRating = /"aggregateRating"/i.test(html);
  checks.push(
    mk(
      "Review / rating schema",
      hasRating ? "pass" : "warn",
      hasRating
        ? "AggregateRating schema is present — star ratings can appear in search results. (Only use it with genuine, on-page reviews.)"
        : "No AggregateRating schema. Genuine review stars in results lift local click-through noticeably.",
    ),
  );
  return finish(
    "local",
    url,
    page,
    checks,
    localTypes.length > 0 && phone
      ? "Core local signals are present: local schema, phone and address details search engines can match against your Google Business Profile."
      : "Local signals are incomplete — schema, NAP details and a Maps link are the foundations of ranking in the map pack.",
    { items },
  );
}

/* ---------------- 10. Backlink checker (outgoing profile, v1) ---------------- */

async function analyzeBacklinks(url: string, page: FetchResult): Promise<SeoToolResult> {
  const links = collectLinks(page.body, page.finalUrl);
  const external = links.filter((l) => !l.internal);
  const checks: WCheck[] = [];
  checks.push(
    mk("Outgoing external links", external.length > 0 ? "pass" : "warn", `${external.length} links on this page point to other websites. This tool audits the links you GIVE — see the note below about links you receive.`, 2),
  );
  const domains = new Map<string, number>();
  for (const l of external) domains.set(l.domain, (domains.get(l.domain) ?? 0) + 1);
  checks.push(
    mk("Unique external domains", domains.size > 0 ? "pass" : "warn", `Links point to ${domains.size} unique domain(s): ${[...domains.keys()].slice(0, 8).join(", ")}${domains.size > 8 ? "…" : ""}.`),
  );
  const nofollow = external.filter((l) => /nofollow|sponsored|ugc/.test(l.rel));
  const nfRatio = external.length ? Math.round((nofollow.length / external.length) * 100) : 0;
  checks.push(
    mk(
      "Follow vs nofollow",
      external.length === 0 ? "warn" : nfRatio <= 50 ? "pass" : "warn",
      `${external.length - nofollow.length} followed, ${nofollow.length} with rel="nofollow/sponsored/ugc" (${nfRatio}%). Paid and untrusted links should be nofollow/sponsored; editorial citations should usually be followed.`,
    ),
  );
  const emptyAnchors = external.filter((l) => l.anchor === "(no anchor text)");
  checks.push(
    mk(
      "Anchor text quality",
      emptyAnchors.length === 0 ? "pass" : "warn",
      emptyAnchors.length === 0
        ? "Every external link has readable anchor text."
        : `${emptyAnchors.length} external link(s) have no anchor text (image links without alt, or icon links) — they pass less context to the target page.`,
    ),
  );
  const httpLinks = external.filter((l) => l.href.startsWith("http://"));
  checks.push(
    mk("Links to insecure (http) pages", httpLinks.length === 0 ? "pass" : "warn", httpLinks.length === 0 ? "No outgoing links to plain-http pages." : `${httpLinks.length} external link(s) still point to http:// URLs — update them to https where the target supports it.`),
  );
  const items: SeoResultItem[] = external.slice(0, 60).map((l) => ({
    label: l.domain,
    value: `“${l.anchor.slice(0, 60)}” → ${l.href.length > 80 ? l.href.slice(0, 80) + "…" : l.href}${/nofollow|sponsored|ugc/.test(l.rel) ? ` · rel="${l.rel}"` : " · followed"}`,
    status: /nofollow|sponsored|ugc/.test(l.rel) ? "warn" : "pass",
  }));
  return finish(
    "backlinks",
    url,
    page,
    checks,
    `Outgoing profile: ${external.length} external links to ${domains.size} domains. NOTE: this audits links FROM this page. Links pointing TO your site (referring domains) live in paid link indexes (Ahrefs/Moz) — no free tool can count them honestly, so we don't fake a number.`,
    { items },
  );
}

/* ---------------- 11. Internal link checker ---------------- */

async function analyzeInternal(url: string, page: FetchResult): Promise<SeoToolResult> {
  const links = collectLinks(page.body, page.finalUrl);
  const internal = links.filter((l) => l.internal);
  const checks: WCheck[] = [];
  checks.push(
    mk("Internal links found", internal.length >= 3 ? "pass" : internal.length > 0 ? "warn" : "fail", `${internal.length} internal links on this page.`, 2),
  );
  const targets = new Map<string, number>();
  for (const l of internal) {
    const clean = l.href.split("#")[0];
    targets.set(clean, (targets.get(clean) ?? 0) + 1);
  }
  checks.push(
    mk("Unique internal targets", targets.size >= 3 ? "pass" : targets.size > 0 ? "warn" : "fail", `Links point to ${targets.size} unique page(s) on this site. A healthy page spreads equity across several relevant targets.`),
  );
  const selfLinks = internal.filter((l) => l.href.split("#")[0] === page.finalUrl.split("#")[0]);
  checks.push(
    mk("Self-links", selfLinks.length === 0 ? "pass" : "warn", selfLinks.length === 0 ? "The page does not link to itself (outside nav conventions)." : `${selfLinks.length} link(s) point back to this same URL — usually nav/logo links; body self-links waste anchor opportunities.`),
  );
  const anchors = new Map<string, number>();
  for (const l of internal) anchors.set(l.anchor.toLowerCase(), (anchors.get(l.anchor.toLowerCase()) ?? 0) + 1);
  const generic = [...anchors.entries()].filter(([a]) => ["click here", "here", "read more", "learn more", "more", "link"].includes(a));
  const genericCount = generic.reduce((s, [, n]) => s + n, 0);
  checks.push(
    mk(
      "Anchor diversity",
      genericCount === 0 ? "pass" : "warn",
      `${anchors.size} unique anchor text(s) across internal links.${genericCount ? ` ${genericCount} use generic text ("click here", "read more") — descriptive anchors tell Google what the target page is about.` : " No generic 'click here' anchors."}`,
    ),
  );
  // Spot-check up to 10 unique internal targets.
  const sample = [...targets.keys()].slice(0, 10);
  const results = await Promise.all(
    sample.map(async (u) => {
      const r = await fetchSafeOrNull(u, 32 * 1024);
      return { u, status: r ? r.status : 0 };
    }),
  );
  const broken = results.filter((r) => r.status === 0 || r.status >= 400);
  // Dead in-page anchors are broken internal links too: no fetch can see
  // them, the target either exists in this page's markup or it does not.
  const brokenFragments = findBrokenFragmentLinks(page.body, page.finalUrl);
  const brokenDetail = [
    broken.length > 0
      ? `${broken.length} of ${results.length} spot-checked internal targets are broken: ${broken.map((b) => `${b.u} (${b.status || "unreachable"})`).join("; ")}`
      : null,
    brokenFragments.length > 0
      ? `${brokenFragments.length} in-page anchor(s) point at a fragment with no matching id/name target on this page: ${brokenFragments.join(", ")}`
      : null,
  ].filter(Boolean);
  checks.push(
    mk(
      "Broken internal links (spot check)",
      brokenDetail.length === 0 ? "pass" : "fail",
      brokenDetail.length === 0
        ? `All ${results.length} spot-checked internal targets respond with a success/redirect status, and no dead in-page anchors (#section links without a matching id/name) were found.`
        : `${brokenDetail.join(". ")}.`,
      2,
    ),
  );
  const items: SeoResultItem[] = [...targets.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([href, count]) => {
      const sampleRes = results.find((r) => r.u === href);
      const anchorsFor = internal.filter((l) => l.href.split("#")[0] === href).map((l) => l.anchor);
      return {
        label: href,
        value: `${count} link(s) · anchors: ${[...new Set(anchorsFor)].slice(0, 3).join(" / ")}${sampleRes ? ` · HTTP ${sampleRes.status || "error"}` : ""}`,
        status: sampleRes && (sampleRes.status === 0 || sampleRes.status >= 400) ? "fail" : "pass",
      };
    });
  for (const fragment of brokenFragments) {
    items.push({
      label: fragment,
      value: "in-page anchor · no matching id/name target on this page",
      status: "fail",
    });
  }
  return finish(
    "internal",
    url,
    page,
    checks,
    `${internal.length} internal links to ${targets.size} unique targets; ${broken.length + brokenFragments.length} broken in the spot check.`,
    { items },
  );
}

/* ---------------- 12. Competitor comparison ---------------- */

interface PageProfile {
  label: string;
  finalUrl: string;
  status: number;
  ms: number;
  title: string | null;
  titleLen: number;
  descLen: number;
  words: number;
  h1: number;
  h2: number;
  schemaTypes: string[];
  internal: number;
  external: number;
  images: number;
  missingAlt: number;
  htmlKb: number;
  score: number;
}

function titleDistance(length: number): number {
  // A missing title should never beat a present but overlong one.
  return length === 0 ? Infinity : Math.max(30 - length, length - 60, 0);
}

function compareTitleLengths(ours: number, theirs: number): WCheck {
  const a = titleDistance(ours);
  const b = titleDistance(theirs);
  const verdict = a === b ? "tied" : a < b ? "you're ahead" : "competitor is ahead";
  return mk(
    "Title length",
    a <= b ? "pass" : a <= 10 ? "warn" : "fail",
    `You: ${ours} chars · Competitor: ${theirs} chars (aim for 30–60) — ${verdict}.`,
  );
}

function profileScore(p: Omit<PageProfile, "score" | "label">): number {
  let s = 0;
  if (p.status === 200) s += 20;
  if (titleDistance(p.titleLen) === 0) s += 15;
  else if (p.title) s += 7;
  if (p.descLen >= 120 && p.descLen <= 160) s += 15;
  else if (p.descLen > 0) s += 7;
  if (p.words >= 600) s += 20;
  else if (p.words >= 300) s += 12;
  else if (p.words >= 100) s += 5;
  if (p.h1 === 1) s += 10;
  if (p.schemaTypes.length > 0) s += 10;
  if (p.ms < 1000) s += 10;
  else if (p.ms < 2500) s += 5;
  return s;
}

function buildProfile(label: string, page: FetchResult): PageProfile {
  const html = page.body;
  const title = getTitle(html);
  const desc = getMeta(html, "description");
  const text = visibleText(html);
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const types = schemaTypeSet(collectSchemaNodes(readJsonLd(html).parsed));
  const links = countLinks(html, page.finalUrl);
  const images = collectImages(html, page.finalUrl);
  const base = {
    finalUrl: page.finalUrl,
    status: page.status,
    ms: page.ms,
    title,
    titleLen: title?.length ?? 0,
    descLen: desc?.length ?? 0,
    words,
    h1: tagContents(stripNonRenderedBlocks(html), "h1").length,
    h2: tagContents(stripNonRenderedBlocks(html), "h2").length,
    schemaTypes: [...types].sort(),
    internal: links.internal,
    external: links.external,
    images: images.length,
    missingAlt: images.filter((i) => i.alt === null || i.alt.trim() === "").length,
    htmlKb: Math.round(html.length / 1024),
  };
  return { label, ...base, score: profileScore(base) };
}

async function analyzeCompetitor(url: string, page: FetchResult, url2: string): Promise<SeoToolResult> {
  const target2 = normalizeUrl(url2);
  if (!target2) {
    const error = urlHasCredentials(url2) ? `Competitor URL: ${CREDENTIALS_ERROR}` : "The competitor URL doesn't look valid. Enter both URLs in full.";
    return { tool: "competitor", url, finalUrl: page.finalUrl, fetchedAt: new Date().toISOString(), score: 0, checks: [], summary: "", error };
  }
  let page2: FetchResult;
  try {
    page2 = await fetchSafe(target2);
  } catch (e) {
    return { tool: "competitor", url, finalUrl: page.finalUrl, fetchedAt: new Date().toISOString(), score: 0, checks: [], summary: "", error: e instanceof SeoFetchError ? e.message : "Could not fetch the competitor URL." };
  }
  const a = buildProfile("Your page", page);
  const b = buildProfile("Competitor", page2);
  const cmp = (label: string, av: number, bv: number, higherBetter = true, fmt: (n: number) => string = (n) => String(n)): WCheck => {
    const win = higherBetter ? av > bv : av < bv;
    const tie = av === bv;
    return mk(
      label,
      tie ? "pass" : win ? "pass" : Math.abs(av - bv) <= Math.max(1, Math.round(Math.max(av, bv) * 0.25)) ? "warn" : "fail",
      `You: ${fmt(av)} · Competitor: ${fmt(bv)}${tie ? " — tied." : win ? " — you're ahead." : " — competitor is ahead."}`,
    );
  };
  const checks: WCheck[] = [
    mk("Overall score", a.score >= b.score ? "pass" : "warn", `Your page scores ${a.score}/100 vs the competitor's ${b.score}/100 on the same on-page rubric.`, 3),
    cmp("Response time", a.ms, b.ms, false, (n) => `${n.toLocaleString()} ms`),
    cmp("Word count", a.words, b.words, true, (n) => n.toLocaleString()),
    compareTitleLengths(a.titleLen, b.titleLen),
    mk("Meta description", a.descLen > 0 && b.descLen === 0 ? "pass" : a.descLen === 0 ? "fail" : "pass", `You: ${a.descLen} chars · Competitor: ${b.descLen} chars.`),
    mk("H1 headings", a.h1 === 1 ? "pass" : "warn", `You: ${a.h1} H1 · Competitor: ${b.h1} H1 (exactly one each is ideal).`),
    cmp("H2 sections", a.h2, b.h2),
    cmp("Schema types", a.schemaTypes.length, b.schemaTypes.length),
    cmp("Internal links", a.internal, b.internal),
    cmp("Images", a.images, b.images),
    mk("Images missing alt", a.missingAlt <= b.missingAlt ? "pass" : "warn", `You: ${a.missingAlt} missing alt · Competitor: ${b.missingAlt}.`),
  ];
  const items: SeoResultItem[] = [
    { label: "Title", value: `You: “${a.title ?? "—"}” · Competitor: “${b.title ?? "—"}”` },
    { label: "Schema types", value: `You: ${a.schemaTypes.join(", ") || "none"} · Competitor: ${b.schemaTypes.join(", ") || "none"}` },
    { label: "Final URLs", value: `You: ${a.finalUrl} · Competitor: ${b.finalUrl}` },
  ];
  const result = finish(
    "competitor",
    url,
    page,
    checks,
    a.score >= b.score
      ? `Your page edges this comparison ${a.score} vs ${b.score}. Defend the lead: keep the content deeper and the schema richer than theirs.`
      : `The competitor leads ${b.score} vs ${a.score}. The rows above show exactly where: work down the red rows first.`,
    { items },
  );
  result.score = a.score; // headline score = your page's rubric score, matching the table
  result.compare = {
    aLabel: `Your page (${a.score}/100)`,
    bLabel: `Competitor (${b.score}/100)`,
    scoreA: a.score,
    scoreB: b.score,
    rows: [
      { label: "Response time", a: `${a.ms.toLocaleString()} ms`, b: `${b.ms.toLocaleString()} ms` },
      { label: "Title length", a: `${a.titleLen} chars`, b: `${b.titleLen} chars` },
      { label: "Meta description", a: `${a.descLen} chars`, b: `${b.descLen} chars` },
      { label: "Word count", a: a.words.toLocaleString(), b: b.words.toLocaleString() },
      { label: "H1 / H2 headings", a: `${a.h1} / ${a.h2}`, b: `${b.h1} / ${b.h2}` },
      { label: "Schema types", a: String(a.schemaTypes.length), b: String(b.schemaTypes.length) },
      { label: "Internal / external links", a: `${a.internal} / ${a.external}`, b: `${b.internal} / ${b.external}` },
      { label: "Images (missing alt)", a: `${a.images} (${a.missingAlt})`, b: `${b.images} (${b.missingAlt})` },
      { label: "HTML size", a: `${a.htmlKb} KB`, b: `${b.htmlKb} KB` },
    ],
  };
  return result;
}

/* ---------------- 13. Content brief generator ---------------- */

/**
 * A case-insensitive pattern for `keyword` as a whole word or phrase: no
 * letter or digit may touch either end, and its words may be separated by
 * any run of whitespace. A plain substring test let "cat" match inside
 * "category", so a page that never uses the keyword got occurrences, a
 * density and passing placement checks (#248).
 */
function keywordPattern(keyword: string): RegExp | null {
  const words = keyword.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const phrase = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "giu");
}

/** How many times `keyword` appears in `text` as a whole word or phrase. */
export function countKeyword(text: string, keyword: string): number {
  const re = keywordPattern(keyword);
  return re ? (text.match(re)?.length ?? 0) : 0;
}

/** Whether `text` contains `keyword` as a whole word or phrase. */
export function hasKeyword(text: string, keyword: string): boolean {
  return countKeyword(text, keyword) > 0;
}

async function analyzeBrief(keywordRaw: string, page: FetchResult | null, url: string): Promise<SeoToolResult> {
  const keyword = keywordRaw.trim();
  const cap = keyword.charAt(0).toUpperCase() + keyword.slice(1);
  const outline = [
    `${cap}: what it is and why it matters`,
    `How ${keyword} works (step by step)`,
    `Benefits of ${keyword} — who it is for`,
    `${cap}: costs, pricing and what affects them`,
    `Common ${keyword} mistakes to avoid`,
    `How to choose the right ${keyword} option`,
    `${cap} checklist before you start`,
    `Frequently asked questions about ${keyword}`,
  ];
  const questions = [
    `What is ${keyword}?`,
    `How much does ${keyword} cost?`,
    `How long does ${keyword} take?`,
    `What are the benefits of ${keyword}?`,
    `What mistakes should I avoid with ${keyword}?`,
    `How do I choose the best ${keyword}?`,
  ];
  const checks: WCheck[] = [];
  let currentWords = 0;
  if (page) {
    const html = page.body;
    const title = (getTitle(html) ?? "").toLowerCase();
    const headingHtml = stripNonRenderedBlocks(html);
    const h1s = tagContents(headingHtml, "h1").map((h) => h.toLowerCase());
    const h2s = tagContents(headingHtml, "h2").map((h) => h.toLowerCase());
    const text = visibleText(html);
    currentWords = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const occurrences = countKeyword(text, keyword);
    const density = currentWords ? ((occurrences / currentWords) * 100).toFixed(2) : "0";
    checks.push(mk("Keyword in title", hasKeyword(title, keyword) ? "pass" : "fail", hasKeyword(title, keyword) ? `The title contains “${keyword}”.` : `The title does not contain “${keyword}” — rewrite it around the keyword.`, 2));
    checks.push(mk("Keyword in H1", h1s.some((h) => hasKeyword(h, keyword)) ? "pass" : "fail", h1s.some((h) => hasKeyword(h, keyword)) ? "The H1 contains the keyword." : `No H1 contains “${keyword}” (H1s found: ${h1s.length}).`, 2));
    checks.push(mk("Keyword in H2s", h2s.some((h) => hasKeyword(h, keyword)) ? "pass" : "warn", h2s.some((h) => hasKeyword(h, keyword)) ? "At least one H2 contains the keyword or a close variant." : "No H2 mentions the keyword — weave it into 2–3 section headings naturally."));
    checks.push(
      mk("Keyword density", occurrences > 0 && Number(density) <= 2.5 ? "pass" : occurrences === 0 ? "fail" : "warn", `“${keyword}” appears ${occurrences} time(s) in ${currentWords.toLocaleString()} words (${density}% density). 0.5–2% is a natural range; never stuff.`),
    );
    checks.push(
      mk("Current word count", currentWords >= 1500 ? "pass" : currentWords >= 800 ? "warn" : "fail", `The page currently has ${currentWords.toLocaleString()} words. The brief below targets beating that by a clear margin.`, 2),
    );
  } else {
    checks.push(mk("Mode", "warn", "Template brief — no URL was provided, so this is a from-scratch brief. Add your page URL to get a gap analysis against your current content."));
  }
  const targetWords = page ? Math.max(1500, Math.round(currentWords * 1.3)) : 1800;
  const items: SeoResultItem[] = [
    { label: "Target keyword", value: keyword },
    { label: "Recommended title", value: `${cap}: The Complete Guide (2026)` },
    { label: "Recommended H1", value: cap },
    { label: "Target word count", value: `${targetWords.toLocaleString()}+ words (deeper than the typical competing page)` },
    ...outline.map((h, i) => ({ label: `H2 #${i + 1}`, value: h })),
    ...questions.map((q, i) => ({ label: `Question to answer #${i + 1}`, value: q })),
    { label: "Schema to add", value: "Article + FAQPage (use the questions above) + BreadcrumbList" },
    { label: "Internal links", value: "Link in from 3–5 related pages with descriptive anchors; link out to your service/tool page" },
    { label: "Media", value: "3+ original images or screenshots with keyword-aware alt text; one comparison table" },
  ];
  const base: SeoToolResult = {
    tool: "brief",
    url: url || keyword,
    finalUrl: page ? page.finalUrl : "",
    fetchedAt: new Date().toISOString(),
    score: 0,
    checks: [],
    summary: page
      ? `Brief for “${keyword}” built from your live page (${currentWords.toLocaleString()} words today). Target: ${targetWords.toLocaleString()}+ words with the outline below.`
      : `Template brief for “${keyword}”: ${targetWords.toLocaleString()}+ words, the H2 outline and the questions below.`,
    items,
  };
  const max = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + c.weight * c.earned, 0);
  base.score = max ? Math.round((got / max) * 100) : 70;
  base.checks = checks.map(({ label, status, detail }) => ({ label, status, detail }));
  return base;
}

/* ---------------- 19. Keyword traffic ---------------- */

export type KeywordIntent = "informational" | "commercial" | "transactional" | "navigational" | "mixed";

// Intent signal words, from the Keyword Research Agent playbook
// (agents/SKILL.md): BOFU queries carry cost / price / best / vs /
// near me / hire; question and guide words mark informational intent.
const KEYWORD_INTENT_SIGNALS: { intent: KeywordIntent; words: string[] }[] = [
  { intent: "informational", words: ["how", "what", "why", "when", "where", "guide", "guides", "tutorial", "tips", "examples", "meaning", "definition", "ideas", "steps"] },
  { intent: "commercial", words: ["best", "top", "review", "reviews", "compare", "comparison", "vs", "versus", "alternative", "alternatives"] },
  { intent: "transactional", words: ["buy", "price", "pricing", "cost", "costs", "cheap", "discount", "deal", "order", "hire", "quote", "near me"] },
  { intent: "navigational", words: ["login", "sign in", "download", "official", "app"] },
];

/**
 * The intent signal words a keyword contains, grouped by category. The
 * keyword is split into words on anything that isn't a letter or digit, so
 * punctuation and hyphens don't hide a signal: "buy shoes?", "(best) tools"
 * and "plumber near-me" read as "buy", "best" and "near me" (#249).
 */
export function keywordIntentSignals(keyword: string): { intent: KeywordIntent; words: string[] }[] {
  const tokens = keyword.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kw = ` ${tokens.join(" ")} `;
  return KEYWORD_INTENT_SIGNALS.map(({ intent, words }) => ({
    intent,
    words: words.filter((w) => kw.includes(` ${w} `)),
  })).filter((s) => s.words.length > 0);
}

/** Search intent read from the keyword's wording alone — no volume data involved. */
export function classifyKeywordIntent(keyword: string): KeywordIntent {
  const found = keywordIntentSignals(keyword);
  if (found.length === 0) return "informational";
  if (found.length > 1) return "mixed";
  return found[0].intent;
}

async function analyzeKeywordTraffic(keywordRaw: string, page: FetchResult | null, url: string): Promise<SeoToolResult> {
  const keyword = keywordRaw.trim();
  const kw = keyword.toLowerCase();
  const cap = keyword.charAt(0).toUpperCase() + keyword.slice(1);
  const words = keyword.split(/\s+/).filter(Boolean);
  const intent = classifyKeywordIntent(keyword);
  const signals = keywordIntentSignals(keyword);
  const slug = kw.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const checks: WCheck[] = [];
  checks.push(
    mk(
      "Keyword length",
      words.length >= 2 && words.length <= 4 ? "pass" : "warn",
      words.length === 1
        ? `“${keyword}” is a single word — broad head terms are the hardest to rank for and the vaguest to write for. Add a qualifier (audience, place or problem) to make it targetable.`
        : words.length <= 4
          ? `“${keyword}” is ${words.length} words — a focused phrase a single page can own.`
          : `“${keyword}” is ${words.length} words — very specific, so a page can match it exactly, but expect thin demand for the exact phrase; cover its shorter parent topic too.`,
    ),
  );
  const looksLikeUrl = /https?:\/\/|www\./.test(keyword);
  const badShape = keyword.length > 60 || looksLikeUrl || /[<>\/\\#?=]/.test(keyword);
  checks.push(
    mk(
      "Keyword shape",
      badShape ? "warn" : "pass",
      keyword.length > 60
        ? `The keyword is ${keyword.length} characters — over 60 is unlikely to be typed as one query; shorten it to the core phrase.`
        : looksLikeUrl
          ? "That looks like a URL, not a keyword — enter the phrase searchers type, without the domain."
          : `“${keyword}” reads as a plain search phrase — no URL or markup characters to confuse matching.`,
    ),
  );
  const intentDetail =
    signals.length > 0
      ? `Reads as ${intent} intent — signal word(s): ${signals.map((sg) => `${sg.intent} (${sg.words.join(", ")})`).join("; ")}. Match the page type to it: ${intent === "transactional" ? "a service or pricing page" : intent === "commercial" ? "a comparison or best-of page" : intent === "navigational" ? "the brand's own page" : intent === "mixed" ? "one clear page type — mixed signals mean searchers want different things" : "a guide that answers the question"}.`
      : "No buying, comparison or question signal words — reads as a plain informational topic, so a guide that answers the question is the right page type.";
  checks.push(mk("Search intent", "pass", intentDetail));
  let currentWords = 0;
  let occurrences = 0;
  let density = "0";
  if (page) {
    const html = page.body;
    const title = (getTitle(html) ?? "").toLowerCase();
    const h1s = tagContents(html, "h1").map((h) => h.toLowerCase());
    const h2s = tagContents(html, "h2").map((h) => h.toLowerCase());
    const meta = (getMeta(html, "description") ?? "").toLowerCase();
    const text = visibleText(html);
    currentWords = text ? text.split(/\s+/).filter(Boolean).length : 0;
    occurrences = countKeyword(text, keyword);
    density = currentWords ? ((occurrences / currentWords) * 100).toFixed(2) : "0";
    const first100 = text.split(/\s+/).filter(Boolean).slice(0, 100).join(" ").toLowerCase();
    checks.push(mk("Keyword in title", hasKeyword(title, keyword) ? "pass" : "fail", hasKeyword(title, keyword) ? `The title contains “${keyword}”.` : `The title does not contain “${keyword}” — a page cannot rank for a phrase its title never names.`, 2));
    checks.push(mk("Keyword in H1", h1s.some((h) => hasKeyword(h, keyword)) ? "pass" : "fail", h1s.some((h) => hasKeyword(h, keyword)) ? "The H1 contains the keyword." : `No H1 contains “${keyword}” (H1s found: ${h1s.length}).`, 2));
    checks.push(mk("Keyword in meta description", hasKeyword(meta, keyword) ? "pass" : "warn", hasKeyword(meta, keyword) ? "The meta description names the keyword — the snippet reads as relevant to the query." : "The meta description never names the keyword — the snippet will read as off-topic for this query."));
    const slugInUrl = slug !== "" && page.finalUrl.toLowerCase().includes(slug);
    checks.push(mk("Keyword in URL", slugInUrl ? "pass" : "warn", slugInUrl ? `The page URL contains the keyword slug “${slug}”.` : `The page URL does not contain “${slug}” — a keyword-bearing slug is a small, durable ranking signal.`));
    checks.push(mk("Keyword in H2s", h2s.some((h) => hasKeyword(h, keyword)) ? "pass" : "warn", h2s.some((h) => hasKeyword(h, keyword)) ? "At least one H2 contains the keyword." : "No H2 mentions the keyword — weave it into 2–3 section headings naturally."));
    checks.push(mk("Keyword in first 100 words", hasKeyword(first100, keyword) ? "pass" : "warn", hasKeyword(first100, keyword) ? "The keyword appears in the first 100 words — readers and crawlers meet it immediately." : "The keyword never appears in the first 100 words — open with the topic instead of burying it."));
    checks.push(
      mk("Keyword density", occurrences > 0 && Number(density) <= 2.5 ? "pass" : occurrences === 0 ? "fail" : "warn", `“${keyword}” appears ${occurrences} time(s) in ${currentWords.toLocaleString()} words (${density}% density). 0.5–2% is a natural range; never stuff.`),
    );
    checks.push(
      mk("Current word count", currentWords >= 800 ? "pass" : currentWords >= 300 ? "warn" : "fail", `The page has ${currentWords.toLocaleString()} words. Thin pages rarely win a contested keyword — depth is how you out-cover the pages already ranking.`),
    );
  } else {
    checks.push(mk("Mode", "warn", "Keyword-only check — no URL was provided, so no live ranking signals were measured. Add your page URL to check the keyword against your live page."));
  }
  const items: SeoResultItem[] = [
    { label: "Target keyword", value: keyword },
    { label: "Detected intent", value: signals.length > 0 ? `${intent} (${signals.map((sg) => sg.words.join(", ")).join(", ")})` : `${intent} (no signal words)` },
    { label: "Keyword length", value: `${words.length} word(s), ${keyword.length} characters` },
    { label: "Suggested title", value: `${cap}: The Complete Guide` },
    { label: "Suggested H1", value: cap },
    { label: "Search volume", value: "Not reported — this repo has no keyword-volume API, and figures are never guessed. Judge demand by intent and specificity, then verify in Search Console." },
  ];
  if (page) {
    items.push({ label: "Occurrences on page", value: `${occurrences} in ${currentWords.toLocaleString()} words (${density}% density)` });
  }
  const base: SeoToolResult = {
    tool: "keyword-traffic",
    url: url || keyword,
    finalUrl: page ? page.finalUrl : "",
    fetchedAt: new Date().toISOString(),
    score: 0,
    checks: [],
    summary: page
      ? `“${keyword}” (${intent} intent): ${occurrences} mention(s) across ${currentWords.toLocaleString()} words (${density}% density) — ${failCount(checks) === 0 ? "the page is set up for this keyword." : `${failCount(checks)} check(s) need work — see below.`}`
      : `“${keyword}” reads as ${intent} intent. No URL was provided, so this is a keyword-only read — add your page URL for the live ranking-signal checks.`,
    items,
  };
  const max = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + c.weight * c.earned, 0);
  base.score = max ? Math.round((got / max) * 100) : 70;
  base.checks = checks.map(({ label, status, detail }) => ({ label, status, detail }));
  return base;
}

/* ---------------- dispatcher ---------------- */

export interface SeoCheckInput {
  url?: string;
  url2?: string;
  keyword?: string;
}

/* ---------------- 14. Heading structure ---------------- */

export interface HeadingInfo {
  level: number;
  text: string;
}

function stripNonRenderedBlocks(html: string): string {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|noscript|template|svg)(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>/gi, " ");
}

export function collectHeadings(html: string): HeadingInfo[] {
  const headingHtml = stripNonRenderedBlocks(html);
  const out: HeadingInfo[] = [];
  const re = /<h([1-6])(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(headingHtml))) {
    out.push({ level: Number(m[1]), text: stripTags(m[2]).replace(/\s+/g, " ").trim() });
  }
  return out;
}

async function analyzeHeadings(url: string, page: FetchResult): Promise<SeoToolResult> {
  const headings = collectHeadings(page.body);
  const checks: WCheck[] = [];
  const h1s = headings.filter((h) => h.level === 1);
  checks.push(
    mk(
      "Exactly one H1",
      h1s.length === 1 ? "pass" : h1s.length === 0 ? "fail" : "warn",
      h1s.length === 1
        ? `One H1: “${h1s[0].text.slice(0, 80)}”.`
        : h1s.length === 0
          ? "No H1 on the page — the main topic is never stated in a heading."
          : `${h1s.length} H1 elements compete for the page's main topic.`,
      3,
    ),
  );
  let skips = 0;
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level > headings[i - 1].level + 1) skips++;
  }
  checks.push(
    mk(
      "Hierarchy has no skipped levels",
      headings.length === 0 ? "fail" : skips === 0 ? "pass" : "warn",
      headings.length === 0
        ? "No headings at all — nothing structures this content for readers or crawlers."
        : skips === 0
          ? "Heading levels nest cleanly (H1 → H2 → H3 …) with no jumps."
          : `${skips} place(s) skip a level (e.g. H2 straight to H4), which breaks the document outline.`,
      2,
    ),
  );
  const empty = headings.filter((h) => h.text === "").length;
  checks.push(
    mk(
      "No empty headings",
      empty === 0 ? "pass" : "fail",
      empty === 0 ? "Every heading carries text." : `${empty} heading element(s) are empty.`,
    ),
  );
  const long = headings.filter((h) => h.text.length > 100).length;
  checks.push(
    mk(
      "Heading length is scannable",
      long === 0 ? "pass" : "warn",
      long === 0
        ? "All headings are under 100 characters."
        : `${long} heading(s) run over 100 characters — paragraphs wearing a heading tag.`,
    ),
  );
  const items: SeoResultItem[] = headings.slice(0, 60).map((h) => ({
    label: `${"  ".repeat(h.level - 1)}H${h.level}`,
    value: h.text === "" ? "(empty)" : h.text.slice(0, 110),
    status: h.level === 1 && h1s.length !== 1 ? "warn" : "pass",
  }));
  return finish(
    "headings",
    url,
    page,
    checks,
    `${headings.length} headings audited: ${h1s.length} H1, ${skips} skipped level(s), ${empty} empty.`,
    { items },
  );
}

/* ---------------- 15. Readability ---------------- */

export function extractVisibleText(html: string): string {
  // stripNonRenderedBlocks also drops HTML comments, which this used to
  // keep: draft notes in a comment inflated the word and sentence counts
  // behind the readability scores (#212).
  // stripTags already decodes entities once; decoding again here would
  // double-decode "&amp;lt;" to "<" (#213).
  return stripTags(stripNonRenderedBlocks(html));
}

const HTML_ENTITY_CHARS: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  agrave: "à",
  aacute: "á",
  acirc: "â",
  atilde: "ã",
  auml: "ä",
  aring: "å",
  aelig: "æ",
  ccedil: "ç",
  egrave: "è",
  eacute: "é",
  ecirc: "ê",
  euml: "ë",
  igrave: "ì",
  iacute: "í",
  icirc: "î",
  iuml: "ï",
  ntilde: "ñ",
  ograve: "ò",
  oacute: "ó",
  ocirc: "ô",
  otilde: "õ",
  ouml: "ö",
  oslash: "ø",
  ugrave: "ù",
  uacute: "ú",
  ucirc: "û",
  uuml: "ü",
  yacute: "ý",
  yuml: "ÿ",
  szlig: "ß",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201A",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bdquo: "\u201E",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  deg: "\u00B0",
  plusmn: "\u00B1",
  times: "\u00D7",
  divide: "\u00F7",
  middot: "\u00B7",
  bull: "\u2022",
  laquo: "\u00AB",
  raquo: "\u00BB",
  cent: "\u00A2",
  pound: "\u00A3",
  yen: "\u00A5",
  euro: "\u20AC",
  sect: "\u00A7",
  para: "\u00B6",
  dagger: "\u2020",
  permil: "\u2030",
  prime: "\u2032",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  shy: "\u00AD",
  frac12: "\u00BD",
  frac14: "\u00BC",
  frac34: "\u00BE",
  sup1: "\u00B9",
  sup2: "\u00B2",
  sup3: "\u00B3",
  micro: "\u00B5",
  iexcl: "\u00A1",
  iquest: "\u00BF",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (entity, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // NUL, lone surrogates and out-of-range code points are not valid
      // characters; browsers substitute U+FFFD for them.
      const valid = Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : "\uFFFD";
    }
    const key = body.toLowerCase();
    const decoded = Object.prototype.hasOwnProperty.call(HTML_ENTITY_CHARS, key) ? HTML_ENTITY_CHARS[key] : undefined;
    if (!decoded) return entity;
    return body[0] === body[0].toUpperCase() ? decoded.toUpperCase() : decoded;
  });
}

const ENGLISH_STOPWORDS = new Set(["the", "and", "of", "to", "in", "is", "for", "with", "on", "that", "this", "are", "as", "by", "an", "be", "or", "it", "i", "a", "we", "you", "my", "our", "your", "at", "am"]);
const NON_ENGLISH_STOPWORDS: Record<string, string[]> = {
  es: ["el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "es", "para", "con", "por", "del"],
  id: ["dan", "yang", "di", "ini", "itu", "dengan", "untuk", "adalah", "dari", "pada", "tidak", "akan", "juga"],
  pt: ["o", "a", "os", "as", "de", "que", "e", "em", "um", "uma", "para", "com", "por", "do", "da"],
  fr: ["le", "la", "les", "de", "des", "et", "est", "pour", "avec", "dans", "que", "qui", "une", "du"],
  de: ["der", "die", "das", "und", "ist", "für", "mit", "den", "von", "zu", "im", "ein", "eine", "nicht"],
  nl: ["de", "het", "een", "en", "van", "ik", "te", "dat", "die", "in", "is", "op", "met", "voor"],
  it: ["il", "lo", "la", "i", "gli", "le", "di", "che", "e", "in", "un", "una", "per", "con", "del"],
};

export function detectNonEnglishText(text: string, lang?: string | null): boolean {
  const primaryLang = lang?.trim().toLowerCase().split(/[-_]/)[0];
  if (primaryLang && primaryLang !== "en") return true;
  const decoded = decodeHtmlEntities(text).normalize("NFC");
  const letters = decoded.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  const nonLatin = letters.filter((ch) => !/\p{Script=Latin}/u.test(ch)).length;
  if (nonLatin / letters.length >= 0.1) return true;
  const words = decoded.toLowerCase().match(/\p{L}+/gu) ?? [];
  const englishHits = words.filter((w) => ENGLISH_STOPWORDS.has(w)).length;
  const nonEnglishScores = Object.values(NON_ENGLISH_STOPWORDS).map((stopwords) => {
    const hits = words.filter((w) => stopwords.includes(w));
    return { hits: hits.length, distinct: new Set(hits).size };
  });
  const bestNonEnglishHits = Math.max(...nonEnglishScores.map((s) => s.hits));
  const accented = letters.filter((ch) => /[\u00C0-\u024F\u1E00-\u1EFF]/.test(ch)).length;
  if (accented >= 2 && accented / letters.length >= 0.02) {
    return !(englishHits >= 2 && englishHits > bestNonEnglishHits);
  }
  if (words.length < 8) return false;
  // All stopword thresholds must be met by one language: taking the max
  // hits and max distinct count independently would let two languages
  // combine to pass (e.g. Italian "per" x3 plus Dutch "die"/"is").
  return nonEnglishScores.some(
    (s) => s.hits >= 3 && s.distinct >= 2 && s.hits / words.length >= 0.08 && s.hits > englishHits,
  );
}

export function extractPageLanguage(html: string): string | null {
  const htmlTag = html.match(/<html(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/i)?.[0];
  const exactAttr = (tag: string, name: string): string | null => {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
    return m ? m[1] ?? m[2] ?? m[3] ?? null : null;
  };
  const lang = htmlTag ? exactAttr(htmlTag, "lang") ?? exactAttr(htmlTag, "xml:lang") : null;
  if (lang) return lang;
  const metaRe = /<meta(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(html))) {
    const name = (attr(m[0], "name") ?? attr(m[0], "http-equiv") ?? "").toLowerCase();
    if (name === "language" || name === "content-language") {
      return attr(m[0], "content");
    }
  }
  return null;
}

export function countSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const groups = w.replace(/e$/, "").match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Spanish syllable counter. Spanish vowel groups follow different rules
 * from English: two strong vowels (a, e, o) in a row are a hiatus (two
 * syllables, e.g. "teatro"), an accented weak vowel (í, ú) breaks a
 * diphthong ("día", "país"), a trailing y joins the previous vowel
 * ("rey"), and an intervocalic h acts as a syllable boundary ("prohibir"
 * is three syllables).
 */
export function countSyllablesEs(word: string): number {
  const w = word.toLowerCase().replace(/[^a-záéíóúüñ]/g, "");
  if (!w) return 0;
  const vowels = "aeiouáéíóúü";
  const strong = "aeoáéó";
  let count = 0;
  let inGroup = false;
  let prevStrong = false;
  let prevWeakAccented = false;
  const chars = [...w];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    // A trailing y after a vowel joins the diphthong: rey, hoy, buey.
    if (ch === "y" && i === chars.length - 1 && inGroup) continue;
    if (!vowels.includes(ch)) {
      inGroup = false;
      prevStrong = false;
      prevWeakAccented = false;
      continue;
    }
    const weakAccented = ch === "í" || ch === "ú";
    const isStrong = strong.includes(ch);
    if (!inGroup) {
      count++;
    } else if (weakAccented || prevWeakAccented) {
      // An accented weak vowel breaks the diphthong: día, país, río.
      count++;
    } else if (isStrong && prevStrong) {
      // Two strong vowels are a hiatus: teatro, poeta, aéreo.
      count++;
    }
    inGroup = true;
    prevStrong = isStrong;
    prevWeakAccented = weakAccented;
  }
  return Math.max(1, count);
}

export type DetectedLanguage = "en" | "es" | "other";

/**
 * Best-effort language detection for readability calibration. "other" is
 * text dominated by a non-Latin script (Arabic, CJK, Cyrillic, ...), where
 * syllable counting is meaningless. "es" is Spanish, signalled by ñ, ¿, ¡
 * or a high ratio of accented words. Anything else is treated as English.
 * Accent-free Spanish is indistinguishable from English by this heuristic
 * and falls back to "en".
 */
export function detectTextLanguage(text: string): DetectedLanguage {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return "en";
  const nonLatin = letters.filter((ch) => !/\p{Script=Latin}/u.test(ch)).length;
  if (nonLatin / letters.length > 0.2) return "other";
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "en";
  if (/[ñÑ¿¡]/.test(text)) return "es";
  const accented = words.filter((w) => /[àáâãäåèéêëìíîïòóôõöùúûüýÿ]/i.test(w)).length;
  if (accented / words.length >= 0.05) return "es";
  return "en";
}

export interface ReadabilityStats {
  words: number;
  sentences: number;
  syllables: number;
  flesch: number;
  grade: number;
  avgSentenceWords: number;
  nonEnglish: boolean;
  /** Detected language of the text: English, Spanish, or non-Latin script. */
  language: DetectedLanguage;
}

export function readabilityStats(text: string, lang?: string | null): ReadabilityStats {
  const words = text.split(/\s+/).filter(Boolean);
  const sentences = Math.max(
    1,
    text.split(/[.!?]+/).filter((s) => s.trim().length > 0).length,
  );
  const primaryLang = lang?.trim().toLowerCase().split(/[-_]/)[0];
  const language: DetectedLanguage = primaryLang === "es" ? "es" : detectTextLanguage(text);
  const counter = language === "es" ? countSyllablesEs : countSyllables;
  const syllables = words.reduce((s, w) => s + counter(w), 0);
  const n = words.length;
  const flesch = n ? 206.835 - 1.015 * (n / sentences) - 84.6 * (syllables / n) : 0;
  const grade = n ? 0.39 * (n / sentences) + 11.8 * (syllables / n) - 15.59 : 0;
  return {
    words: n,
    sentences,
    syllables,
    flesch: Math.round(flesch),
    grade: Math.round(grade * 10) / 10,
    avgSentenceWords: n ? Math.round((n / sentences) * 10) / 10 : 0,
    nonEnglish: detectNonEnglishText(text, lang),
    language,
  };
}

async function analyzeReadability(url: string, page: FetchResult): Promise<SeoToolResult> {
  const stats = readabilityStats(extractVisibleText(page.body), extractPageLanguage(page.body));
  const checks: WCheck[] = [];
  checks.push(
    mk(
      "Enough content to judge",
      stats.words >= 300 ? "pass" : stats.words >= 100 ? "warn" : "fail",
      `${stats.words} words of visible text. Thin pages struggle to rank and to be cited.`,
      2,
    ),
  );
  checks.push(
    mk(
      "Flesch reading ease",
      stats.flesch >= 60 ? "pass" : stats.flesch >= 40 ? "warn" : "fail",
      `Score ${stats.flesch}/100. 60+ reads easily for a general audience; below 40 is academic-density prose.`,
      3,
    ),
  );
  checks.push(
    mk(
      "Sentence length",
      stats.avgSentenceWords <= 20 ? "pass" : stats.avgSentenceWords <= 25 ? "warn" : "fail",
      `Average ${stats.avgSentenceWords} words per sentence across ${stats.sentences} sentences. Long sentences are where readers (and AI summarizers) drop off.`,
      2,
    ),
  );
  checks.push(
    mk(
      "Reading grade level",
      stats.grade <= 9 ? "pass" : stats.grade <= 12 ? "warn" : "fail",
      `Flesch–Kincaid grade ${stats.grade}. Web content that converts usually sits at grade 7–9.`,
    ),
  );
  if (stats.nonEnglish || stats.language !== "en") {
    checks.push(
      mk(
        "Language calibration",
        "warn",
        stats.language === "es"
          ? "Text detected as Spanish. Syllables use Spanish vowel-group rules, but the Flesch score itself is English-calibrated — treat it as a rough guide, not a precise grade."
          : stats.language === "other"
            ? "Text uses a non-Latin script. The Flesch score is English-calibrated and syllable counts are approximate — treat the score as indicative only."
            : "Non-English text detected. Flesch and grade are English-calibrated, so treat them as directional only.",
        0,
      ),
    );
  }
  const items: SeoResultItem[] = [
    { label: "Words", value: String(stats.words) },
    { label: "Sentences", value: String(stats.sentences) },
    { label: "Flesch reading ease", value: `${stats.flesch}/100`, status: stats.flesch >= 60 ? "pass" : stats.flesch >= 40 ? "warn" : "fail" },
    { label: "Grade level", value: String(stats.grade), status: stats.grade <= 9 ? "pass" : stats.grade <= 12 ? "warn" : "fail" },
    { label: "Avg words / sentence", value: String(stats.avgSentenceWords), status: stats.avgSentenceWords <= 20 ? "pass" : "warn" },
  ];
  if (stats.nonEnglish || stats.language !== "en") {
    items.push({
      label: "Language",
      value:
        stats.language === "es"
          ? "Spanish (detected)"
          : stats.language === "other"
            ? "Non-Latin script (detected)"
            : "Non-English (detected)",
      status: "warn",
    });
  }
  return finish(
    "readability",
    url,
    page,
    checks,
    `Readability: Flesch ${stats.flesch}/100, grade ${stats.grade}, ${stats.avgSentenceWords} words per sentence over ${stats.words} words.` +
      (stats.language === "es"
        ? " Score is English-calibrated; Spanish text detected."
        : stats.language === "other"
          ? " Score is English-calibrated; non-Latin text detected."
          : stats.nonEnglish
            ? " English-calibrated score; non-English text detected."
            : ""),
    { items },
  );
}

/* ---------------- 16. SERP preview ---------------- */

export function extractTitle(html: string): string | null {
  const m = stripNonRenderedBlocks(html).match(/<title(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>([\s\S]*?)<\/title>/i);
  return m ? stripTags(m[1]).replace(/\s+/g, " ").trim() || null : null;
}

export function extractMetaDescription(html: string): string | null {
  const re = /<meta(?=[\s/>])(?:[^>"']+|"[^"]*"|'[^']*')*>/gi;
  const renderedHtml = stripNonRenderedBlocks(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(renderedHtml))) {
    if ((attr(m[0], "name") ?? "").toLowerCase() === "description") {
      const content = attr(m[0], "content");
      return content ? content.trim() || null : null;
    }
  }
  return null;
}

/**
 * Pixel width of one character at 20px Arial — the Google SERP title size.
 *
 * Calibrated 2026-12-01 (fixes #74) against real headless-Chrome layout
 * widths (20px Arial, sans-serif; Liberation Sans metrics on Linux) for a
 * 49-title corpus plus per-character measurements. The old 4-class table
 * (4/7/9/12px) underestimated real titles by ~30% — e.g. a 60-char title
 * measured 569px in Chrome while the old table said 387px. The classes
 * below are the measured per-character widths at 20px; ranges cover the
 * scripts the class table does not list. Corpus error after the refit:
 * mean 0.5%, max 3.3%, and the 580/640px truncation verdict agrees with
 * Chrome on all 49 titles.
 *
 * Known limits: Arabic is cursive, so per-character widths do not apply —
 * Arabic text uses a contextual 9.0px average measured on real titles.
 * Isolated Cyrillic glyphs vary (e.g. isolated ж is 13.4px) but average
 * 10.8px in running text, which is what the range uses.
 */
function charPixelWidth(ch: string): number {
  if ("'ijl\u2019\u2018".includes(ch)) return 4.4;
  if (" !,./:;[\\]tf|I".includes(ch)) return 5.5;
  if ("()-`r{}\u201c\u201d\u00b7".includes(ch)) return 6.7;
  if ("\"*\u2022\u00b0".includes(ch)) return 7.5;
  if ("^Jcksvxyz\u00e7".includes(ch)) return 10;
  if ("abdeghnopqu0123456789#$?_~\u2013\u20ac\u00a3\u00a5\u00a7\u00e9\u00fc\u00f1\u03b1\u00f7".includes(ch)) return 11.1;
  if ("+<=>\u00d7".includes(ch)) return 11.7;
  if ("FTZ\u00df\u00f8".includes(ch)) return 12.3;
  if ("ABEKPSVXY&".includes(ch)) return 13.3;
  if ("CDHNRUw\u03a9\u00a9\u00ae".includes(ch)) return 14.5;
  if ("GOQ".includes(ch)) return 15.6;
  if ("mM\u2713".includes(ch)) return 16.7;
  if ("W\u0416%".includes(ch)) return 18.7;
  if ("@\u2014\u2026\u2122\u2192".includes(ch)) return 20.1;
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x4e00 && cp <= 0x9fff) return 20; // CJK ideographs: 1em
  if (cp >= 0x3040 && cp <= 0x30ff) return 20; // hiragana / katakana
  if (cp >= 0xac00 && cp <= 0xd7a3) return 18.5; // hangul syllables
  if (cp >= 0x1f000 && cp <= 0x1faff) return 25; // emoji
  if (cp >= 0x0600 && cp <= 0x06ff) return 9; // Arabic, contextual average
  if ((cp >= 0x0430 && cp <= 0x044f) || cp === 0x0451) return 10.8; // Cyrillic lowercase
  if ((cp >= 0x0410 && cp <= 0x042f) || cp === 0x0401) return 13.4; // Cyrillic uppercase
  return 11.1; // most lowercase letters, digits and Latin-1 letters
}

/**
 * Estimated pixel width of a Google title/description string.
 * `fontSize` scales the 20px table linearly (verified: 14px widths are
 * exactly 0.70x the 20px widths) — descriptions render at 14px, so they
 * are measured with fontSize 14.
 */
export function estimatePixelWidth(text: string, fontSize = 20): number {
  let w = 0;
  for (const ch of text) w += charPixelWidth(ch);
  return Math.round((w * fontSize) / 20);
}

async function analyzeSerpPreview(url: string, page: FetchResult): Promise<SeoToolResult> {
  const title = extractTitle(page.body);
  const desc = extractMetaDescription(page.body);
  const checks: WCheck[] = [];
  const titlePx = title ? estimatePixelWidth(title) : 0;
  checks.push(
    mk(
      "Title fits the desktop snippet (~600px)",
      title === null ? "fail" : titlePx <= 580 ? "pass" : titlePx <= 640 ? "warn" : "fail",
      title === null
        ? "No <title> at all — Google will invent one from page text."
        : `Title is ${title.length} chars ≈ ${titlePx}px. Past ~600px Google truncates with an ellipsis.`,
      3,
    ),
  );
  const descPx = desc ? estimatePixelWidth(desc, 14) : 0; // descriptions render at 14px, not 20px
  checks.push(
    mk(
      "Description fits and sells the click",
      desc === null ? "fail" : desc.length >= 120 && descPx <= 920 ? "pass" : desc.length >= 70 ? "warn" : "fail",
      desc === null
        ? "No meta description — Google will stitch one from the page, usually badly."
        : `Description is ${desc.length} chars ≈ ${descPx}px. Sweet spot is 120–160 chars with the benefit stated early.`,
      3,
    ),
  );
  let path = "/";
  try {
    path = new URL(page.finalUrl).pathname;
  } catch {
    /* finalUrl is produced by fetchSafe; keep default */
  }
  const segments = path.split("/").filter(Boolean);
  checks.push(
    mk(
      "URL reads as a breadcrumb",
      segments.length <= 3 ? "pass" : "warn",
      `Path ${path} has ${segments.length} segment(s). Short, keyword-bearing paths display cleanly under the title.`,
    ),
  );
  const items: SeoResultItem[] = [
    { label: "Title (as shown)", value: title ?? "(missing)", status: title ? "pass" : "fail" },
    { label: "URL (as shown)", value: page.finalUrl, status: "pass" },
    { label: "Description (as shown)", value: desc ? desc.slice(0, 220) : "(missing — Google will improvise)", status: desc ? "pass" : "fail" },
  ];
  return finish(
    "serp-preview",
    url,
    page,
    checks,
    `Snippet preview: title ≈${titlePx}px, description ≈${descPx}px, path depth ${segments.length}.`,
    { items },
  );
}

/* ---------------- 17. Security headers ---------------- */

export const SECURITY_HEADER_NAMES = [
  "strict-transport-security",
  "content-security-policy",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "permissions-policy",
] as const;

export interface SecurityHeaderInfo {
  name: string;
  value: string | null;
}

export function collectSecurityHeaders(headers: Headers): SecurityHeaderInfo[] {
  return SECURITY_HEADER_NAMES.map((name) => ({ name, value: headers.get(name) }));
}

export interface CspGrade {
  label: string;
  status: SeoCheckStatus;
  detail: string;
  weight: number;
}

/** Source-list directives whose values are hosts or URLs (CSP3). */
const CSP_SOURCE_LIST_DIRECTIVES = new Set([
  "default-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "img-src",
  "media-src",
  "font-src",
  "connect-src",
  "worker-src",
  "frame-src",
  "child-src",
  "object-src",
  "base-uri",
  "form-action",
  "manifest-src",
  "prefetch-src",
  "frame-ancestors",
  "navigate-to",
]);

/** True for a source that allows a broad set of hosts: `*`, a bare scheme (`https:`), or a wildcard host (`https://*.example.com`). */
function isBroadCspSource(source: string): boolean {
  return source.includes("*") || /^[a-z][a-z0-9+.-]*:$/.test(source);
}

/** Parse a Content-Security-Policy value into directive -> sources. */
function parseContentSecurityPolicy(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const name = tokens[0].toLowerCase();
    // Browsers ignore later occurrences of a repeated directive.
    if (directives.has(name)) continue;
    directives.set(name, tokens.slice(1).map((s) => s.toLowerCase()));
  }
  return directives;
}

/**
 * Grade a Content-Security-Policy beyond presence (issue #76): a policy of
 * `default-src * 'unsafe-inline' 'unsafe-eval'` is barely better than none.
 * Pure helper — covered by unit tests in new-tools.test.ts. Returns no
 * checks when there is no policy; the presence check already warns then.
 */
export function gradeContentSecurityPolicy(csp: string | null, isHttps: boolean): CspGrade[] {
  if (!csp) return [];
  const dirs = parseContentSecurityPolicy(csp);
  // Effective script sources: script-src-elem / script-src-attr fall back to
  // script-src, then default-src, per the CSP spec. An absent script-src and
  // default-src leaves scripts unrestricted; an explicitly empty script-src
  // (`script-src;`) blocks them.
  const scriptSrc = dirs.get("script-src");
  const defaultSrc = dirs.get("default-src");
  const scriptRestricted = scriptSrc !== undefined || defaultSrc !== undefined;
  const elemSrc = dirs.get("script-src-elem") ?? scriptSrc ?? defaultSrc ?? [];
  const attrSrc = dirs.get("script-src-attr") ?? scriptSrc ?? defaultSrc ?? [];
  const scriptSources = [...new Set([...elemSrc, ...attrSrc])];
  const grades: CspGrade[] = [];
  // Browsers ignore 'unsafe-inline' when a nonce or hash is present in the
  // same source list; 'unsafe-eval' is never ignored.
  const hasNonceOrHash = scriptSources.some(
    (s) =>
      s.startsWith("'nonce-") ||
      s.startsWith("'sha256-") ||
      s.startsWith("'sha384-") ||
      s.startsWith("'sha512-"),
  );
  const unsafe = scriptSources.filter(
    (s) => s === "'unsafe-eval'" || (s === "'unsafe-inline'" && !hasNonceOrHash),
  );
  grades.push({
    label: "CSP: no unsafe-inline / unsafe-eval",
    status: !scriptRestricted || unsafe.length ? "fail" : "pass",
    detail: !scriptRestricted
      ? "No script-src or default-src — scripts are unrestricted."
      : unsafe.length
        ? `Script sources allow ${[...new Set(unsafe)].join(" and ")} — inline scripts and eval defeat most of what a CSP buys.`
        : "Script sources allow neither 'unsafe-inline' nor 'unsafe-eval'.",
    weight: 2,
  });
  // Broad sources in any source-list directive, not just script-src.
  const broadByDirective = [...dirs.entries()]
    .filter(([name]) => CSP_SOURCE_LIST_DIRECTIVES.has(name))
    .map(([name, sources]) => ({ name, broad: [...new Set(sources.filter(isBroadCspSource))] }))
    .filter((d) => d.broad.length > 0);
  grades.push({
    label: "CSP: no wildcard sources",
    status: !scriptRestricted || broadByDirective.length ? "warn" : "pass",
    detail: !scriptRestricted
      ? "No script-src or default-src — scripts are unrestricted."
      : broadByDirective.length
        ? `${broadByDirective.map((d) => `${d.name} allows ${d.broad.join(", ")}`).join("; ")} — broad sources barely constrain what may load.`
        : "Source lists name explicit hosts (or 'self' / 'none').",
    weight: 1,
  });
  const missing = ["object-src", "base-uri"].filter((d) => !dirs.has(d));
  const permissive = (["object-src", "base-uri"] as const)
    .map((d) => ({ name: d, broad: [...new Set((dirs.get(d) ?? []).filter(isBroadCspSource))] }))
    .filter((d) => d.broad.length > 0);
  grades.push({
    label: "CSP: object-src and base-uri set",
    status: missing.length || permissive.length ? "warn" : "pass",
    detail: missing.length
      ? `Missing ${missing.join(" and ")} — plugins can load and <base> can be hijacked to redirect relative URLs.`
      : permissive.length
        ? `${permissive.map((d) => `${d.name} allows ${d.broad.join(", ")}`).join("; ")} — permissive values barely restrict plugins or <base>.`
        : "object-src and base-uri are both set.",
    weight: 1,
  });
  // Only source-list directives carry content; report-uri / report-to are
  // destinations, so an http: reporting URL is not a downgrade risk.
  const httpSources = [...dirs.entries()]
    .filter(([name]) => CSP_SOURCE_LIST_DIRECTIVES.has(name))
    .flatMap(([, sources]) => sources)
    .filter((s) => s === "http:" || s.startsWith("http://"));
  grades.push({
    label: "CSP: no insecure http: sources",
    status: isHttps && httpSources.length ? "fail" : "pass",
    detail:
      isHttps && httpSources.length
        ? `Policy allows ${[...new Set(httpSources)].join(", ")} on an HTTPS page — active content can be downgraded to HTTP.`
        : "No http: sources to downgrade this page.",
    weight: 1,
  });
  // data: URLs in script sources can carry attacker-supplied scripts.
  const allowsDataScript = scriptSources.includes("data:");
  grades.push({
    label: "CSP: no data: script sources",
    status: allowsDataScript ? "fail" : "pass",
    detail: allowsDataScript
      ? "Script sources allow data: — attacker-supplied data URLs can run as scripts."
      : "Script sources do not allow data: URLs.",
    weight: 2,
  });
  return grades;
}

export interface SecurityHeaderGrade {
  status: SeoCheckStatus;
  detail: string;
}

/** One year — the HSTS max-age floor OWASP and the preload list expect. */
const HSTS_MIN_MAX_AGE = 31536000;

/**
 * Grade a Strict-Transport-Security value beyond presence (issue #253):
 * `max-age=0` actively disables HSTS and a short max-age leaves the
 * downgrade window open, yet both used to pass on presence alone.
 * Returns null when there is no header; the presence check covers that.
 */
export function gradeStrictTransportSecurity(
  hsts: string | null,
  isHttps: boolean,
): SecurityHeaderGrade | null {
  if (!hsts) return null;
  let maxAge: number | null = null;
  for (const part of hsts.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim().toLowerCase() !== "max-age") continue;
    const raw = part.slice(eq + 1).trim().replace(/^"|"$/g, "");
    if (/^\d+$/.test(raw)) maxAge = Number(raw);
    break; // first max-age wins; a malformed one invalidates the header
  }
  if (maxAge === null) {
    return {
      status: isHttps ? "warn" : "fail",
      detail: `HSTS set but with no valid max-age (${hsts.slice(0, 60)}) — browsers ignore the header, so first-visit downgrade is still possible.`,
    };
  }
  if (maxAge === 0) {
    return {
      status: "fail",
      detail: "HSTS max-age=0 disables Strict-Transport-Security — browsers drop the policy and can be downgraded to HTTP.",
    };
  }
  if (maxAge < HSTS_MIN_MAX_AGE) {
    return {
      status: "warn",
      detail: `HSTS max-age=${maxAge} is under one year (${HSTS_MIN_MAX_AGE}) — the downgrade window reopens quickly; raise it once HTTPS is proven.`,
    };
  }
  return { status: "pass", detail: `HSTS set: ${hsts.slice(0, 60)}.` };
}

const REFERRER_POLICIES = new Set([
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

/**
 * Grade a Referrer-Policy value beyond presence (issue #253): `unsafe-url`
 * leaks full URLs everywhere — the opposite of this check's purpose — yet
 * used to pass. A comma list is a fallback chain: browsers apply the last
 * token they recognise, so that is the one graded.
 */
export function gradeReferrerPolicy(referrer: string | null): SecurityHeaderGrade | null {
  if (!referrer) return null;
  const recognised = referrer
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => REFERRER_POLICIES.has(t));
  const policy = recognised[recognised.length - 1];
  if (!policy) {
    return {
      status: "warn",
      detail: `Referrer-Policy value "${referrer.slice(0, 60)}" is not a recognised policy — browsers ignore it.`,
    };
  }
  if (policy === "unsafe-url") {
    return {
      status: "fail",
      detail: "Referrer-Policy: unsafe-url sends the full URL (with query strings) to every origin — use strict-origin-when-cross-origin or stricter.",
    };
  }
  if (policy === "no-referrer-when-downgrade" || policy === "origin-when-cross-origin") {
    return {
      status: "warn",
      detail: `Referrer-Policy: ${policy} still sends the full URL to same-scheme cross-origin destinations — strict-origin-when-cross-origin leaks less.`,
    };
  }
  return { status: "pass", detail: `Set: ${referrer.slice(0, 60)}.` };
}

/** Features whose wildcard grant hands a powerful capability to every origin. */
const SENSITIVE_PERMISSIONS_FEATURES = new Set([
  "camera",
  "microphone",
  "geolocation",
  "payment",
  "usb",
  "serial",
  "bluetooth",
  "display-capture",
  "clipboard-read",
  "clipboard-write",
]);

/**
 * Grade a Permissions-Policy value beyond presence (issue #253):
 * `camera=*, microphone=*` grants those features to every origin, yet used
 * to pass as "explicitly scoped". Wildcards on sensitive features fail;
 * wildcards elsewhere warn.
 */
export function gradePermissionsPolicy(permissions: string | null): SecurityHeaderGrade | null {
  if (!permissions) return null;
  // Split on top-level commas only: allowlists contain commas inside ().
  const directives: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of permissions) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      directives.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) directives.push(current);
  const wildcardSensitive: string[] = [];
  const wildcardOther: string[] = [];
  let parsed = 0;
  for (const directive of directives) {
    const eq = directive.indexOf("=");
    if (eq === -1) continue;
    const feature = directive.slice(0, eq).trim().toLowerCase();
    if (!feature) continue;
    parsed++;
    const allowlist = directive
      .slice(eq + 1)
      .trim()
      .replace(/^\(|\)$/g, "")
      .split(/\s+/)
      .map((t) => t.replace(/^"|"$/g, ""))
      .filter(Boolean);
    if (!allowlist.includes("*")) continue;
    (SENSITIVE_PERMISSIONS_FEATURES.has(feature) ? wildcardSensitive : wildcardOther).push(feature);
  }
  if (parsed === 0) {
    return {
      status: "warn",
      detail: `Permissions-Policy value "${permissions.slice(0, 60)}" has no feature=allowlist directives — browsers ignore it.`,
    };
  }
  if (wildcardSensitive.length) {
    return {
      status: "fail",
      detail: `Permissions-Policy grants ${wildcardSensitive.join(", ")} to every origin (*) — scope sensitive features to () or named origins.`,
    };
  }
  if (wildcardOther.length) {
    return {
      status: "warn",
      detail: `Permissions-Policy grants ${wildcardOther.join(", ")} to every origin (*) — scope features to () or named origins where possible.`,
    };
  }
  return { status: "pass", detail: "Browser features are explicitly scoped." };
}

async function analyzeSecurityHeaders(url: string, page: FetchResult): Promise<SeoToolResult> {
  const found = new Map(collectSecurityHeaders(page.headers).map((h) => [h.name, h.value]));
  const checks: WCheck[] = [];
  const isHttps = page.finalUrl.startsWith("https://");
  checks.push(
    mk("Served over HTTPS", isHttps ? "pass" : "fail", isHttps ? "Final URL is HTTPS." : "Final URL is plain HTTP — a ranking and trust problem before headers even matter.", 2),
  );
  const hsts = found.get("strict-transport-security");
  const hstsGrade = gradeStrictTransportSecurity(hsts ?? null, isHttps);
  checks.push(
    mk(
      "Strict-Transport-Security",
      hstsGrade ? hstsGrade.status : isHttps ? "warn" : "fail",
      hstsGrade ? hstsGrade.detail : "No HSTS header — browsers can still be downgraded to HTTP on first visit.",
      2,
    ),
  );
  const csp = found.get("content-security-policy");
  checks.push(
    mk(
      "Content-Security-Policy",
      csp ? "pass" : "warn",
      csp ? "CSP present — the strongest single XSS containment header." : "No CSP. Not a ranking factor, but its absence is the first thing a security review flags.",
      2,
    ),
  );
  for (const grade of gradeContentSecurityPolicy(csp ?? null, isHttps)) {
    checks.push(mk(grade.label, grade.status, grade.detail, grade.weight));
  }
  const xcto = (found.get("x-content-type-options") ?? "").toLowerCase();
  checks.push(
    mk(
      "X-Content-Type-Options: nosniff",
      xcto.includes("nosniff") ? "pass" : "warn",
      xcto.includes("nosniff") ? "MIME sniffing disabled." : "Missing nosniff — browsers may execute uploads as script.",
    ),
  );
  const xfo = (found.get("x-frame-options") ?? "").toLowerCase();
  const frameAncestors = csp?.toLowerCase().includes("frame-ancestors") ?? false;
  checks.push(
    mk(
      "Clickjacking protection",
      xfo.includes("deny") || xfo.includes("sameorigin") || frameAncestors ? "pass" : "warn",
      xfo || frameAncestors
        ? "Framing is restricted via X-Frame-Options or CSP frame-ancestors."
        : "Neither X-Frame-Options nor CSP frame-ancestors — the page can be framed by any site.",
    ),
  );
  const referrer = found.get("referrer-policy");
  const referrerGrade = gradeReferrerPolicy(referrer ?? null);
  checks.push(
    mk(
      "Referrer-Policy",
      referrerGrade ? referrerGrade.status : "warn",
      referrerGrade ? referrerGrade.detail : "No Referrer-Policy — full URLs (with query strings) leak to third parties.",
    ),
  );
  const permissions = found.get("permissions-policy");
  const permissionsGrade = gradePermissionsPolicy(permissions ?? null);
  checks.push(
    mk(
      "Permissions-Policy",
      permissionsGrade ? permissionsGrade.status : "warn",
      permissionsGrade ? permissionsGrade.detail : "No Permissions-Policy — camera/mic/geolocation defaults are left to the browser.",
    ),
  );
  const gradeByName = new Map<string, SecurityHeaderGrade | null>([
    ["strict-transport-security", hstsGrade],
    ["referrer-policy", referrerGrade],
    ["permissions-policy", permissionsGrade],
  ]);
  const items: SeoResultItem[] = SECURITY_HEADER_NAMES.map((name) => ({
    label: name,
    value: found.get(name) ? String(found.get(name)).slice(0, 110) : "MISSING",
    status: gradeByName.get(name)?.status ?? (found.get(name) ? "pass" : "warn"),
  }));
  const present = SECURITY_HEADER_NAMES.filter((n) => found.get(n)).length;
  return finish(
    "security-headers",
    url,
    page,
    checks,
    `${present} of ${SECURITY_HEADER_NAMES.length} security headers present on ${page.finalUrl}.`,
    { items },
  );
}

/* ---------------- 18. Hreflang ---------------- */

// Added 2026-11-30 from the competitor study: hreflang was entirely
// absent while Lighthouse and SEOnaut both audit it. Multilingual
// sites live or die by these annotations; a single-language site
// legitimately has none, so absence is a warn, not a fail.
async function analyzeHreflang(url: string, page: FetchResult): Promise<SeoToolResult> {
  const html = page.body;
  const checks: WCheck[] = [];
  const entries: { lang: string; href: string }[] = [];
  // Rendered link tags only, read with attr(): a raw-HTML regex counted a
  // commented-out or <template> hreflang set, read data-hreflang/data-href
  // as hreflang/href, and missed valid unquoted values (#254).
  for (const tag of allTags(stripNonRenderedBlocks(html), "link")) {
    if (!(attr(tag, "rel") ?? "").toLowerCase().split(/\s+/).includes("alternate")) continue;
    const lang = (attr(tag, "hreflang") ?? "").trim();
    const href = (attr(tag, "href") ?? "").trim();
    if (lang && href) entries.push({ lang: lang.toLowerCase(), href });
  }
  // HTTP Link header can carry the same annotations.
  const linkHeader = page.headers.get("link") ?? "";
  // Commas inside URI references or quoted parameter values are not separators.
  for (const m of linkHeader.matchAll(/<([^>]+)>((?:[^",]|"(?:[^"\\]|\\.)*")*)/g)) {
    const params = new Map<string, string>();
    for (const p of m[2].matchAll(/;\s*([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;,]+))/g)) {
      const name = p[1].toLowerCase();
      if (!params.has(name)) params.set(name, (p[2] ?? p[3]).replace(/\\(.)/g, "$1"));
    }
    const lang = params.get("hreflang");
    if (lang && params.get("rel")?.toLowerCase().split(/\s+/).includes("alternate")) {
      entries.push({ lang: lang.toLowerCase(), href: m[1] });
    }
  }
  checks.push(
    mk(
      "Hreflang annotations present",
      entries.length > 0 ? "pass" : "warn",
      entries.length > 0
        ? `${entries.length} hreflang alternate(s) declared (HTML link tags${linkHeader ? " / Link header" : ""}).`
        : "No hreflang annotations found. Correct for a single-language site — but a site serving multiple languages or regions without them lets Google pick the wrong version for each market.",
      2,
    ),
  );
  if (entries.length > 0) {
    const langs = entries.map((e) => e.lang);
    const hasDefault = langs.includes("x-default");
    checks.push(
      mk(
        "x-default declared",
        hasDefault ? "pass" : "warn",
        hasDefault ? "An x-default fallback is declared for unmatched languages/regions." : "No x-default entry — users whose language/region matches nothing get an arbitrary version.",
      ),
    );
    const codeOk = (c: string) =>
      c === "x-default" || /^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|[0-9]{3}))?$/i.test(c);
    const bad = langs.filter((c) => !codeOk(c));
    checks.push(
      mk(
        "Language codes valid",
        bad.length === 0 ? "pass" : "fail",
        bad.length === 0 ? "Every hreflang value is a valid BCP 47 language tag (language, optional script subtag, optional region) or x-default." : `Invalid hreflang value(s): ${[...new Set(bad)].join(", ")} — Google ignores annotations it cannot parse.`,
        2,
      ),
    );
    const seen = new Set<string>();
    const dupes = langs.filter((c) => (seen.has(c) ? true : (seen.add(c), false)));
    checks.push(
      mk(
        "No duplicate languages",
        dupes.length === 0 ? "pass" : "fail",
        dupes.length === 0 ? "Each language/region is declared exactly once." : `Duplicate hreflang value(s): ${[...new Set(dupes)].join(", ")} — two URLs claim the same language, so Google may ignore both.`,
      ),
    );
    const selfNorm = page.finalUrl.replace(/\/$/, "");
    const selfRef = entries.some((e) => e.href.replace(/\/$/, "") === selfNorm);
    checks.push(
      mk(
        "Self-referencing alternate",
        selfRef ? "pass" : "fail",
        selfRef ? "The page lists its own URL among the alternates — required for the annotation set to be valid." : "The page's own URL is NOT among the alternates. Hreflang sets must be self-referencing and fully reciprocal, or Google discards them.",
        2,
      ),
    );
    const relative = entries.filter((e) => !/^https?:\/\//i.test(e.href));
    checks.push(
      mk(
        "Absolute URLs",
        relative.length === 0 ? "pass" : "fail",
        relative.length === 0 ? "Every alternate URL is absolute." : `${relative.length} alternate(s) use relative URLs — hreflang hrefs must be fully qualified.`,
      ),
    );
  }
  return finish(
    "hreflang",
    url,
    page,
    checks,
    entries.length > 0
      ? `${entries.length} hreflang alternate(s) across ${new Set(entries.map((e) => e.lang)).size} language value(s).`
      : "No hreflang annotations on this page.",
    { items: entries.map((e) => ({ label: e.lang, value: e.href, status: "pass" as const })) },
  );
}

function baseResult(tool: SeoToolId, url: string): SeoToolResult {
  return { tool, url, finalUrl: url, fetchedAt: new Date().toISOString(), score: 0, checks: [], summary: "" };
}

/**
 * Run a single analyzer directly against an already-fetched `FetchResult`.
 * Single-page analyzers stay completely free of network/DNS calls when driven
 * through this entrypoint in tests; multi-fetch analyzers still consult
 * global `fetch` for secondary resources (/robots.txt, /sitemap.xml, etc.).
 */
export async function runAnalyzer(
  tool: SeoToolId,
  page: FetchResult | null,
  input: SeoCheckInput = {},
): Promise<SeoToolResult> {
  const rawUrl = (input.url ?? page?.finalUrl ?? "").trim();
  if (tool === "brief" || tool === "keyword-traffic") {
    const keyword = (input.keyword ?? "").trim();
    if (!keyword) {
      return { ...baseResult(tool, ""), error: tool === "brief" ? "Enter a keyword to build a brief for." : "Enter a keyword to check traffic signals for." };
    }
    return tool === "brief" ? analyzeBrief(keyword, page, rawUrl) : analyzeKeywordTraffic(keyword, page, rawUrl);
  }
  if (!page) {
    return { ...baseResult(tool, rawUrl), error: "Could not fetch that URL." };
  }
  switch (tool) {
    case "technical":
      return analyzeTechnical(rawUrl, page);
    case "schema":
      return analyzeSchema(rawUrl, page);
    case "sitemap":
      return analyzeSitemap(rawUrl, page);
    case "onpage":
      return analyzeOnPage(rawUrl, page);
    case "metatags":
      return analyzeMetaTags(rawUrl, page);
    case "robots":
      return analyzeRobots(rawUrl, page);
    case "ai-readiness":
      return analyzeAiReadiness(rawUrl, page);
    case "images":
      return analyzeImages(rawUrl, page);
    case "local":
      return analyzeLocal(rawUrl, page);
    case "backlinks":
      return analyzeBacklinks(rawUrl, page);
    case "internal":
      return analyzeInternal(rawUrl, page);
    case "competitor":
      return analyzeCompetitor(rawUrl, page, (input.url2 ?? "").trim());
    case "headings":
      return analyzeHeadings(rawUrl, page);
    case "readability":
      return analyzeReadability(rawUrl, page);
    case "serp-preview":
      return analyzeSerpPreview(rawUrl, page);
    case "security-headers":
      return analyzeSecurityHeaders(rawUrl, page);
    case "hreflang":
      return analyzeHreflang(rawUrl, page);
    default:
      return { ...baseResult(tool, page.finalUrl), error: "Unknown tool." };
  }
}

export async function runSeoCheck(tool: SeoToolId, input: SeoCheckInput): Promise<SeoToolResult> {
  // Keyword-driven tools: brief and keyword-traffic take a keyword, URL optional.
  if (tool === "brief" || tool === "keyword-traffic") {
    const keyword = (input.keyword ?? "").trim();
    if (!keyword) {
      return { ...baseResult(tool, ""), error: tool === "brief" ? "Enter a keyword to build a brief for." : "Enter a keyword to check traffic signals for." };
    }
    let page: FetchResult | null = null;
    const rawUrl = (input.url ?? "").trim();
    if (rawUrl) {
      const target = normalizeUrl(rawUrl);
      if (!target) {
        return { ...baseResult(tool, withoutCredentials(rawUrl)), error: urlHasCredentials(rawUrl) ? CREDENTIALS_ERROR : "That URL doesn't look valid — check it and try again." };
      }
      try {
        page = await fetchSafe(target);
      } catch (e) {
        return { ...baseResult(tool, target), error: e instanceof SeoFetchError ? e.message : "Could not fetch that URL." };
      }
      if (page.status >= 400) {
        return { ...baseResult(tool, target), error: `That URL returned HTTP ${page.status} — ${tool === "brief" ? "a brief" : "a traffic check"} needs a live page to analyse.` };
      }
    }
    return runAnalyzer(tool, page, input);
  }

  const rawUrl = (input.url ?? "").trim();
  const target = normalizeUrl(rawUrl);
  if (!target) {
    return {
      ...baseResult(tool, withoutCredentials(rawUrl)),
      error: urlHasCredentials(rawUrl) ? CREDENTIALS_ERROR : "That doesn't look like a valid URL. Try something like https://example.com",
    };
  }
  let page: FetchResult;
  try {
    page = await fetchSafe(target);
  } catch (e) {
    return { ...baseResult(tool, target), error: e instanceof SeoFetchError ? e.message : "Could not fetch that URL." };
  }
  if (page.status >= 400 && tool !== "technical") {
    return { ...baseResult(tool, target), error: `That URL returned HTTP ${page.status}. This checker needs a live page — fix the URL or the page first.` };
  }
  return runAnalyzer(tool, page, input);
}
