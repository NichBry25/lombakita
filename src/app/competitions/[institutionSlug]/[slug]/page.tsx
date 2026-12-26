import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { CompetitionCard } from "@/components/competitions/competition-card";
import { ReportCompetitionButton } from "@/components/competitions/report-competition-dialog";
import type { ReactNode } from "react";
import { ButtonLink, Feedback, Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { INDEXABLE_ROBOTS, NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { isSelfServiceRole, sessionHasRole } from "@/lib/access/roles";
import { signInLinkOf } from "@/lib/auth/signInLinkOf";
import {
  buildContactWhatsAppHref,
  formatContactPhone,
} from "@/lib/competitions/competition-contacts";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionCancellationReasonLabel } from "@/lib/competitions/competition-participation";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_CARD_WORDS } from "@/lib/language/words/competition-card-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { getCurrentSession } from "@/server/auth/session";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  type PublicCompetitionDetail,
  type PublicCompetitionItem,
} from "@/server/competitions/competition-public-service";
import { loadPublicWinnerLines } from "@/server/competitions/public-winners-read";
import { isSavedCompetition } from "@/server/saved-competitions/saved-competition-service";
import {
  getMyReview,
  getReviewSummary,
  listPublicReviews,
  resolveReviewEligibility,
} from "@/server/competitions/competition-reviews-service";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { isCompetitionHost } from "@/server/competitions/competition-access";
import { hasViewerReportedCompetition } from "@/server/competitions/competition-report-service";
import {
  findRedirectTarget,
  getPublicRepostDetail,
  getPublicRepostTeaser,
  isTakenDownRepostAt,
  type RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import { fullRepostViewerOf } from "@/server/reposts/repost-viewer";
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { FeeValue, WinnerList } from "./repost-category-section";
import { DetailHeroPoster, type HeroPoster } from "./detail-hero-poster";
import { posterViewPathOf } from "./poster-view-path";
import { DetailLinimasa } from "./detail-linimasa";
import { DetailHeroBand } from "./detail-hero-band";
import { DetailReviews, reviewsPagePathOf } from "./detail-reviews";
import {
  CabangLombaTabs,
  DetailFacts,
  earliestCloseAhead,
  getCompetitionPhaseDate,
  holdsCabangWithDifferentCloses,
  KetentuanSection,
  linimasaNodesOf,
  PrizesSection,
  SideCardDate,
  sideDateOf,
  singleCabangKetentuanRows,
  type FactCell,
} from "./detail-hosted-parts";
import { ExternalLink } from "./repost-page-parts";
import { RepostDetail } from "./repost-detail";
import { RepostTeaser, type RepostTeaserCompetition } from "./repost-teaser";
import { RepostRemoved } from "./repost-removed";
import { RegisterStickyBar } from "./register-sticky-bar";
import { shouldShowRegisterBar } from "./register-bar-rule";
import { isCalendarTheMainAction, RegistrationButton } from "./registration-button";
import { candidateRoleOfferPath } from "./candidate-role-offer-path";
import { SaveButton } from "./save-button";
import { DetailActions } from "./detail-actions";
import { CompetitionReviewForm } from "./competition-review-form";
import { formatTeamSizeText } from "./team-size-utils";
import { isPaidCompetition } from "@/lib/competitions/paid-competition";

// The fee and its currency are read TOGETHER. `fee_amount` is an integer count of the currency's
// smallest unit (@/lib/finance/money), so the number alone does not say what it means. The same
// 50000 is Rp 50.000 under IDR's exponent 0 and $500.00 under USD's exponent 2. Formatting it
// without reading the currency beside it is the exact defect that convention exists to prevent,
// and it is why this surface previously showed a price the API never denominated.
function ContactPersons({ contacts }: { contacts: PublicCompetitionDetail["contacts"] }) {
  return (
    <ul className="stack-xs">
      {contacts.map((contact) => (
        <li key={contact.id}>
          <strong>{contact.name}</strong> · {contact.roleLabel} ·{" "}
          <a
            href={buildContactWhatsAppHref(contact.phone)}
            target="_blank"
            rel="noopener noreferrer"
            className="data-text"
          >
            {formatContactPhone(contact.phone)}
          </a>
        </li>
      ))}
    </ul>
  );
}

function FeeDisplay({
  feeAmount,
  feeCurrency,
  language,
}: {
  feeAmount: number | null;
  feeCurrency: string | null;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (!isPaidCompetition(feeAmount)) {
    return <p className="detail-fee-free">{words.free}</p>;
  }

  // Non-null once isPaidCompetition passes; the CHECK constraint requires a currency on any
  // priced competition, so the fallback is unreachable rather than a guess at what was meant.
  const currency = feeCurrency ?? "IDR";

  return (
    <div className="stack-xs">
      <p className="detail-fee-amount">{formatRupiah(feeAmount as number, currency, language)}</p>
      <p className="detail-rail-note">{words.onlinePaymentSoon}</p>
    </div>
  );
}

function CabangFeeDisplay({
  facts,
  language,
}: {
  facts: NonNullable<PublicCompetitionDetail["cabangFeeFacts"]>;
  language: AppLanguage;
}) {
  const feeText = competitionCardFeeText({ kind: "cabang", ...facts }, language);
  const isFree = feeText === wordsIn(COMPETITION_CARD_WORDS, language).free;
  if (isFree) return <p className="detail-fee-free">{feeText}</p>;
  return (
    <div className="stack-xs">
      <p className="detail-fee-amount">{feeText}</p>
      <p className="detail-rail-note">
        {wordsIn(COMPETITION_PAGE_WORDS, language).onlinePaymentSoon}
      </p>
    </div>
  );
}

function OrganizerVerificationMark({
  isVerified,
  language,
}: {
  isVerified: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (!isVerified) {
    return <span className="detail-organizer-unverified">{words.organizerUnverified}</span>;
  }
  return (
    <span className="detail-organizer-verified">
      <Icon name="check" size="sm" aria-hidden="true" />
      {words.organizerVerified}
    </span>
  );
}

type ReviewEligibility = Awaited<ReturnType<typeof resolveReviewEligibility>> | null;

// What this viewer can do about reviewing, said once under the reviews.
function ReviewNotice({
  eligibility,
  canReview,
  isCandidate,
  isHost,
  isSignedIn,
  signInPath,
  language,
}: {
  eligibility: ReviewEligibility;
  canReview: boolean;
  isCandidate: boolean;
  isHost: boolean;
  isSignedIn: boolean;
  signInPath: string;
  language: AppLanguage;
}) {
  if (canReview) return null;
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (eligibility === "not_open_yet") {
    return <p className="record-meta">{words.reviewsOpenAfterResults}</p>;
  }
  if (eligibility === "competition_cancelled") {
    return <p className="record-meta">{words.reviewsClosedByCancellation}</p>;
  }
  if (isCandidate && !isHost) {
    return <p className="record-meta">{words.takePartToReview}</p>;
  }
  if (!isSignedIn) {
    return (
      <p className="record-meta">
        <Link href={signInPath}>{words.signInLink}</Link>
        {words.afterSignInToReview}
      </p>
    );
  }
  return null;
}

const heroTagsOf = (competition: PublicCompetitionDetail, language: AppLanguage): string[] => {
  const topicTags = competition.topics.map((topic) => getCompetitionTopicLabel(topic, language));
  if (!competition.mode) return topicTags;
  return [...topicTags, getCompetitionModeLabel(competition.mode, language)];
};

// The posters that can be shown, the first on the hero card. One whose address could not be
// signed is left out.
const heroPostersOf = (competition: PublicCompetitionDetail): HeroPoster[] =>
  competition.images.flatMap((image) => {
    if (!image.previewUrl) return [];
    const viewPath = posterViewPathOf(competition.id, image.id);
    return [{ id: image.id, url: image.previewUrl, number: image.position + 1, viewPath }];
  });

type CabangView = PublicCompetitionDetail["cabang"][number];

// A cabang with several price waves, or a price per person or per team, lists its waves under the
// price so none of them is lost.
const showsFeeWaves = (cabang: CabangView): boolean =>
  cabang.feeState === "stated" && (cabang.feeWaves.length > 1 || Boolean(cabang.feeBasis));

function FeeFact({
  competition,
  onlyCabang,
  language,
}: {
  competition: PublicCompetitionDetail;
  onlyCabang: CabangView | null;
  language: AppLanguage;
}) {
  return (
    <div className="stack-xs">
      {competition.cabangFeeFacts !== null ? (
        <CabangFeeDisplay facts={competition.cabangFeeFacts} language={language} />
      ) : (
        <FeeDisplay
          feeAmount={competition.feeAmount}
          feeCurrency={competition.feeCurrency}
          language={language}
        />
      )}
      {onlyCabang && showsFeeWaves(onlyCabang) ? (
        <FeeValue category={onlyCabang} kind="hosted" language={language} />
      ) : null}
    </div>
  );
}

const moneyText = (amount: number | null, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return amount === null ? words.notStated : `Rp ${words.numberText(amount)}`;
};

const teamSizeCellOf = (
  competition: PublicCompetitionDetail,
  onlyCabang: CabangView | null,
  showTeamSize: boolean,
  language: AppLanguage,
): FactCell | null => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (onlyCabang) {
    const isTeam = onlyCabang.mode === "team" || onlyCabang.mode === "both";
    if (!isTeam) return null;
    const text = formatTeamSizeText(onlyCabang.minTeamSize, onlyCabang.maxTeamSize, language);
    return { label: words.teamSizeLabel, value: text || words.notStated };
  }
  if (!showTeamSize) return null;
  return {
    label: words.teamSizeLabel,
    value: formatTeamSizeText(competition.minTeamSize, competition.maxTeamSize, language),
  };
};

/** The facts card: fee, prize total and registrants large, the smaller facts below them. */
const factCellsOf = (
  competition: PublicCompetitionDetail,
  onlyCabang: CabangView | null,
  options: { showsRegistrantCount: boolean; showTeamSize: boolean; locationText: string },
  language: AppLanguage,
): { main: FactCell[]; more: FactCell[] } => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const location: FactCell = { label: words.location, value: options.locationText };
  const prizeTotal = competition.prizePoolTotal ?? onlyCabang?.prizeTotalAmount ?? null;
  const main: FactCell[] = [
    {
      label: words.registrationFee,
      value: <FeeFact competition={competition} onlyCabang={onlyCabang} language={language} />,
    },
    { label: words.totalPrizes, value: moneyText(prizeTotal, language) },
    options.showsRegistrantCount
      ? {
          label: words.registered,
          value: words.participantCount(competition.registrantCount),
        }
      : location,
  ];
  const minimumEntries = onlyCabang?.minimumParticipantEntries ?? 0;
  const more = [
    teamSizeCellOf(competition, onlyCabang, options.showTeamSize, language),
    minimumEntries >= 1
      ? { label: words.minimumParticipants, value: words.entryCount(minimumEntries) }
      : null,
    options.showsRegistrantCount ? location : null,
    isPhysicalLocation(competition.location)
      ? { label: words.city, value: competition.locationCity || words.notStated }
      : null,
  ].filter((cell): cell is FactCell => cell !== null);
  return { main, more };
};

/** Ketentuan: who may join, the eligibility note, the description, the guidebook and contacts. */
const ketentuanRowsOf = (
  competition: PublicCompetitionDetail,
  onlyCabang: CabangView | null,
  holdsHostedCabang: boolean,
  audienceText: string,
  language: AppLanguage,
): { label: string; value: ReactNode }[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const rows: { label: string; value: ReactNode }[] = [];
  if (onlyCabang) rows.push(...singleCabangKetentuanRows(onlyCabang, language));
  if (!holdsHostedCabang) rows.push({ label: words.participants, value: audienceText });
  if (competition.eligibilityNote) {
    rows.push({ label: words.eligibility, value: competition.eligibilityNote });
  }
  if (onlyCabang?.description) {
    rows.push({ label: words.cabangDescription, value: onlyCabang.description });
  }
  if (competition.guidebookUrl) {
    rows.push({
      label: words.guidebook,
      value: (
        <ExternalLink href={competition.guidebookUrl} language={language}>
          {words.openGuidebook}
        </ExternalLink>
      ),
    });
  }
  if (competition.contacts.length > 0) {
    rows.push({
      label: words.contact,
      value: <ContactPersons contacts={competition.contacts} />,
    });
  }
  return rows;
};

function CompetitionRail({ heading, items }: { heading: string; items: PublicCompetitionItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="content-shell detail-rail-section stack-md">
      <h2 className="section-title">{heading}</h2>
      <div className="competition-grid">
        {items.map((item) => (
          <CompetitionCard key={item.id} competition={item} />
        ))}
      </div>
    </section>
  );
}

// Long descriptions are organizer prose with no length discipline. Search results and link
// previews both truncate around this point, so the cut happens here where a trailing ellipsis can
// be added rather than mid-word in someone else's UI.
const SHARE_DESCRIPTION_LIMIT = 200;

const summarizeDescription = (description: string): string => {
  const collapsed = description.replace(/\s+/g, " ").trim();
  return collapsed.length > SHARE_DESCRIPTION_LIMIT
    ? `${collapsed.slice(0, SHARE_DESCRIPTION_LIMIT).trimEnd()}…`
    : collapsed;
};

const toShareDescription = (
  competition: PublicCompetitionDetail,
  language: AppLanguage,
): string => {
  const summary = summarizeDescription(competition.description);
  if (summary.length > 0) return summary;

  const titleWords = wordsIn(PAGE_TITLE_WORDS, language);
  return titleWords.competitionDescription(competition.title, competition.organizer.name);
};

// A competition without a channel is a hosted one, as in a record that predates reposts.
const isRepostChannel = (channel: PublicCompetitionDetail["channel"] | undefined): boolean =>
  channel === "staff_repost" || channel === "manual_repost";

// The preview image is the share-image route, not the poster's own address: that address is signed
// for one hour, and a link preview fetches it later than that. The address names the first poster's
// id, so it changes when the first poster does.
const shareImagePathOf = (competitionId: string, firstImageId: string): string =>
  `/api/v1/competitions/${competitionId}/share-image/${firstImageId}`;

async function buildRepostMetadata(
  competition: PublicCompetitionDetail,
  institutionSlug: string,
  slug: string,
  language: AppLanguage,
): Promise<Metadata> {
  const teaser = await getPublicRepostTeaser(competition.id);
  const organizerLine = teaser?.organizerLine ?? competition.organizer.name;
  const title = `${competition.title} · ${organizerLine} · Lombakita`;
  // A link preview is read without a session, so it says what the signed-out page says and leaves
  // the description out.
  const description = wordsIn(PAGE_TITLE_WORDS, language).repostDescription(organizerLine);
  const alternates = searchAlternatesOf(`/competitions/${institutionSlug}/${slug}`, language);
  const withheldFromIndex = competition.underReview || competition.registrationPaused;
  const firstPosterId = teaser?.firstPosterId ?? null;
  const hasPoster = firstPosterId !== null;

  return {
    title,
    description,
    robots: withheldFromIndex ? NON_INDEXABLE_ROBOTS : INDEXABLE_ROBOTS,
    alternates,
    openGraph: {
      title,
      description,
      url: alternates.canonical,
      type: "article",
      siteName: "Lombakita",
      images: hasPoster ? [{ url: shareImagePathOf(competition.id, firstPosterId) }] : undefined,
    },
    twitter: {
      card: hasPoster ? "summary_large_image" : "summary",
      title,
      description,
    },
  };
}

/**
 * Per-competition title, description and Open Graph tags.
 *
 * Without this the page inherited the root layout's site-wide title and description, so every
 * competition ever shared looked like every other one: a crawler saw one page repeated, and a link
 * pasted into WhatsApp — the channel this audience actually shares in, and one that reads Open
 * Graph rather than the page — previewed as "Lombakita" instead of the competition.
 *
 * An unpublished, archived or withheld competition resolves to null here exactly as it does in the
 * page body, and gets the root layout's withholding `robots` default rather than an invitation to
 * index a page that will answer 404.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ institutionSlug: string; slug: string }>;
}): Promise<Metadata> {
  const { institutionSlug, slug } = await params;
  const competition = await getPublicCompetitionDetail(institutionSlug, slug);
  const language = await readRequestLanguage();
  const titleWords = wordsIn(PAGE_TITLE_WORDS, language);

  if (!competition) {
    if (await isTakenDownRepostAt(institutionSlug, slug)) {
      return { title: titleWords.removedRepostTitle, robots: NON_INDEXABLE_ROBOTS };
    }
    return { title: titleWords.notFoundTitle };
  }

  if (isRepostChannel(competition.channel)) {
    return buildRepostMetadata(competition, institutionSlug, slug, language);
  }

  const title = `${competition.title} · ${competition.organizer.name} · Lombakita`;
  const description = toShareDescription(competition, language);
  const alternates = searchAlternatesOf(`/competitions/${institutionSlug}/${slug}`, language);
  // A page off the list and the sitemap while frozen or waiting is not offered to an index either.
  const withheldFromIndex = competition.underReview || competition.registrationPaused;
  // The first poster is the preview. Without one the organizer's logo is the only image this page
  // owns, and an organizer who never uploaded one gets a text-only card rather than someone else's
  // picture.
  const firstImage = competition.images[0];
  const previewImageUrl = firstImage
    ? shareImagePathOf(competition.id, firstImage.id)
    : competition.organizer.logoUrl;

  return {
    title,
    description,
    robots: withheldFromIndex ? NON_INDEXABLE_ROBOTS : INDEXABLE_ROBOTS,
    alternates,
    openGraph: {
      title,
      description,
      url: alternates.canonical,
      type: "article",
      siteName: "Lombakita",
      images: previewImageUrl ? [{ url: previewImageUrl }] : undefined,
    },
    twitter: {
      card: previewImageUrl ? "summary_large_image" : "summary",
      title,
      description,
    },
  };
}

type CurrentSession = Awaited<ReturnType<typeof getCurrentSession>>;

// No live competition holds this address. A repost that was taken down answers with the removed
// page, a competition that moved answers with a permanent redirect to its current address, and
// anything else is not found.
async function answerForMissingCompetition(
  institutionSlug: string,
  slug: string,
  language: AppLanguage,
) {
  if (await isTakenDownRepostAt(institutionSlug, slug)) {
    return <RepostRemoved language={language} />;
  }

  const target = await findRedirectTarget(institutionSlug, slug);
  if (target) {
    const movedPath = `/competitions/${target.institutionSlug}/${target.competitionSlug}`;
    permanentRedirect(addressInLanguage(language, movedPath));
  }
  notFound();
}

type RepostRails = {
  // Null for a repost in the house workspace, which names no organiser to show more from.
  organizerRail: PublicCompetitionItem[] | null;
  relatedRail: PublicCompetitionItem[];
};

// The two rails under a repost: more from its organiser, and Lomba of its first topic.
async function readRepostRails(
  showsOrganizerRail: boolean,
  firstTopic: RepostTeaserCategoryView["topics"][number] | undefined,
  institutionSlug: string,
  slug: string,
): Promise<RepostRails> {
  const [organizerRailResult, relatedRailResult] = await Promise.all([
    showsOrganizerRail
      ? listPublicCompetitions({ institutionSlug, limit: 4 })
      : Promise.resolve(null),
    listPublicCompetitions(firstTopic ? { topics: [firstTopic], limit: 8 } : { limit: 8 }),
  ]);
  const organizerRail = (organizerRailResult?.data ?? [])
    .filter((c) => c.slug !== slug)
    .slice(0, 3);
  const organizerRailIds = new Set(organizerRail.map((c) => c.id));
  const relatedRail = relatedRailResult.data
    .filter((c) => !(c.institutionSlug === institutionSlug && c.slug === slug))
    .filter((c) => !organizerRailIds.has(c.id))
    .slice(0, 3);
  return { organizerRail: showsOrganizerRail ? organizerRail : null, relatedRail };
}

function RepostRailSections({
  rails,
  organizerLine,
  language,
}: {
  rails: RepostRails;
  organizerLine: string;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <>
      {rails.organizerRail ? (
        <CompetitionRail heading={words.moreFrom(organizerLine)} items={rails.organizerRail} />
      ) : null}
      <CompetitionRail heading={words.similarCompetitions} items={rails.relatedRail} />
    </>
  );
}

// Built value by value, so what the short page may not show is not on the object it is given.
const teaserCompetitionOf = (competition: PublicCompetitionDetail): RepostTeaserCompetition => ({
  id: competition.id,
  title: competition.title,
  registrationStartAt: competition.registrationStartAt,
  registrationEndAt: competition.registrationEndAt,
  eventStartAt: competition.eventStartAt,
  eventEndAt: competition.eventEndAt,
  location: competition.location,
  phase: competition.phase,
  underReview: competition.underReview,
  cabangFeeFacts: competition.cabangFeeFacts,
  organizer: {
    slug: competition.organizer.slug,
    isHouseWorkspace: competition.organizer.isHouseWorkspace,
    logoUrl: competition.organizer.logoUrl,
  },
});

// The page of a repost for a visitor who is not signed in. It is given the teaser and the few
// competition values the short page shows, so no link that leaves for the organiser, no contact
// number and no description is in its reach.
async function renderRepostTeaserPage(
  competition: RepostTeaserCompetition,
  institutionSlug: string,
  slug: string,
  language: AppLanguage,
) {
  const teaser = await getPublicRepostTeaser(competition.id);
  if (!teaser) notFound();

  const competitionPath = addressInLanguage(language, `/competitions/${institutionSlug}/${slug}`);
  const signInPath = signInLinkOf(competitionPath);
  const firstTopic = teaser.categories[0]?.topics[0];
  const showsOrganizerRail = !competition.organizer.isHouseWorkspace;
  const rails = await readRepostRails(showsOrganizerRail, firstTopic, institutionSlug, slug);

  return (
    <main>
      <RepostTeaser
        competition={competition}
        teaser={teaser}
        signInPath={signInPath}
        now={new Date()}
        language={language}
      />
      <RepostRailSections rails={rails} organizerLine={teaser.organizerLine} language={language} />
    </main>
  );
}

// The page of a repost. It reads and renders none of what only a hosted competition has: reviews,
// the review form, the organizer verification, the register bar or a registration button. Everyone
// but the full repost viewer of fullRepostViewerOf (an account that still exists, is active and is
// not suspended) gets the short page.
async function renderRepostPage(
  competition: PublicCompetitionDetail,
  session: CurrentSession,
  institutionSlug: string,
  slug: string,
  language: AppLanguage,
) {
  const user = fullRepostViewerOf(session);
  if (!user) {
    const teaserCompetition = teaserCompetitionOf(competition);
    return renderRepostTeaserPage(teaserCompetition, institutionSlug, slug, language);
  }

  const repost = await getPublicRepostDetail(competition.id);
  if (!repost) notFound();

  const isHost = await isCompetitionHost(user.id, competition.id);
  const viewerHasReported = isHost
    ? false
    : await hasViewerReportedCompetition(user.id, competition.id);
  const canSave = isSelfServiceRole(user.role);
  const initialSaved = canSave ? await isSavedCompetition(user.id, competition.id) : false;
  const viewer = { userId: user.id, canSave, initialSaved, viewerHasReported, isHost };

  const firstTopic = repost.categories[0]?.topics[0];
  const showsOrganizerRail = !competition.organizer.isHouseWorkspace;
  const rails = await readRepostRails(showsOrganizerRail, firstTopic, institutionSlug, slug);

  return (
    <main>
      <RepostDetail
        competition={competition}
        repost={repost}
        viewer={viewer}
        now={new Date()}
        language={language}
      />
      <RepostRailSections rails={rails} organizerLine={repost.organizerLine} language={language} />
    </main>
  );
}

export default async function CompetitionDetailPage({
  params,
}: {
  params: Promise<{ institutionSlug: string; slug: string }>;
}) {
  const { institutionSlug, slug } = await params;
  const [competition, session, language] = await Promise.all([
    getPublicCompetitionDetail(institutionSlug, slug),
    getCurrentSession(),
    readRequestLanguage(),
  ]);
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);

  if (!competition) return answerForMissingCompetition(institutionSlug, slug, language);

  if (isRepostChannel(competition.channel)) {
    return renderRepostPage(competition, session, institutionSlug, slug, language);
  }

  const isHostOfCompetition = session?.user
    ? await isCompetitionHost(session.user.id, competition.id)
    : false;

  const viewerHasReported =
    session?.user && !isHostOfCompetition
      ? await hasViewerReportedCompetition(session.user.id, competition.id)
      : false;

  const isCandidate = sessionHasRole(
    session?.user?.role,
    session?.user?.verifiedRoles,
    "candidate",
  );
  const canSave = isSelfServiceRole(session?.user?.role);
  const isStaffViewer = Boolean(session?.user) && !canSave;
  const initialSaved = canSave ? await isSavedCompetition(session!.user.id, competition.id) : false;

  const registrationPath = `/competitions/${institutionSlug}/${slug}/registration`;
  const competitionPath = addressInLanguage(language, `/competitions/${institutionSlug}/${slug}`);
  const signInPath = signInLinkOf(competitionPath);
  const calendarEvent = {
    competitionId: competition.id,
    title: competition.title,
    eventStartAt: competition.eventStartAt
      ? new Date(competition.eventStartAt).toISOString()
      : null,
    eventEndAt: competition.eventEndAt ? new Date(competition.eventEndAt).toISOString() : null,
    description: competition.description,
  };
  const roleOfferPath = candidateRoleOfferPath(
    session?.user?.role,
    session?.user?.verifiedRoles,
    competitionPath,
  );
  const holdsHostedCabang = competition.cabang.length > 0;
  const winnerLinesByCategoryId = holdsHostedCabang
    ? await loadPublicWinnerLines(competition.id)
    : {};
  const showsRegistrantCount = holdsHostedCabang
    ? competition.cabang.every((cabang) => (cabang.minimumParticipantEntries ?? 0) === 0)
    : (competition.minimumParticipantEntries ?? 0) === 0;
  const showTeamSize =
    competition.mode !== "individual" &&
    (competition.minTeamSize !== null || competition.maxTeamSize !== null);
  const locationText =
    getCompetitionLocationLabel(competition.location, language) || words.notFilledIn;
  const audienceText = formatAudienceLabels(competition.audience, language) || words.notFilledIn;

  const firstTopic = competition.topics[0];
  const [organizerRailResult, relatedRailResult, reviewSummary, reviews, institutionVerification] =
    await Promise.all([
      listPublicCompetitions({ institutionSlug, limit: 4 }),
      listPublicCompetitions(firstTopic ? { topics: [firstTopic], limit: 8 } : { limit: 8 }),
      getReviewSummary(competition.id),
      listPublicReviews(competition.id, session?.user?.id ?? null, 3),
      loadInstitutionVerificationSummaryBySlug(institutionSlug),
    ]);

  const reviewEligibility = isCandidate
    ? await resolveReviewEligibility(session!.user.id, competition.id, new Date())
    : null;
  const canReview = reviewEligibility === "eligible";
  const myReview = canReview ? await getMyReview(session!.user.id, competition.id) : null;
  const organizerIsVerified = institutionVerification?.verificationStatus === "verified";
  const competitionPhaseDate = getCompetitionPhaseDate(competition.phase, competition, new Date());
  const hasSeveralCloses = holdsCabangWithDifferentCloses(competition.cabang);

  const organizerRail = organizerRailResult.data.filter((c) => c.slug !== slug).slice(0, 3);
  const organizerRailIds = new Set(organizerRail.map((c) => c.id));
  const relatedRail = relatedRailResult.data
    .filter((c) => !(c.institutionSlug === institutionSlug && c.slug === slug))
    .filter((c) => !organizerRailIds.has(c.id))
    .slice(0, 3);

  const now = new Date();
  const onlyCabang = competition.cabang.length === 1 ? (competition.cabang[0] ?? null) : null;
  const onlyCabangWinners = onlyCabang ? (winnerLinesByCategoryId[onlyCabang.id] ?? []) : [];
  const nearestClose = hasSeveralCloses ? earliestCloseAhead(competition.cabang, now) : null;
  const linimasaNodes = linimasaNodesOf(competition, nearestClose, now, language);
  const prizes = onlyCabang ? onlyCabang.prizes : holdsHostedCabang ? [] : competition.prizes;
  const sideDate = sideDateOf(
    competition,
    competition.phase,
    competitionPhaseDate,
    hasSeveralCloses,
    language,
  );
  const heroPosters = heroPostersOf(competition);
  const firstImage = competition.images[0];
  const tintSourcePath =
    heroPosters.length > 0 && firstImage ? shareImagePathOf(competition.id, firstImage.id) : null;
  const factCells = factCellsOf(
    competition,
    onlyCabang,
    { showsRegistrantCount, showTeamSize: showTeamSize && !holdsHostedCabang, locationText },
    language,
  );
  const ketentuanRows = ketentuanRowsOf(
    competition,
    onlyCabang,
    holdsHostedCabang,
    audienceText,
    language,
  );

  return (
    <main>
      {competition.underReview ? (
        <div className="detail-alert-strip">
          <div className="content-shell">
            <Feedback tone="warning" lead={words.underReviewTitle}>
              <p>{words.underReviewBody}</p>
              <p>
                <ButtonLink
                  href={addressInLanguage(language, "/panduan#pemeriksaan")}
                  variant="link"
                  size="sm"
                >
                  {words.underReviewHelpLink}
                </ButtonLink>
              </p>
            </Feedback>
          </div>
        </div>
      ) : null}

      <DetailHeroBand
        topicForColour={firstTopic}
        phase={competition.phase}
        underReview={competition.underReview}
        title={competition.title}
        description={competition.description || null}
        tags={heroTagsOf(competition, language)}
        organizerLogoUrl={competition.organizer.logoUrl}
        organizerName={
          <Link
            href={addressInLanguage(language, `/institution/${competition.organizer.slug}`)}
            className="detail-organizer-link"
          >
            {competition.organizer.name}
          </Link>
        }
        organizerMark={
          <OrganizerVerificationMark isVerified={organizerIsVerified} language={language} />
        }
        poster={
          <DetailHeroPoster
            title={competition.title}
            posters={heroPosters}
            tintSourcePath={tintSourcePath}
          />
        }
        language={language}
      />

      <div className="page-shell detail-layout detail-layout-hosted">
        <article className="detail-main detail-main-hosted">
          {competition.cancelledAt ? (
            <section
              className="feedback stack-xs"
              data-tone="error"
              aria-labelledby="cancelled-title"
            >
              <h2 id="cancelled-title">{words.cancelledHeading}</h2>
              <p>
                {getCompetitionCancellationReasonLabel(
                  competition.cancellationReason,
                  competition.cabang.length,
                  language,
                ) ?? words.cancelledFallbackReason}
              </p>
              <p className="data-text">
                {words.cancelledOnLead}{" "}
                {competition.cancelledAt ? (
                  <LocalDate value={competition.cancelledAt} format="longDateTime" />
                ) : (
                  "—"
                )}
              </p>
            </section>
          ) : null}

          <DetailFacts main={factCells.main} more={factCells.more} language={language} />

          {linimasaNodes.length > 0 ? (
            <DetailLinimasa nodes={linimasaNodes} nowIso={now.toISOString()} />
          ) : null}

          {prizes.length > 0 ? <PrizesSection prizes={prizes} language={language} /> : null}

          {onlyCabangWinners.length > 0 ? (
            <section className="stack-md" aria-labelledby="winners-heading">
              <h2 id="winners-heading" className="section-title">
                {words.winners}
              </h2>
              <WinnerList winners={onlyCabangWinners} />
            </section>
          ) : null}

          {competition.cabang.length > 1 ? (
            <CabangLombaTabs
              cabang={competition.cabang}
              isLombaClosed={competition.ctaState === "closed"}
              now={now}
              winnerLinesByCategoryId={winnerLinesByCategoryId}
              language={language}
            />
          ) : null}

          <KetentuanSection rows={ketentuanRows} language={language} />

          <DetailReviews
            summary={reviewSummary}
            reviews={reviews}
            competitionId={competition.id}
            expectedUserId={session?.user?.id ?? null}
            allReviewsHref={addressInLanguage(language, reviewsPagePathOf(institutionSlug, slug))}
            form={
              canReview ? (
                <CompetitionReviewForm
                  competitionId={competition.id}
                  expectedUserId={session!.user.id}
                  initialReview={myReview ? { stars: myReview.stars, body: myReview.body } : null}
                />
              ) : null
            }
            notice={
              <ReviewNotice
                eligibility={reviewEligibility}
                canReview={canReview}
                isCandidate={isCandidate}
                isHost={isHostOfCompetition}
                isSignedIn={Boolean(session?.user)}
                signInPath={signInPath}
                language={language}
              />
            }
            language={language}
          />
        </article>

        <aside className="detail-side" aria-label={words.registrationSummaryName}>
          <div className="detail-side-body">
            <SideCardDate
              date={sideDate}
              now={now}
              isLate={competition.phase === "results_overdue"}
              language={language}
            />
            <div className="detail-primary-actions" id="register-actions">
              {isHostOfCompetition ? (
                <p className="detail-rail-note">{words.hostCannotJoin}</p>
              ) : isStaffViewer ? null : (
                <RegistrationButton
                  ctaState={competition.ctaState}
                  registrationPath={registrationPath}
                  signInPath={signInPath}
                  candidateRoleOfferPath={roleOfferPath}
                  isCandidate={isCandidate}
                  isSignedIn={Boolean(session?.user)}
                  isCancelled={competition.cancelledAt !== null}
                  isUnderReview={competition.underReview}
                  calendarEvent={calendarEvent}
                  language={language}
                />
              )}
              {canSave ? (
                <SaveButton
                  competitionId={competition.id}
                  initialSaved={initialSaved}
                  expectedUserId={session!.user.id}
                />
              ) : null}
            </div>
            {competition.registrationPaused && !competition.underReview ? (
              <p className="detail-rail-note">{words.registrationPausedNote}</p>
            ) : null}
            {competition.phase === "results_overdue" ? (
              <p className="detail-rail-note" data-tone="danger">
                {words.visitOrganizerProfile}
              </p>
            ) : null}
            {!session?.user ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>{words.signInLink}</Link>
                {words.afterSignInToRegisterAndSave}
              </p>
            ) : null}
            {session?.user && !isHostOfCompetition && !isCandidate && roleOfferPath === null ? (
              <p className="detail-rail-note">{words.onlyCandidatesRegister}</p>
            ) : null}
          </div>
          <div className="detail-side-footer">
            <DetailActions
              {...calendarEvent}
              withCalendar={
                isHostOfCompetition ||
                !isCalendarTheMainAction({
                  ctaState: competition.ctaState,
                  isCancelled: competition.cancelledAt !== null,
                  calendarEvent,
                })
              }
            />
            {!session?.user ? (
              <ButtonLink
                href={signInPath}
                variant="link"
                size="sm"
                leadingIcon={<Icon name="alert-triangle" size="sm" />}
              >
                {words.report}
              </ButtonLink>
            ) : null}
            {session?.user && !isHostOfCompetition ? (
              <ReportCompetitionButton
                competitionId={competition.id}
                expectedUserId={session.user.id}
                initialReported={viewerHasReported}
              />
            ) : null}
          </div>
        </aside>
        {!isHostOfCompetition &&
        shouldShowRegisterBar({
          ctaState: competition.ctaState,
          isCancelled: competition.cancelledAt !== null,
          isSignedIn: Boolean(session?.user),
          isCandidate,
        }) ? (
          <RegisterStickyBar targetId="register-actions">
            <RegistrationButton
              ctaState={competition.ctaState}
              registrationPath={registrationPath}
              signInPath={signInPath}
              candidateRoleOfferPath={roleOfferPath}
              isCandidate={isCandidate}
              isSignedIn={Boolean(session?.user)}
              isCancelled={competition.cancelledAt !== null}
              isUnderReview={competition.underReview}
              calendarEvent={calendarEvent}
              language={language}
            />
          </RegisterStickyBar>
        ) : null}
      </div>

      <CompetitionRail heading={words.moreFrom(competition.organizer.name)} items={organizerRail} />
      <CompetitionRail heading={words.similarCompetitions} items={relatedRail} />
    </main>
  );
}
