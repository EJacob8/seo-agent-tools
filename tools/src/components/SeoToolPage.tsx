import type { SeoToolId } from "@/lib/seo-tools";
import SeoToolRunner, { type SeoToolMode } from "@/components/SeoToolRunner";

export interface SeoToolCard {
  title: string;
  desc: string;
}

export interface SeoToolPageConfig {
  slug: string;
  name: string;
  tool: SeoToolId;
  tagline: string;
  intro: string;
  checksTitle: string;
  checksSub: string;
  cards: SeoToolCard[];
  faqs: [string, string][];
  mode?: SeoToolMode;
}

/**
 * Shared page shell for the 17 SEO checker tools.
 *
 * Every tool page passes its copy in `cfg` plus the `?url=` search param as
 * `initialUrl`; this renders the hero, the interactive `SeoToolRunner`
 * (which calls `/api/seo-check`), the "what does it test" cards and the
 * FAQ. It lives in the repo (rather than the live Frinjo codebase) so the
 * tools type-check standalone — see issue #35.
 */
export default function SeoToolPage({ initialUrl, cfg }: { initialUrl: string; cfg: SeoToolPageConfig }) {
  return (
    <>
      {/* HERO */}
      <section className="bg-white pb-10 pt-14 sm:pt-20">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-orange-600">Free SEO tool</p>
          <h1 className="font-display mt-3 text-4xl sm:text-5xl font-bold text-stone-900">{cfg.name}</h1>
          <p className="mt-4 text-xl text-stone-600">{cfg.tagline}</p>
          <p className="mt-4 text-stone-600 leading-relaxed max-w-2xl mx-auto">{cfg.intro}</p>
        </div>
      </section>

      {/* INTERACTIVE CHECKER */}
      <SeoToolRunner tool={cfg.tool} toolName={cfg.name} mode={cfg.mode ?? "single"} initialUrl={initialUrl} />

      {/* WHAT IT TESTS */}
      <section className="bg-white py-16 sm:py-20 border-t border-stone-100">
        <div className="max-w-4xl mx-auto px-4">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 text-center">{cfg.checksTitle}</h2>
          <p className="mt-3 text-stone-600 text-center">{cfg.checksSub}</p>
          <div className="mt-10 grid gap-6 sm:grid-cols-3">
            {cfg.cards.map((card) => (
              <div key={card.title} className="rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
                <h3 className="font-display text-lg font-bold text-stone-900">{card.title}</h3>
                <p className="mt-2 text-sm text-stone-600 leading-relaxed">{card.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="bg-stone-50 py-16 sm:py-20 border-t border-stone-100">
        <div className="max-w-3xl mx-auto px-4">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 text-center">
            Frequently asked questions
          </h2>
          <div className="mt-10 space-y-8">
            {cfg.faqs.map(([q, a]) => (
              <div key={q}>
                <h3 className="font-display text-lg font-bold text-stone-900">{q}</h3>
                <p className="mt-1 text-stone-600 leading-relaxed">{a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
