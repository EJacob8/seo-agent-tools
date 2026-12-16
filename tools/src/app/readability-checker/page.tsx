import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "Readability Checker — Flesch Reading Ease & Grade Level",
  description:
    "Free readability checker: score any page's visible text — Flesch reading ease, Flesch-Kincaid grade level and average sentence length, over the words readers actually see.",
  keywords: ["readability checker", "flesch reading ease", "flesch kincaid grade level", "readability test", "reading level checker"],
  alternates: { canonical: "https://frinjo.me/readability-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "Readability Checker | WebStore Pro",
    description: "How hard is this page to read — in numbers: Flesch score, grade level and sentence length.",
    url: "https://frinjo.me/readability-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "readability-checker",
        name: "Readability Checker",
        tool: "readability",
        tagline: "How hard is this page to read — in numbers",
        intro:
          "Dense prose costs readers — and AI summarizers drop off on the same long sentences people do. This checker extracts the page's visible text and scores it: Flesch reading ease, Flesch-Kincaid grade level, average words per sentence, and the word count the whole judgement rests on.",
        checksTitle: "What does the Readability Checker measure?",
        checksSub: "Flesch reading ease, grade level and sentence length — over the page's visible text.",
        cards: [
          { title: "Flesch reading ease", desc: "Scored 0–100. 60 and above reads easily for a general audience; below 40 is academic-density prose." },
          { title: "Grade level", desc: "Flesch-Kincaid grade: the US school grade needed to read the page. Web content that converts usually sits at grade 7–9." },
          { title: "Sentence length", desc: "Average words per sentence across the whole page. Long sentences are where readers — and AI summarizers — drop off." },
        ],
        faqs: [
          ["What is a good Flesch reading ease score?", "60 or above reads easily for a general audience. Below 40, the prose is dense enough that most readers will skim or leave."],
          ["What grade level should web content target?", "Grade 7–9 is the usual range for content that converts. Higher grades are fine for specialist topics, but the check flags them so the choice is deliberate."],
          ["Why does the checker need at least 100 words?", "Readability scores are statistics over words and sentences — on a thin page there is too little text for the numbers to mean anything, and thin pages struggle to rank and to be cited."],
        ],
      }}
    />
  );
}
