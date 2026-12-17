/**
 * RFC 9309 test cases for the robots.txt parser in ./seo-tools.ts
 * (`parseRobotsFull` / `robotsBlocks`).
 *
 * Covers the RFC's own examples (§5.1 simple example, §5.2 longest match),
 * the §2.2.1 group-merging rule, §2.2.3 `*` / `$` handling, the §2.5
 * 500 KiB cap, and common real-world files. Run with the rest of the suite:
 *
 *   cd tools && npm test
 *
 * (Compiles the lib + tests with tsc, then runs them with node:test.)
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseRobotsFull, robotsBlocks, ROBOTS_MAX_BYTES } from "./seo-tools";

function blocks(txt: string, agent: string, path: string): boolean {
  return robotsBlocks(parseRobotsFull(txt), agent, path);
}

describe("RFC 9309 §5.1 — simple example", () => {
  const txt = [
    "User-Agent: *",
    "Disallow: *.gif$",
    "Disallow: /example/",
    "Allow: /publications/",
    "",
    "User-Agent: foobot",
    "Disallow:/",
    "Allow:/example/page.html",
    "Allow:/example/allowed.gif",
    "",
    "User-Agent: barbot",
    "User-Agent: bazbot",
    "Disallow: /example/page.html",
    "",
    "User-Agent: quxbot",
    "",
  ].join("\n");

  it("star group: *.gif$ blocks .gif paths, /example/ blocks its prefix", () => {
    assert.equal(blocks(txt, "OtherBot", "/example/foo.gif"), true);
    assert.equal(blocks(txt, "OtherBot", "/example/page"), true);
    assert.equal(blocks(txt, "OtherBot", "/foo.gif"), true);
  });

  it("star group: longer Allow beats Disallow on /publications/*.gif", () => {
    // *.gif$ (7) also matches, but Allow /publications/ (15) is longer.
    assert.equal(blocks(txt, "OtherBot", "/publications/foo.gif"), false);
    assert.equal(blocks(txt, "OtherBot", "/publications/page"), false);
    assert.equal(blocks(txt, "OtherBot", "/other/page"), false);
  });

  it("foobot: Disallow:/ blocks everything except its two Allows", () => {
    assert.equal(blocks(txt, "foobot", "/other"), true);
    assert.equal(blocks(txt, "foobot", "/example/page.html"), false);
    assert.equal(blocks(txt, "foobot", "/example/allowed.gif"), false);
    assert.equal(blocks(txt, "foobot", "/example/other.gif"), true);
  });

  it("barbot/bazbot share one group; quxbot's empty group allows all", () => {
    assert.equal(blocks(txt, "barbot", "/example/page.html"), true);
    assert.equal(blocks(txt, "bazbot", "/example/page.html"), true);
    assert.equal(blocks(txt, "barbot", "/other"), false);
    assert.equal(blocks(txt, "quxbot", "/anything/at/all"), false);
  });
});

describe("RFC 9309 §5.2 — longest match", () => {
  const txt = [
    "User-Agent: foobot",
    "Allow: /example/page/",
    "Disallow: /example/page/disallowed.gif",
  ].join("\n");

  it("longer Disallow wins for the disallowed gif", () => {
    assert.equal(blocks(txt, "foobot", "/example/page/disallowed.gif"), true);
  });

  it("shorter Allow wins for other pages under /example/page/", () => {
    assert.equal(blocks(txt, "foobot", "/example/page/other.html"), false);
  });
});

describe("RFC 9309 §2.2.1 — group merging and * fallback", () => {
  it("two groups matching the same agent merge (Figure 2)", () => {
    const txt = [
      "User-Agent: ExampleBot",
      "Disallow: /foo",
      "Disallow: /bar",
      "",
      "User-Agent: ExampleBot",
      "Disallow: /baz",
    ].join("\n");
    assert.equal(blocks(txt, "ExampleBot", "/foo"), true);
    assert.equal(blocks(txt, "ExampleBot", "/bar"), true);
    assert.equal(blocks(txt, "ExampleBot", "/baz"), true);
    assert.equal(blocks(txt, "ExampleBot", "/other"), false);
  });

  it("* group applies only when no group matches the agent (Figure 3)", () => {
    const txt = [
      "User-Agent: *",
      "Disallow: /foo",
      "Disallow: /bar",
      "",
      "User-Agent: BazBot",
      "Disallow: /baz",
    ].join("\n");
    assert.equal(blocks(txt, "ExampleBot", "/foo"), true);
    assert.equal(blocks(txt, "ExampleBot", "/baz"), false);
    assert.equal(blocks(txt, "BazBot", "/baz"), true);
    // A specific group must NOT also inherit the * group (RFC: * is fallback only).
    assert.equal(blocks(txt, "BazBot", "/foo"), false);
  });

  it("repeated * groups merge with each other", () => {
    const txt = [
      "User-Agent: *",
      "Disallow: /one",
      "",
      "User-Agent: *",
      "Disallow: /two",
    ].join("\n");
    assert.equal(blocks(txt, "AnyBot", "/one"), true);
    assert.equal(blocks(txt, "AnyBot", "/two"), true);
    assert.equal(blocks(txt, "AnyBot", "/three"), false);
  });
});

describe("RFC 9309 §2.2.3 — * and $ handling", () => {
  it("$ anchors the match at the end of the path", () => {
    const txt = ["User-Agent: *", "Disallow: /foo$"].join("\n");
    assert.equal(blocks(txt, "Bot", "/foo"), true);
    assert.equal(blocks(txt, "Bot", "/foobar"), false);
    assert.equal(blocks(txt, "Bot", "/foo/bar"), false);
  });

  it("*.php$ blocks .php files but not .php5 or deeper paths", () => {
    const txt = ["User-Agent: *", "Disallow: /*.php$"].join("\n");
    assert.equal(blocks(txt, "Bot", "/dir/page.php"), true);
    assert.equal(blocks(txt, "Bot", "/page.php"), true);
    assert.equal(blocks(txt, "Bot", "/dir/page.php5"), false);
    assert.equal(blocks(txt, "Bot", "/dir/page.php/x"), false);
  });

  it("* matches 0 or more of any character, including /", () => {
    const txt = ["User-Agent: *", "Disallow: /foo/*/bar"].join("\n");
    assert.equal(blocks(txt, "Bot", "/foo/a/bar"), true);
    assert.equal(blocks(txt, "Bot", "/foo/a/b/bar"), true);
    assert.equal(blocks(txt, "Bot", "/foo/bar"), false);
    assert.equal(blocks(txt, "Bot", "/foo/a/baz"), false);
  });

  it("* matches the empty string", () => {
    const txt = ["User-Agent: *", "Disallow: /foo/*"].join("\n");
    assert.equal(blocks(txt, "Bot", "/foo/"), true);
    assert.equal(blocks(txt, "Bot", "/foo/bar"), true);
    assert.equal(blocks(txt, "Bot", "/foo"), false);
  });
});

