import SeoToolPage from "@/components/SeoToolPage";

export const metadata = {
  title: "Security Headers Checker — HSTS, CSP & Clickjacking Audit",
  description:
    "Free security headers checker: audit any URL for HSTS, Content-Security-Policy, X-Content-Type-Options, clickjacking protection, Referrer-Policy and Permissions-Policy — scored, header by header.",
  keywords: ["security headers checker", "hsts checker", "csp checker", "security headers test", "x-frame-options checker"],
  alternates: { canonical: "https://frinjo.me/security-headers-checker" },
  openGraph: {
    images: [{ url: "/og-default.jpg", width: 1200, height: 630, alt: "WebStore Pro — Frinjo" }],
    title: "Security Headers Checker | WebStore Pro",
    description: "Six headers that decide how browsers treat your site — HSTS, CSP, nosniff, clickjacking, referrer and permissions, scored.",
    url: "https://frinjo.me/security-headers-checker",
    type: "website",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return (
    <SeoToolPage
      initialUrl={url ?? ""}
      cfg={{
        slug: "security-headers-checker",
        name: "Security Headers Checker",
        tool: "security-headers",
        tagline: "Six headers that decide how browsers treat your site",
        intro:
          "Security headers are set by the server, not the page — and they decide whether browsers will downgrade you to HTTP, run injected scripts, or let any site frame your content. This checker reads the live response headers for any URL and scores the six that matter: HSTS, Content-Security-Policy, X-Content-Type-Options, clickjacking protection, Referrer-Policy and Permissions-Policy.",
        checksTitle: "What does the Security Headers Checker audit?",
        checksSub: "The six response headers that matter, plus HTTPS itself — scored header by header.",
        cards: [
          { title: "HSTS & HTTPS", desc: "HTTPS first — a plain-HTTP URL fails outright. Then HSTS, which stops browsers being downgraded back to HTTP on a first visit." },
          { title: "CSP & clickjacking", desc: "Content-Security-Policy is the strongest single XSS containment header. Clickjacking is covered by X-Frame-Options or CSP frame-ancestors." },
          { title: "The quieter headers", desc: "X-Content-Type-Options: nosniff stops browsers executing uploads as script; Referrer-Policy stops full URLs leaking to third parties; Permissions-Policy scopes camera, mic and geolocation." },
        ],
        faqs: [
          ["Do security headers affect rankings?", "Not directly — the checker scores them as security findings, not ranking factors. HTTPS is the exception: it is the foundation, and a plain-HTTP URL fails this check before headers even matter."],
          ["My site has no CSP — is that a fail?", "No, a warning. A missing CSP is not a ranking factor, but its absence is the first thing a security review flags — it is the strongest single XSS containment header."],
          ["What does HSTS actually do?", "It tells browsers to only ever connect to your site over HTTPS, so a first visit cannot be downgraded to plain HTTP. Without it, that first connection is still interceptable."],
        ],
      }}
    />
  );
}
