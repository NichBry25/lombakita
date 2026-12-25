import type { Metadata } from "next";
import { ButtonLink, Icon } from "@/components/ui";
import { CompetitionSearchForm } from "@/app/competitions/competition-search-form";
import { COMPETITIONS_LISTING, type ListingAddress } from "@/app/competitions/search-params";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { MemphisHeroArt } from "@/components/home/memphis-hero-art";
import { FeaturedCarousel } from "@/components/home/featured-carousel";
import { listFeaturedCompetitions } from "@/server/competitions/competition-public-service";
import { readRequestLanguage } from "@/server/language/request-language";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { HOME_WORDS } from "@/lib/language/words/home-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { logger } from "@/lib/logger";
import type { PublicCompetitionItem } from "@/server/competitions/competition-public-service";

// Title and description come from the root layout, which already states what Lombakita is for the
// landing page's benefit. Declared here only to opt the page into indexing and to give the link
// preview an explicit subject.
export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const titleWords = wordsIn(PAGE_TITLE_WORDS, language);
  const alternates = searchAlternatesOf("/", language);

  return {
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: {
      title: "Lombakita",
      description: titleWords.siteDescription,
      url: alternates.canonical,
      type: "website",
    },
  };
}

const HERO_ART_START_LAYOUT_SEED = 0x9e3779b1;

// One half, repeated enough to overflow the ribbon even on a wide monitor, then doubled
// so the translateX(-50%) loop lands the second half exactly over the first — no blank run.
const repeatAcrossMarquee = (ribbonWords: readonly string[]): string[] => {
  const marqueeHalf = Array.from({ length: 9 }, () => ribbonWords).flat();
  return [...marqueeHalf, ...marqueeHalf];
};

// Featured placement is a decorative rail, not core to the page. A fetch failure (e.g. the DB
// is unreachable) degrades to no rail rather than taking down the whole public homepage — but
// the failure is still recorded so a broken featured system is never hidden.
const loadFeaturedCompetitionsOrEmpty = async (): Promise<PublicCompetitionItem[]> => {
  try {
    return await listFeaturedCompetitions(4);
  } catch (error) {
    logger.error("home.featured-competitions.load-failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
};

export default async function HomePage() {
  const language = await readRequestLanguage();
  const words = wordsIn(HOME_WORDS, language);
  const listing: ListingAddress = {
    path: addressInLanguage(language, COMPETITIONS_LISTING.path),
  };
  const marqueeItems = repeatAcrossMarquee(words.ribbonWords);
  const featuredCompetitions = await loadFeaturedCompetitionsOrEmpty();

  return (
    <main>
      <section className="brand-band home-hero">
        <div className="home-hero-inner">
          <MemphisHeroArt layoutSeed={HERO_ART_START_LAYOUT_SEED} />

          <div className="home-hero-main" data-hero-clearing>
            <div className="home-hero-copy stack-md">
              <h1>
                {words.headingLead} <span className="lime-marker">{words.headingMarked}</span>
              </h1>
            </div>

            <CompetitionSearchForm params={{}} variant="home" listing={listing} />
          </div>
        </div>
      </section>

      <div className="home-marquee" aria-hidden="true">
        <div className="home-marquee-track">
          {marqueeItems.map((word, index) => (
            <span key={index}>{word}</span>
          ))}
        </div>
      </div>

      {featuredCompetitions.length > 0 ? (
        <section className="page-section">
          <div className="content-shell stack-lg">
            <FeaturedCarousel items={featuredCompetitions} />
          </div>
        </section>
      ) : null}

      <section className="page-section">
        <div className="content-shell">
          <div className="brand-band home-organizer-cta">
            <div className="stack-sm">
              <h2>{words.addCompetitionHeading}</h2>
            </div>
            <ButtonLink
              href={addressInLanguage(language, "/tambah-lomba")}
              variant="primary"
              size="lg"
              prefetch={false}
            >
              {words.addCompetitionButton}
              <Icon name="arrow-right" size="md" />
            </ButtonLink>
          </div>
        </div>
      </section>
    </main>
  );
}