describe("RFC 9309 §2.2.2 — match rules", () => {
  it("Allow beats Disallow on an exact tie", () => {
    const txt = ["User-Agent: *", "Disallow: /foo", "Allow: /foo"].join("\n");
    assert.equal(blocks(txt, "Bot", "/foo"), false);
    assert.equal(blocks(txt, "Bot", "/foobar"), false);
  });

  it("agent matching is case-insensitive, path matching is case-sensitive", () => {
    const txt = ["User-Agent: GoogleBot", "Disallow: /Foo"].join("\n");
    assert.equal(blocks(txt, "googlebot", "/Foo"), true);
    assert.equal(blocks(txt, "GOOGLEBOT", "/Foo"), true);
    assert.equal(blocks(txt, "googlebot", "/foo"), false);
  });

  it("/robots.txt is implicitly allowed even under Disallow:/", () => {
    const txt = ["User-Agent: *", "Disallow: /"].join("\n");
    assert.equal(blocks(txt, "Bot", "/robots.txt"), false);
    assert.equal(blocks(txt, "Bot", "/"), true);
  });

  it("empty Disallow allows everything; rules before the first group are ignored", () => {
    const txt = ["Disallow: /secret", "User-Agent: *", "Disallow:"].join("\n");
    assert.equal(blocks(txt, "Bot", "/secret"), false);
    assert.equal(blocks(txt, "Bot", "/anything"), false);
  });

  it("comments are stripped; # inside a value starts a comment", () => {
    const txt = [
      "# whole-line comment",
      "User-Agent: * # trailing comment",
      "Disallow: /foo # keep out",
      "Allow: /foo/bar",
    ].join("\n");
    assert.equal(blocks(txt, "Bot", "/foo"), true);
    assert.equal(blocks(txt, "Bot", "/foo/bar"), false);
  });

  it("Sitemap lines do not terminate a group (§2.2.4)", () => {
    const txt = [
      "User-Agent: *",
      "Sitemap: https://example.com/sitemap.xml",
      "Disallow: /private",
    ].join("\n");
    const parsed = parseRobotsFull(txt);
    assert.deepEqual(parsed.sitemaps, ["https://example.com/sitemap.xml"]);
    assert.equal(robotsBlocks(parsed, "Bot", "/private"), true);
    assert.equal(robotsBlocks(parsed, "Bot", "/public"), false);
  });
});

