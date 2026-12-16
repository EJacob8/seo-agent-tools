import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "Keyword Traffic Checker — Keyword Demand & Ranking Signals",
  description:
    "Free keyword traffic checker: size up a keyword before you commit to a topic — length, shape and search intent from its wording, plus live ranking-signal checks (title, H1, meta, URL, density) against your page. No invented search-volume figures.",
  keywords: ["keyword traffic checker", "keyword demand", "keyword ranking signals", "search intent checker", "keyword difficulty", "keyword research"],
  alternates: { canonical: "https://frinjo.me/keyword-traffic-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "Keyword Traffic Checker | WebStore Pro",
    description: "Keyword demand and live ranking signals before you commit to a topic — intent, shape and on-page checks, with no invented volume figures.",
    url: "https://frinjo.me/keyword-traffic-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "keyword-traffic-checker",
        name: "Keyword Traffic Checker",
        tool: "keyword-traffic",
        mode: "brief",
        tagline: "Keyword demand and live ranking signals — before you commit to a topic",
        intro:
          "Enter a target keyword and get a read on it before you build for it: length and shape, the search intent in its wording, and — with your page URL — live ranking-signal checks against your page (title, H1, meta description, URL slug, headings, first 100 words and density). This repo has no keyword-volume API, so no search-volume figure is shown or guessed; judge demand by intent and specificity, then verify in Search Console.",
        checksTitle: "What does the Keyword Traffic Checker measure?",
        checksSub: "Keyword shape and intent from the wording, plus live on-page ranking signals when you add a URL.",
        cards: [
          { title: "Keyword shape & intent", desc: "Length (2–4 words is the focused range), shape, and the intent read from signal words — best, vs, price, near me and hire for buying intent; how, what and guide for informational intent." },
          { title: "Live ranking signals (with URL)", desc: "Your live page is checked for the keyword in its title, H1, meta description, URL slug and H2s, its first-100-words placement, its density and the page's word count — the signals that decide whether the page can rank for it." },
          { title: "No invented volume", desc: "Search volume is not reported: there is no keyword-volume API in this repo, and figures are never guessed. The check tells you whether the keyword is targetable and whether your page is set up for it." },
        ],
        faqs: [
          ["Does this show search volume?", "No — deliberately. This repo has no keyword-volume data source, and the suite's standing rule is no invented figures. Use the intent and specificity read here to shortlist keywords, then confirm demand in Search Console or your keyword tool of choice."],
          ["What makes a keyword worth targeting?", "Two to four words, one clear intent, and a page that can cover it deeper than the pages already ranking. A single broad word is hard to own; a six-word phrase is easy to match but rarely searched."],
          ["Why add my page URL?", "Without it you get the keyword-only read: shape and intent. With it, the checker fetches your live page and scores the ranking signals — title, H1, meta, slug, headings and density — so you see exactly what to fix before publishing."],
        ],
      }}
    />
  );
}
