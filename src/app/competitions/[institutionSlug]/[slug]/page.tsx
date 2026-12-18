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
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
  resolveResultAnnouncement,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import { getCurrentSession } from "@/server/auth/session";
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
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { FeeValue, NOT_STATED_TEXT, WinnerList } from "./repost-category-section";
import { DetailHeroPoster, type HeroPoster } from "./detail-hero-poster";
import { DetailLinimasa } from "./detail-linimasa";
import { DetailPrizeCards } from "./detail-prize-cards";
import { DetailReviews, reviewsPagePathOf } from "./detail-reviews";
import {
  CabangLombaTabs,
  DetailFacts,
  earliestCloseAhead,
  holdsCabangWithDifferentCloses,
  KetentuanSection,
  linimasaNodesOf,
  SideCardDate,
  sideDateOf,
  singleCabangKetentuanRows,
  type FactCell,
} from "./detail-hosted-parts";
import { ExternalLink, RepostDetail } from "./repost-detail";
import { RepostTeaser, type RepostTeaserCompetition } from "./repost-teaser";
import { RepostRemoved } from "./repost-removed";
import { RegisterStickyBar } from "./register-sticky-bar";
import { shouldShowRegisterBar } from "./register-bar-rule";
import { isCalendarTheMainAction, RegistrationButton } from "./registration-button";
import { candidateRoleOfferPath } from "./candidate-role-offer-path";
import { SaveButton } from "./save-button";
import { BackToListingLink } from "./back-to-listing-link";
import { DetailActions } from "./detail-actions";
import { CompetitionReviewForm } from "./competition-review-form";
import { formatTeamSizeText } from "./team-size-utils";
import { isPaidCompetition } from "@/lib/competitions/paid-competition";
import { COMPETITION_HOST_CANNOT_JOIN_MESSAGE } from "@/lib/errors/error-copy";

// Shown for a location or an audience the host has not filled in.
const NOT_FILLED_IN_TEXT = "Belum diisi";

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
}: {
  feeAmount: number | null;
  feeCurrency: string | null;
}) {
  if (!isPaidCompetition(feeAmount)) {
    return <p className="detail-fee-free">Gratis</p>;
  }

  // Non-null once isPaidCompetition passes; the CHECK constraint requires a currency on any
  // priced competition, so the fallback is unreachable rather than a guess at what was meant.
  const currency = feeCurrency ?? "IDR";

  return (
    <div className="stack-xs">
      <p className="detail-fee-amount">
        {new Intl.NumberFormat("id-ID", {
          style: "currency",
          currency,
          maximumFractionDigits: 0,
        }).format(feeAmount as number)}
      </p>
      <p className="detail-rail-note">Pembayaran online segera hadir.</p>
    </div>
  );
}

function CabangFeeDisplay({
  facts,
}: {
  facts: NonNullable<PublicCompetitionDetail["cabangFeeFacts"]>;
}) {
  const feeText = competitionCardFeeText({ kind: "cabang", ...facts });
  if (feeText === "Gratis") return <p className="detail-fee-free">{feeText}</p>;
  return (
    <div className="stack-xs">
      <p className="detail-fee-amount">{feeText}</p>
      <p className="detail-rail-note">Pembayaran online segera hadir.</p>
    </div>
  );
}

const isRegistrationOpenPhase = (phase: CompetitionPhase): boolean =>
  phase === "registration_open" || phase === "registration_closing";

function getCompetitionPhaseDate(
  phase: CompetitionPhase,
  competition: Pick<
    PublicCompetitionDetail,
    | "registrationStartAt"
    | "registrationEndAt"
    | "eventStartAt"
    | "eventEndAt"
    | "resultAnnouncementAt"
    | "cancelledAt"
    | "cabang"
  >,
  now: Date,
) {
  if (phase === "cancelled") return competition.cancelledAt;
  if (phase === "upcoming") return competition.registrationStartAt;
  if (isRegistrationOpenPhase(phase)) {
    return earliestCloseAhead(competition.cabang, now) ?? competition.registrationEndAt;
  }
  if (phase === "registration_closed") return competition.registrationEndAt;
  if (phase === "in_progress") return competition.eventStartAt;
  if (phase === "awaiting_results" || phase === "results_overdue") {
    return resolveResultAnnouncement(competition).at;
  }
  return competition.resultAnnouncementAt ?? competition.eventEndAt;
}

