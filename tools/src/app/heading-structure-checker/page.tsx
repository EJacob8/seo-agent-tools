import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "Heading Structure Checker — H1, Hierarchy & Outline Audit",
  description:
    "Free heading structure checker: audit every heading on a page — exactly one H1, no skipped levels, no empty headings and none over 100 characters, with the full outline in document order.",
  keywords: ["heading structure checker", "h1 checker", "heading hierarchy checker", "heading outline checker", "h1 tag checker"],
  alternates: { canonical: "https://frinjo.me/heading-structure-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "Heading Structure Checker | WebStore Pro",
    description: "One H1, a clean outline, nothing skipped — audit every heading on any page in document order.",
    url: "https://frinjo.me/heading-structure-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "heading-structure-checker",
        name: "Heading Structure Checker",
        tool: "headings",
        tagline: "One H1, a clean outline, nothing skipped",
        intro:
          "Headings are the outline of a page — for readers scanning it, for search engines deciding what it is about, and for AI engines deciding what to quote. This checker fetches the page and lists every heading in document order, then tests the structure: exactly one H1, no level skipped on the way down, no empty headings, and none running over 100 characters.",
        checksTitle: "What does the Heading Structure Checker audit?",
        checksSub: "The full heading outline, in document order — H1 discipline, hierarchy and length.",
        cards: [
          { title: "Exactly one H1", desc: "A page should have one H1 stating its main topic. Zero leaves the topic unstated; two or more make H1s compete with each other." },
          { title: "No skipped levels", desc: "Levels should nest cleanly — H1 to H2 to H3. A jump from H2 straight to H4 breaks the document outline for readers and screen readers alike." },
          { title: "Empty and over-long headings", desc: "Empty heading elements are flagged, and any heading over 100 characters is called out — that is a paragraph wearing a heading tag." },
        ],
        faqs: [
          ["Why exactly one H1?", "The H1 is the page's main topic. Search engines and assistive technology treat it as the single top-level statement of what the page is about — a second H1 splits that signal."],
          ["What does a skipped heading level mean?", "It means the outline jumps, for example from an H2 straight to an H4. The content may still read fine, but the document structure is broken for anyone navigating by headings."],
          ["Do headings matter for AI search?", "Yes — question-shaped headings with short answers under them are what AI answers quote. A clean outline is what lets a machine segment and cite a page."],
        ],
      }}
    />
  );
}
