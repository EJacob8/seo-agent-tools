import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "SERP Preview Checker — Title & Description Truncation Test",
  description:
    "Free SERP preview checker: see your title and meta description exactly as Google shows them, with pixel-width truncation risk and the URL path as it appears under the title.",
  keywords: ["serp preview", "google snippet preview", "title truncation checker", "meta description preview", "serp simulator"],
  alternates: { canonical: "https://frinjo.me/serp-preview-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "SERP Preview Checker | WebStore Pro",
    description: "Your snippet, exactly as Google shows it — title width, description length and truncation risk.",
    url: "https://frinjo.me/serp-preview-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "serp-preview-checker",
        name: "SERP Preview Checker",
        tool: "serp-preview",
        tagline: "Your snippet, exactly as Google shows it",
        intro:
          "The snippet is the only part of your page most searchers ever see — and Google truncates it with an ellipsis past about 600 pixels. This checker measures your real title and meta description in pixel width, shows the snippet as it will appear, and checks the URL path reads cleanly underneath it.",
        checksTitle: "What does the SERP Preview Checker test?",
        checksSub: "Title width, description length and URL shape — the three lines of the snippet.",
        cards: [
          { title: "Title width in pixels", desc: "Titles are measured by pixel width, not characters — wide letters cost more. Past ~600px Google truncates with an ellipsis; the check passes at 580px or under." },
          { title: "Description that sells the click", desc: "The sweet spot is 120–160 characters with the benefit stated early. Too short, and the snippet says nothing; too long, and it gets cut." },
          { title: "URL reads as a breadcrumb", desc: "Short, keyword-bearing paths display cleanly under the title. Deep paths with many segments look messy in the results." },
        ],
        faqs: [
          ["How wide can a title be before Google truncates it?", "About 600 pixels on desktop. The checker passes titles at 580px or under and warns up to 640px — width is estimated from the characters, since wide letters like W cost more than narrow ones like i."],
          ["What happens if I have no meta description?", "Google stitches one together from the page text — usually badly. A missing description fails this check outright."],
          ["What happens if I have no title at all?", "Google will invent one from page text. A missing title fails this check outright — it is the single most important snippet line."],
        ],
      }}
    />
  );
}
