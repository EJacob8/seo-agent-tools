import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runSeoCheck } from "./seo-tools";
import { installFetchStub } from "./fixtures";

// A public literal skips DNS safety lookups; all HTTP requests are still stubbed.
const ORIGIN = "https://8.8.8.8";
const pageUrl = `${ORIGIN}/en/`;
const valid = [
  { lang: "x-default", href: `${ORIGIN}/` },
  { lang: "en", href: pageUrl },
  { lang: "fr-FR", href: `${ORIGIN}/fr/` },
];
const labels = [
  "Hreflang annotations present", "x-default declared", "Language codes valid",
  "No duplicate languages", "Self-referencing alternate", "Absolute URLs",
];
type Entry = { lang: string; href: string };

describe("hreflang analyzer check bands", () => {
  // Weights are 2,1,2,1,2,1 (total 9). A warning earns half its weight.
  const cases: { name: string; entries: Entry[]; score: number; changed?: number; status?: string }[] = [
    { name: "complete valid set", entries: valid, score: 100 },
    { name: "missing x-default", entries: valid.slice(1), score: 94, changed: 1, status: "warn" },
    { name: "case-insensitive duplicate language", entries: [...valid, { lang: "EN", href: `${ORIGIN}/other/` }], score: 89, changed: 3, status: "fail" },
    { name: "missing self-reference", entries: valid.map(e => e.lang === "en" ? { ...e, href: `${ORIGIN}/other/` } : e), score: 78, changed: 4, status: "fail" },
    // Keep the self-reference absolute to isolate the relative-URL check.
    { name: "relative alternate URL", entries: valid.map(e => e.lang === "fr-FR" ? { ...e, href: "/fr/" } : e), score: 89, changed: 5, status: "fail" },
    { name: "malformed language code", entries: valid.map(e => e.lang === "fr-FR" ? { ...e, lang: "en_US" } : e), score: 78, changed: 2, status: "fail" },
  ];

  for (const fixture of cases) {
    it(fixture.name, async (t) => {
      const body = fixture.entries.map(e => `<link rel="alternate" hreflang="${e.lang}" href="${e.href}">`).join("\n");
      t.after(installFetchStub({ [pageUrl]: { status: 200, body } }));
      const result = await runSeoCheck("hreflang", { url: pageUrl });
      assert.equal(result.error, undefined);
      assert.equal(result.tool, "hreflang");
      assert.equal(result.score, fixture.score);
      assert.deepEqual(result.checks.map(c => [c.label, c.status]), labels.map((label, i) => [label, i === fixture.changed ? fixture.status : "pass"]));
      assert.deepEqual(result.items?.map(item => [item.label, item.value]), fixture.entries.map(e => [e.lang.toLowerCase(), e.href]));
    });
  }

  it("warns with score 50 and no dependent checks when annotations are absent", async (t) => {
    t.after(installFetchStub({ [pageUrl]: { status: 200, body: '<link rel="canonical" href="https://example.com/en/">' } }));
    const result = await runSeoCheck("hreflang", { url: pageUrl });
    assert.equal(result.error, undefined);
    assert.equal(result.score, 50); // presence: 1 earned out of weight 2
    assert.deepEqual(result.checks.map(c => [c.label, c.status]), [[labels[0], "warn"]]);
    assert.deepEqual(result.items, []);
  });

  for (const reordered of [false, true]) it(`reads HTTP Link headers with ${reordered ? "hreflang" : "rel"} first`, async (t) => {
    const link = valid.map(e => reordered
      ? `<${e.href}>; hreflang="${e.lang}"; title="A, B"; rel="alternate"`
      : `<${e.href}>; rel="alternate"; hreflang="${e.lang}"`).join(", ");
    t.after(installFetchStub({ [pageUrl]: { status: 200, body: "<html></html>", headers: { link } } }));
    const result = await runSeoCheck("hreflang", { url: pageUrl });
    assert.equal(result.error, undefined);
    assert.equal(result.score, 100);
    assert.deepEqual(result.checks.map(c => [c.label, c.status]), labels.map(label => [label, "pass"]));
    assert.deepEqual(result.items?.map(item => [item.label, item.value]), valid.map(e => [e.lang.toLowerCase(), e.href]));
  });

  it("accepts token parameters and relation lists without treating quoted text as parameters", async (t) => {
    const link = valid.map(e => `<${e.href}>; title="A, B; rel=preload"; hreflang=${e.lang}; REL="alternate canonical"`).join(", ");
    t.after(installFetchStub({ [pageUrl]: { status: 200, body: "", headers: { link } } }));
    const result = await runSeoCheck("hreflang", { url: pageUrl });
    assert.equal(result.error, undefined);
    assert.equal(result.score, 100);
    assert.deepEqual(result.items?.map(item => item.label), ["x-default", "en", "fr-fr"]);
  });
});

describe("hreflang link parsing (#254)", () => {
  const run = async (body: string) => {
    const restore = installFetchStub({ [pageUrl]: { status: 200, body } });
    try {
      return await runSeoCheck("hreflang", { url: pageUrl });
    } finally {
      restore();
    }
  };
  const present = (result: { checks: { label: string; status: string; detail: string }[] }) =>
    result.checks.find((c) => c.label === "Hreflang annotations present");

  it("ignores a commented-out or <template> hreflang set", async () => {
    for (const body of [
      `<!-- <link rel="alternate" hreflang="fr" href="${ORIGIN}/fr/"> -->`,
      `<template><link rel="alternate" hreflang="fr" href="${ORIGIN}/fr/"></template>`,
    ]) {
      assert.equal(present(await run(body))?.status, "warn", body);
    }
  });

  it("does not read data-hreflang / data-href as hreflang / href", async () => {
    const result = await run(`<link rel="alternate" data-hreflang="fr" data-href="${ORIGIN}/fr/">`);
    assert.equal(present(result)?.status, "warn");
    const mixed = await run(`<link rel="alternate" data-hreflang="de" hreflang="en" data-href="${ORIGIN}/de/" href="${pageUrl}">`);
    assert.match(present(mixed)?.detail ?? "", /^1 hreflang alternate\(s\)/);
    assert.equal(mixed.checks.find((c) => c.label === "Self-referencing alternate")?.status, "pass");
  });

  it("reads unquoted attributes and a rel with other tokens", async () => {
    const body = [
      `<link rel=alternate hreflang=x-default href=${ORIGIN}/>`,
      `<link rel=alternate hreflang=en href=${pageUrl}>`,
      `<LINK REL="Alternate Prefetch" HREFLANG='fr-FR' HREF='${ORIGIN}/fr/'>`,
    ].join("\n");
    const result = await run(body);
    assert.equal(result.score, 100);
    assert.match(present(result)?.detail ?? "", /^3 hreflang alternate\(s\)/);
  });
});
