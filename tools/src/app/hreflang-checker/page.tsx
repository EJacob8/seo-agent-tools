import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "Hreflang Checker — Free Multilingual Hreflang Validator",
  description:
    "Free hreflang checker: enter any site URL to audit its hreflang annotations — x-default, language-code validity, duplicates, self-reference and absolute URLs, from HTML link tags or the HTTP Link header.",
  keywords: ["hreflang checker", "hreflang validator", "hreflang test", "multilingual seo checker", "x-default checker"],
  alternates: { canonical: "https://frinjo.me/hreflang-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "Hreflang Checker | WebStore Pro",
    description: "Check your hreflang annotations — x-default, valid language codes, duplicates and self-reference — so Google serves the right version in each market.",
    url: "https://frinjo.me/hreflang-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "hreflang-checker",
        name: "Hreflang Checker",
        tool: "hreflang",
        tagline: "The right version for every market — or the wrong page ranking everywhere",
        intro:
          "If your site serves more than one language or region, hreflang annotations tell Google which version belongs to which audience. This checker reads your <link rel=\"alternate\" hreflang> tags (and the HTTP Link header), then verifies the set: an x-default fallback, valid language codes, no duplicates, a self-referencing entry, and fully qualified URLs. A single-language site with no annotations gets a warning, not a failure — no hreflang is the correct state for it.",
        checksTitle: "What does the Hreflang Checker test?",
        checksSub: "Presence, validity and reciprocity — the six checks Google needs to trust the set.",
        cards: [
          { title: "Annotations present & x-default", desc: "Reads hreflang alternates from HTML link tags and the HTTP Link header. A missing x-default warns: visitors whose language matches nothing get an arbitrary version." },
          { title: "Valid codes, no duplicates", desc: "Every value must be a valid ISO 639-1 code with an optional region (en, en-US) or x-default. Invalid codes fail — Google ignores annotations it cannot parse — and a language declared twice fails too." },
          { title: "Self-referencing, absolute URLs", desc: "The page must list its own URL among the alternates, and every href must be fully qualified. Relative URLs or a missing self-reference fail: Google discards sets that are not self-referencing and reciprocal." },
        ],
        faqs: [
          ["My site is single-language — do I need hreflang?", "No. A page with no annotations gets a warning, not a failure — no hreflang is the correct state for a single-language site. The warnings only matter once you serve more than one language or region."],
          ["Which language codes are valid?", "A two- or three-letter ISO 639-1 code with an optional two-letter region — en, fr, de, en-US, es-MX — plus x-default as the fallback for unmatched audiences."],
          ["Why must the set be self-referencing?", "Google only trusts a hreflang set when every page in it lists itself and links back to the others. A set that omits the page itself is treated as broken and discarded, so the wrong version can rank in each market."],
        ],
      }}
    />
  );
}