describe("RFC 9309 §2.5 — 500 KiB cap", () => {
  it("rules past 500 KiB are ignored; rules before the cap still apply", () => {
    const head = ["User-Agent: *", "Disallow: /early", ""].join("\n");
    const pad = "# pad\n".repeat(90000); // ~540 KB of comments
    const tail = ["User-Agent: *", "Disallow: /late", ""].join("\n");
    const txt = head + pad + tail;
    assert.ok(txt.length > ROBOTS_MAX_BYTES);
    assert.equal(blocks(txt, "Bot", "/early"), true);
    assert.equal(blocks(txt, "Bot", "/late"), false);
  });

  it("a file whose only group sits past the cap allows everything", () => {
    const pad = "# pad\n".repeat(90000);
    const txt = pad + ["User-Agent: *", "Disallow: /", ""].join("\n");
    assert.ok(txt.length > ROBOTS_MAX_BYTES);
    assert.equal(blocks(txt, "Bot", "/anything"), false);
  });
});

describe("real-world files", () => {
  it("WordPress-style: admin-ajax.php stays allowed under /wp-admin/", () => {
    const txt = [
      "User-agent: *",
      "Disallow: /wp-admin/",
      "Allow: /wp-admin/admin-ajax.php",
      "Disallow: /wp-login.php",
    ].join("\n");
    assert.equal(blocks(txt, "Bot", "/wp-admin/admin-ajax.php"), false);
    assert.equal(blocks(txt, "Bot", "/wp-admin/options.php"), true);
    assert.equal(blocks(txt, "Bot", "/wp-login.php"), true);
    assert.equal(blocks(txt, "Bot", "/hello-world/"), false);
  });
});

describe("UTF-8 BOM (issue #209)", () => {
  it("a BOM before the first User-agent keeps that group", () => {
    const txt = "\ufeffUser-agent: GPTBot\nDisallow: /\n";
    assert.equal(blocks(txt, "GPTBot", "/"), true);
    assert.equal(blocks(txt, "OtherBot", "/"), false);
  });

  it("a BOM before a leading Sitemap line keeps the sitemap", () => {
    const parsed = parseRobotsFull(
      "\ufeffSitemap: https://example.com/sitemap.xml\n" +
        "User-agent: *\nDisallow: /private\n",
    );
    assert.deepEqual(parsed.sitemaps, ["https://example.com/sitemap.xml"]);
    assert.equal(robotsBlocks(parsed, "Bot", "/private"), true);
  });

  it("a BOM-only file parses as empty", () => {
    const parsed = parseRobotsFull("\ufeff");
    assert.deepEqual(parsed.groups, []);
    assert.deepEqual(parsed.sitemaps, []);
  });
});
