import type { Metadata, Viewport } from "next";
import { DM_Sans, Young_Serif } from "next/font/google";
import { ApplicationHeader } from "@/components/navigation/application-header";
import { SiteFooter } from "@/components/navigation/site-footer";
import { MAIN_CONTENT_ID } from "@/components/ui/main-content-id";
import { publicEnv } from "@/config/env";
import { NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { resolveSiteOrigin } from "@/config/site-url";
import { areEnglishAddressesOpen } from "@/lib/language/english-address-gate";
import { wordsIn } from "@/lib/language/words";
import { SITE_WORDS } from "@/lib/language/words/site-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { AppProviders } from "./providers";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700"],
});

const youngSerif = Young_Serif({
  variable: "--font-young-serif",
  subsets: ["latin", "latin-ext"],
  weight: "400",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();

  return {
    // Resolves every relative Open Graph and canonical URL below it against this deployment's own
    // origin. Without it Next emits relative OG URLs, which no link-preview scraper can fetch.
    metadataBase: new URL(resolveSiteOrigin()),
    title: publicEnv.appName,
    // Candidacy is open: there is no age band, no enrolment requirement and no eligibility gate
    // anywhere in the product, so the description names everyone who can register rather than
    // students alone.
    description: wordsIn(PAGE_TITLE_WORDS, language).siteDescription,
    // Indexing is opt-in. Every page inherits this and only the pages in `STATIC_INDEXABLE_PATHS`
    // and the two public dynamic families override it, so a surface added later is withheld from
    // search until someone deliberately opens it. Withholding a page that should have been listed is
    // a missing visitor; exposing one that should not have been is a disclosure nobody audits for.
    robots: NON_INDEXABLE_ROBOTS,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const language = await readRequestLanguage();
  const siteWords = wordsIn(SITE_WORDS, language);
  // Production holds the switch back while the pages it would change are worded in Indonesian only.
  const showsLanguageSwitch = areEnglishAddressesOpen();

  return (
    <html
      lang={language}
      className={`${dmSans.variable} ${youngSerif.variable} h-full antialiased`}
      data-theme="light"
      suppressHydrationWarning
    >
      <body className="min-h-full">
        <AppProviders language={language}>
          <a className="skip-link" href={`#${MAIN_CONTENT_ID}`}>
            {siteWords.skipLink}
          </a>
          <div className="site-layout">
            <ApplicationHeader showsLanguageSwitch={showsLanguageSwitch} />
            <div id={MAIN_CONTENT_ID} className="site-main" tabIndex={-1}>
              {children}
            </div>
            <SiteFooter language={language} />
          </div>
        </AppProviders>
      </body>
    </html>
  );
}