function HeroPhasePill({ phase, underReview }: { phase: CompetitionPhase; underReview: boolean }) {
  if (underReview) {
    return (
      <span className="status-badge detail-hero-phase" data-status="overdue">
        {COMPETITION_UNDER_REVIEW_TITLE}
      </span>
    );
  }
  return (
    <span
      className="status-badge detail-hero-phase"
      data-status={getCompetitionPhaseBadgeStatus(phase)}
    >
      {getCompetitionPhaseLabel(phase)}
    </span>
  );
}

function OrganizerVerificationMark({ isVerified }: { isVerified: boolean }) {
  if (!isVerified) {
    return <span className="detail-organizer-unverified">· Belum terverifikasi</span>;
  }
  return (
    <span className="detail-organizer-verified">
      <Icon name="check" size="sm" aria-hidden="true" />
      Terverifikasi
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
}: {
  eligibility: ReviewEligibility;
  canReview: boolean;
  isCandidate: boolean;
  isHost: boolean;
  isSignedIn: boolean;
  signInPath: string;
}) {
  if (canReview) return null;
  if (eligibility === "not_open_yet") {
    return <p className="record-meta">Ulasan dibuka setelah hasil diumumkan.</p>;
  }
  if (eligibility === "competition_cancelled") {
    return <p className="record-meta">Lomba ini dibatalkan, jadi tidak menerima ulasan.</p>;
  }
  if (isCandidate && !isHost) {
    return <p className="record-meta">Daftar dan ikuti lomba ini untuk memberi ulasan.</p>;
  }
  if (!isSignedIn) {
    return (
      <p className="record-meta">
        <Link href={signInPath}>Masuk</Link> sebagai kandidat untuk memberi ulasan.
      </p>
    );
  }
  return null;
}

// The posters that can be shown, the first on the hero card. One whose address could not be
// signed is left out.
const heroPostersOf = (competition: PublicCompetitionDetail): HeroPoster[] =>
  competition.images.flatMap((image) =>
    image.previewUrl ? [{ id: image.id, url: image.previewUrl, number: image.position + 1 }] : [],
  );

type CabangView = PublicCompetitionDetail["cabang"][number];

// A cabang with several price waves, or a price per person or per team, lists its waves under the
// price so none of them is lost.
const showsFeeWaves = (cabang: CabangView): boolean =>
  cabang.feeState === "stated" && (cabang.feeWaves.length > 1 || Boolean(cabang.feeBasis));

function FeeFact({
  competition,
  onlyCabang,
}: {
  competition: PublicCompetitionDetail;
  onlyCabang: CabangView | null;
}) {
  return (
    <div className="stack-xs">
      {competition.cabangFeeFacts !== null ? (
        <CabangFeeDisplay facts={competition.cabangFeeFacts} />
      ) : (
        <FeeDisplay feeAmount={competition.feeAmount} feeCurrency={competition.feeCurrency} />
      )}
      {onlyCabang && showsFeeWaves(onlyCabang) ? (
        <FeeValue category={onlyCabang} kind="hosted" />
      ) : null}
    </div>
  );
}

const moneyText = (amount: number | null): string =>
  amount === null ? NOT_STATED_TEXT : `Rp ${amount.toLocaleString("id-ID")}`;

const teamSizeCellOf = (
  competition: PublicCompetitionDetail,
  onlyCabang: CabangView | null,
  showTeamSize: boolean,
): FactCell | null => {
  if (onlyCabang) {
    const isTeam = onlyCabang.mode === "team" || onlyCabang.mode === "both";
    if (!isTeam) return null;
    const text = formatTeamSizeText(onlyCabang.minTeamSize, onlyCabang.maxTeamSize);
    return { label: "Ukuran tim", value: text || NOT_STATED_TEXT };
  }
  if (!showTeamSize) return null;
  return {
    label: "Ukuran tim",
    value: formatTeamSizeText(competition.minTeamSize, competition.maxTeamSize),
  };
};

/** The facts card: fee, prize total and registrants large, the smaller facts below them. */
const factCellsOf = (
  competition: PublicCompetitionDetail,
  onlyCabang: CabangView | null,
  options: { showsRegistrantCount: boolean; showTeamSize: boolean; locationText: string },
): { main: FactCell[]; more: FactCell[] } => {
  const location: FactCell = { label: "Lokasi", value: options.locationText };
  const prizeTotal = competition.prizePoolTotal ?? onlyCabang?.prizeTotalAmount ?? null;
  const main: FactCell[] = [
    {
      label: "Biaya pendaftaran",
      value: <FeeFact competition={competition} onlyCabang={onlyCabang} />,
    },
    { label: "Total hadiah", value: moneyText(prizeTotal) },
    options.showsRegistrantCount
      ? {
          label: "Terdaftar",
          value: `${competition.registrantCount.toLocaleString("id-ID")} peserta`,
        }
      : location,
  ];
  const minimumEntries = onlyCabang?.minimumParticipantEntries ?? 0;
  const more = [
    teamSizeCellOf(competition, onlyCabang, options.showTeamSize),
    minimumEntries >= 1
      ? { label: "Minimum peserta", value: `${minimumEntries} pendaftaran` }
      : null,
    options.showsRegistrantCount ? location : null,
    isPhysicalLocation(competition.location)
      ? { label: "Kota", value: competition.locationCity || NOT_STATED_TEXT }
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
): { label: string; value: ReactNode }[] => {
  const rows: { label: string; value: ReactNode }[] = [];
  if (onlyCabang) rows.push(...singleCabangKetentuanRows(onlyCabang));
  if (!holdsHostedCabang) rows.push({ label: "Peserta", value: audienceText });
  if (competition.eligibilityNote) {
    rows.push({ label: "Kelayakan", value: competition.eligibilityNote });
  }
  if (onlyCabang?.description) {
    rows.push({ label: "Deskripsi cabang", value: onlyCabang.description });
  }
  if (competition.guidebookUrl) {
    rows.push({
      label: "Buku panduan",
      value: <ExternalLink href={competition.guidebookUrl}>Buka buku panduan</ExternalLink>,
    });
  }
  if (competition.contacts.length > 0) {
    rows.push({ label: "Kontak", value: <ContactPersons contacts={competition.contacts} /> });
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

const toShareDescription = (competition: PublicCompetitionDetail): string => {
  const summary = summarizeDescription(competition.description);

  return summary.length > 0
    ? summary
    : `${competition.title}, diselenggarakan ${competition.organizer.name} di Lombakita.`;
};

const REMOVED_REPOST_TITLE = "Info lomba sudah diturunkan · Lombakita";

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
): Promise<Metadata> {
  const teaser = await getPublicRepostTeaser(competition.id);
  const organizerLine = teaser?.organizerLine ?? competition.organizer.name;
  const title = `${competition.title} · ${organizerLine} · Lombakita`;
  // A link preview is read without a session, so it says what the signed-out page says and leaves
  // the description out.
  const description = `Info lomba dari ${organizerLine}.`;
  const path = `/competitions/${institutionSlug}/${slug}`;
  const withheldFromIndex = competition.underReview || competition.registrationPaused;
  const firstPosterId = teaser?.firstPosterId ?? null;
  const hasPoster = firstPosterId !== null;

  return {
    title,
    description,
    robots: withheldFromIndex ? NON_INDEXABLE_ROBOTS : INDEXABLE_ROBOTS,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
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

  if (!competition) {
    if (await isTakenDownRepostAt(institutionSlug, slug)) {
      return { title: REMOVED_REPOST_TITLE, robots: NON_INDEXABLE_ROBOTS };
    }
    return { title: "Halaman tidak ditemukan · Lombakita" };
  }

  if (isRepostChannel(competition.channel)) {
    return buildRepostMetadata(competition, institutionSlug, slug);
  }

  const title = `${competition.title} · ${competition.organizer.name} · Lombakita`;
  const description = toShareDescription(competition);
  const path = `/competitions/${institutionSlug}/${slug}`;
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
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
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
async function answerForMissingCompetition(institutionSlug: string, slug: string) {
  if (await isTakenDownRepostAt(institutionSlug, slug)) return <RepostRemoved />;

  const target = await findRedirectTarget(institutionSlug, slug);
  if (target) {
    permanentRedirect(`/competitions/${target.institutionSlug}/${target.competitionSlug}`);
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
}: {
  rails: RepostRails;
  organizerLine: string;
}) {
  return (
    <>
      {rails.organizerRail ? (
        <CompetitionRail heading={`Lainnya dari ${organizerLine}`} items={rails.organizerRail} />
      ) : null}
      <CompetitionRail heading="Lomba serupa" items={rails.relatedRail} />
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
  organizer: {
    slug: competition.organizer.slug,
    isHouseWorkspace: competition.organizer.isHouseWorkspace,
  },
});

// The page of a repost for a visitor who is not signed in. It is given the teaser and the few
// competition values the short page shows, so no link that leaves for the organiser, no contact
// number and no description is in its reach.
async function renderRepostTeaserPage(
  competition: RepostTeaserCompetition,
  institutionSlug: string,
  slug: string,
) {
  const teaser = await getPublicRepostTeaser(competition.id);
  if (!teaser) notFound();

  const competitionPath = `/competitions/${institutionSlug}/${slug}`;
  const signInPath = `/auth/login?callbackUrl=${encodeURIComponent(competitionPath)}`;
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
      />
      <RepostRailSections rails={rails} organizerLine={teaser.organizerLine} />
    </main>
  );
}

// The viewer who gets the full repost: one with a session whose account is not suspended. The
// session carries the suspension as the database holds it at this request.
const fullRepostViewerOf = (session: CurrentSession) => {
  const user = session?.user;
  return user && !user.suspendedAt ? user : null;
};

// The page of a repost. It reads and renders none of what only a hosted competition has: reviews,
// the review form, the organizer verification, the register bar or a registration button. Everyone
// but a signed-in viewer gets the short page.
async function renderRepostPage(
  competition: PublicCompetitionDetail,
  session: CurrentSession,
  institutionSlug: string,
  slug: string,
) {
  const user = fullRepostViewerOf(session);
  if (!user) {
    return renderRepostTeaserPage(teaserCompetitionOf(competition), institutionSlug, slug);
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
      <RepostDetail competition={competition} repost={repost} viewer={viewer} now={new Date()} />
      <RepostRailSections rails={rails} organizerLine={repost.organizerLine} />
    </main>
  );
}

export default async function CompetitionDetailPage({
  params,
}: {
  params: Promise<{ institutionSlug: string; slug: string }>;
}) {
  const { institutionSlug, slug } = await params;
  const [competition, session] = await Promise.all([
    getPublicCompetitionDetail(institutionSlug, slug),
    getCurrentSession(),
  ]);

  if (!competition) return answerForMissingCompetition(institutionSlug, slug);

  if (isRepostChannel(competition.channel)) {
    return renderRepostPage(competition, session, institutionSlug, slug);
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
  const competitionPath = `/competitions/${institutionSlug}/${slug}`;
  const signInPath = `/auth/login?callbackUrl=${encodeURIComponent(competitionPath)}`;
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
  const locationText = getCompetitionLocationLabel(competition.location) || NOT_FILLED_IN_TEXT;
  const audienceText = formatAudienceLabels(competition.audience) || NOT_FILLED_IN_TEXT;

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
  const linimasaNodes = linimasaNodesOf(competition, nearestClose, now);
  const prizes = onlyCabang ? onlyCabang.prizes : holdsHostedCabang ? [] : competition.prizes;
  const sideDate = sideDateOf(
    competition,
    competition.phase,
    competitionPhaseDate,
    hasSeveralCloses,
  );
  const heroPosters = heroPostersOf(competition);
  const firstImage = competition.images[0];
  const tintSourcePath =
    heroPosters.length > 0 && firstImage ? shareImagePathOf(competition.id, firstImage.id) : null;
  const factCells = factCellsOf(competition, onlyCabang, {
    showsRegistrantCount,
    showTeamSize: showTeamSize && !holdsHostedCabang,
    locationText,
  });
  const ketentuanRows = ketentuanRowsOf(competition, onlyCabang, holdsHostedCabang, audienceText);

  return (
    <main>
      {competition.underReview ? (
        <div className="detail-alert-strip">
          <div className="content-shell">
            <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
              <p>{COMPETITION_UNDER_REVIEW_BODY}</p>
              <p>
                <ButtonLink href="/panduan#pemeriksaan" variant="link" size="sm">
                  Apa yang terjadi selama pemeriksaan
                </ButtonLink>
              </p>
            </Feedback>
          </div>
        </div>
      ) : null}

      <section
        className="brand-band competition-detail-hero"
        data-topic={firstTopic ?? "other"}
        data-layout="poster"
      >
        <div className="content-shell detail-hero-grid">
          <div className="detail-hero-text">
            <BackToListingLink />
            <HeroPhasePill phase={competition.phase} underReview={competition.underReview} />
            <h1>{competition.title}</h1>
            {competition.description ? (
              <p className="detail-hero-description">{competition.description}</p>
            ) : null}

            <div className="cluster detail-hero-tags">
              {competition.topics.map((topic) => (
                <span className="status-badge" key={topic}>
                  {getCompetitionTopicLabel(topic)}
                </span>
              ))}
              {competition.mode ? (
                <span className="status-badge">{getCompetitionModeLabel(competition.mode)}</span>
              ) : null}
            </div>

            <div className="detail-organizer-line">
              {competition.organizer.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={competition.organizer.logoUrl} alt="" />
              ) : (
                <span className="detail-organizer-mark" aria-hidden="true">
                  <Icon name="trophy" size="sm" />
                </span>
              )}
              <span>
                Diselenggarakan oleh{" "}
                <Link
                  href={`/institution/${competition.organizer.slug}`}
                  className="detail-organizer-link"
                >
                  {competition.organizer.name}
                </Link>
              </span>
              <OrganizerVerificationMark isVerified={organizerIsVerified} />
            </div>
          </div>
          <DetailHeroPoster
            title={competition.title}
            posters={heroPosters}
            tintSourcePath={tintSourcePath}
          />
        </div>
      </section>

      <div className="page-shell detail-layout detail-layout-hosted">
        <article className="detail-main detail-main-hosted">
          {competition.cancelledAt ? (
            <section
              className="feedback stack-xs"
              data-tone="error"
              aria-labelledby="cancelled-title"
            >
              <h2 id="cancelled-title">Lomba dibatalkan</h2>
              <p>
                {getCompetitionCancellationReasonLabel(
                  competition.cancellationReason,
                  competition.cabang.length,
                ) ?? "Lomba ini tidak akan dilaksanakan."}
              </p>
              <p className="data-text">
                Dibatalkan pada{" "}
                {competition.cancelledAt ? (
                  <LocalDate value={competition.cancelledAt} format="longDateTime" />
                ) : (
                  "—"
                )}
              </p>
            </section>
          ) : null}

          <DetailFacts main={factCells.main} more={factCells.more} />

          {linimasaNodes.length > 0 ? (
            <DetailLinimasa nodes={linimasaNodes} nowIso={now.toISOString()} />
          ) : null}

          {prizes.length > 0 ? (
            <section className="stack-md" aria-labelledby="prizes-heading">
              <h2 id="prizes-heading" className="section-title">
                Hadiah
              </h2>
              <DetailPrizeCards prizes={prizes} />
            </section>
          ) : null}

          {onlyCabangWinners.length > 0 ? (
            <section className="stack-md" aria-labelledby="winners-heading">
              <h2 id="winners-heading" className="section-title">
                Pemenang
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
            />
          ) : null}

          <KetentuanSection rows={ketentuanRows} />

          <DetailReviews
            summary={reviewSummary}
            reviews={reviews}
            competitionId={competition.id}
            expectedUserId={session?.user?.id ?? null}
            allReviewsHref={reviewsPagePathOf(institutionSlug, slug)}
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
              />
            }
          />
        </article>

        <aside className="detail-side" aria-label="Ringkasan pendaftaran">
          <div className="detail-side-body">
            <SideCardDate
              date={sideDate}
              now={now}
              isLate={competition.phase === "results_overdue"}
            />
            <div className="detail-primary-actions" id="register-actions">
              {isHostOfCompetition ? (
                <p className="detail-rail-note">{COMPETITION_HOST_CANNOT_JOIN_MESSAGE}</p>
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
              <p className="detail-rail-note">{REGISTRATION_PAUSED_NOTE}</p>
            ) : null}
            {competition.phase === "results_overdue" ? (
              <p className="detail-rail-note" data-tone="danger">
                Kunjungi profil penyelenggara bila Anda membutuhkan kepastian.
              </p>
            ) : null}
            {!session?.user ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>Masuk</Link> sebagai kandidat untuk mendaftar dan menyimpan
                lomba ini.
              </p>
            ) : null}
            {session?.user && !isHostOfCompetition && !isCandidate && roleOfferPath === null ? (
              <p className="detail-rail-note">Hanya akun kandidat yang dapat mendaftar.</p>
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
                Laporkan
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
            />
          </RegisterStickyBar>
        ) : null}
      </div>

      <CompetitionRail
        heading={`Lainnya dari ${competition.organizer.name}`}
        items={organizerRail}
      />
      <CompetitionRail heading="Lomba serupa" items={relatedRail} />
    </main>
  );
}
