import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { CompetitionCard } from "@/components/competitions/competition-card";
import { ReportCompetitionButton } from "@/components/competitions/report-competition-dialog";
import {
  ButtonLink,
  DetailList,
  Fact,
  Feedback,
  Icon,
  IconButtonLink,
  LinkPendingSlot,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { INDEXABLE_ROBOTS, NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { sessionHasRole } from "@/lib/access/roles";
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
  REGISTRATION_CLOSED_FOR_REVIEW_NOTE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
  isAwaitingResultsPhase,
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
  isTakenDownRepostAt,
} from "@/server/reposts/repost-public-read";
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { PrizeList } from "./prize-list";
import { CategoriesPart, NOT_STATED_TEXT } from "./repost-category-section";
import { ImagesSection } from "./competition-images-section";
import { ExternalLink, RepostDetail } from "./repost-detail";
import { RepostRemoved } from "./repost-removed";
import { RegisterStickyBar } from "./register-sticky-bar";
import { shouldShowRegisterBar } from "./register-bar-rule";
import { RegistrationButton } from "./registration-button";
import { candidateRoleOfferPath } from "./candidate-role-offer-path";
import { SaveButton } from "./save-button";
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

type CabangCloses = Pick<PublicCompetitionDetail, "cabang">["cabang"];

const isRegistrationOpenPhase = (phase: CompetitionPhase): boolean =>
  phase === "registration_open" || phase === "registration_closing";

// The closes of the cabang that still take registrations, which are the ones not cancelled.
const closesOfOpenCabang = (cabang: CabangCloses): Date[] =>
  cabang.flatMap((entry) =>
    entry.cancelledAt === null && entry.registrationEndAt !== null ? [entry.registrationEndAt] : [],
  );

// The earliest close of a cabang that has not cancelled and has not passed, which is the one a
// candidate still has to act on.
const earliestCloseAhead = (cabang: CabangCloses, now: Date): Date | null => {
  const closesAhead = closesOfOpenCabang(cabang).filter((close) => close.getTime() > now.getTime());
  if (closesAhead.length === 0) return null;
  return new Date(Math.min(...closesAhead.map((close) => close.getTime())));
};

const holdsCabangWithDifferentCloses = (cabang: CabangCloses): boolean =>
  new Set(closesOfOpenCabang(cabang).map((close) => close.getTime())).size >= 2;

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

function PhaseDateLead({
  phase,
  hasSeveralCloses,
}: {
  phase: CompetitionPhase;
  hasSeveralCloses: boolean;
}) {
  if (!isRegistrationOpenPhase(phase)) return <>: </>;
  if (hasSeveralCloses) return <>, cabang terdekat ditutup </>;
  return <> sampai </>;
}

function CompetitionPhaseSummary({
  phase,
  phaseDate,
  hasSeveralCloses,
}: {
  phase: CompetitionPhase;
  phaseDate: Date | string | null;
  hasSeveralCloses: boolean;
}) {
  return (
    <div className="detail-phase-summary" data-status={getCompetitionPhaseBadgeStatus(phase)}>
      <p className="detail-phase-title">
        {getCompetitionPhaseLabel(phase)}
        {phaseDate ? (
          <>
            <PhaseDateLead phase={phase} hasSeveralCloses={hasSeveralCloses} />
            <LocalDate value={phaseDate} format="longDate" />
          </>
        ) : (
          ""
        )}
      </p>
    </div>
  );
}

// The results block on the CTA rail. It exists so a participant whose competition has finished can
// see whether an outcome is still owed and when it was promised, rather than being left with a
// page that simply stops. Deliberately neutral: it reports that results have not been announced,
// never how late they are.
function ResultAnnouncementSummary({
  phase,
  resultAnnouncementAt,
  eventEndAt,
}: {
  phase: CompetitionPhase;
  resultAnnouncementAt: Date | string | null;
  eventEndAt: Date | string | null;
}) {
  if (phase === "results_announced") {
    return (
      <div className="stack-xs">
        <p>Hasil</p>
        <p className="detail-deadline data-text">Sudah diumumkan</p>
      </div>
    );
  }

  if (!isAwaitingResultsPhase(phase)) return null;

  const announcement = resolveResultAnnouncement({ resultAnnouncementAt, eventEndAt });

  // A date the organizer typed is a commitment; one inferred from the event end is only an
  // estimate, and must not be presented as something they promised.
  const heading = announcement.source === "declared" ? "Pengumuman hasil" : "Perkiraan hasil";

  return (
    <div className="stack-xs">
      <p>{heading}</p>
      <p className="detail-deadline data-text">
        {announcement.at ? (
          <LocalDate value={announcement.at} format="longDateTime" />
        ) : (
          "Belum dijadwalkan"
        )}
      </p>
      {phase === "results_overdue" ? (
        <p className="form-help">
          Hasil belum diumumkan. Kunjungi profil penyelenggara bila Anda membutuhkan kepastian.
        </p>
      ) : null}
    </div>
  );
}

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
  const repost = await getPublicRepostDetail(competition.id);
  const organizerLine = repost?.organizerLine ?? competition.organizer.name;
  const title = `${competition.title} · ${organizerLine} · Lombakita`;
  const description =
    summarizeDescription(competition.description) || `Info lomba dari ${organizerLine}.`;
  const path = `/competitions/${institutionSlug}/${slug}`;
  const withheldFromIndex = competition.underReview || competition.registrationPaused;
  const firstImage = repost?.images[0];
  const hasPoster = firstImage !== undefined;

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
      images: hasPoster ? [{ url: shareImagePathOf(competition.id, firstImage.id) }] : undefined,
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
    return { title: "Kompetisi tidak ditemukan · Lombakita" };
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

// The page of a repost. It reads and renders none of what only a hosted competition has: reviews,
// the review form, the organizer verification, the register bar or a registration button.
async function renderRepostPage(
  competition: PublicCompetitionDetail,
  session: CurrentSession,
  institutionSlug: string,
  slug: string,
) {
  const repost = await getPublicRepostDetail(competition.id);
  if (!repost) notFound();

  const competitionPath = `/competitions/${institutionSlug}/${slug}`;
  const signInPath = `/auth/login?callbackUrl=${encodeURIComponent(competitionPath)}`;
  const isCandidate = sessionHasRole(
    session?.user?.role,
    session?.user?.verifiedRoles,
    "candidate",
  );
  const isHost = session?.user ? await isCompetitionHost(session.user.id, competition.id) : false;
  const viewerHasReported =
    session?.user && !isHost
      ? await hasViewerReportedCompetition(session.user.id, competition.id)
      : false;
  const initialSaved = isCandidate
    ? await isSavedCompetition(session!.user.id, competition.id)
    : false;
  const viewer = session?.user
    ? { userId: session.user.id, isCandidate, initialSaved, viewerHasReported, isHost }
    : null;

  const firstTopic = repost.categories[0]?.topics[0];
  const showsOrganizerRail = !competition.organizer.isHouseWorkspace;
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

  return (
    <main>
      <RepostDetail
        competition={competition}
        repost={repost}
        viewer={viewer}
        signInPath={signInPath}
        now={new Date()}
      />
      {showsOrganizerRail ? (
        <CompetitionRail heading={`Lainnya dari ${repost.organizerLine}`} items={organizerRail} />
      ) : null}
      <CompetitionRail heading="Kompetisi serupa" items={relatedRail} />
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
  const initialSaved = isCandidate
    ? await isSavedCompetition(session!.user.id, competition.id)
    : false;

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

  return (
    <main>
      <section className="brand-band competition-detail-hero" data-topic={firstTopic ?? "other"}>
        <div className="content-shell competition-detail-hero-inner">
          <IconButtonLink
            href="/competitions"
            icon="arrow-left"
            variant="plain"
            size="back"
            label="Kembali ke Kompetisi"
          />

          <div className="detail-hero-content stack-md">
            <h1>{competition.title}</h1>

            <div className="cluster">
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
                {/* The organizer page is indexable, so it cannot carry a `loading.tsx` — the
                    Suspense boundary one creates would strand its content outside the initial
                    shell. Its navigation is acknowledged at the link instead (§14). */}
                <Link
                  href={`/institution/${competition.organizer.slug}`}
                  className="detail-organizer-link"
                >
                  {competition.organizer.name}
                  <LinkPendingSlot />
                </Link>
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="page-shell detail-layout">
        <article className="detail-main stack-lg">
          {competition.cancelledAt ? (
            <section
              className="feedback stack-xs"
              data-tone="error"
              aria-labelledby="cancelled-title"
            >
              <h2 id="cancelled-title">Kompetisi dibatalkan</h2>
              <p>
                {getCompetitionCancellationReasonLabel(
                  competition.cancellationReason,
                  competition.cabang.length,
                ) ?? "Kompetisi ini tidak akan dilaksanakan."}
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

          {competition.underReview ? (
            <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
              <p>{COMPETITION_UNDER_REVIEW_BODY}</p>
              <p>
                <Link href="/panduan#pemeriksaan">Apa yang terjadi selama pemeriksaan</Link>
              </p>
            </Feedback>
          ) : null}

          {competition.images.length > 0 ? (
            <ImagesSection images={competition.images} title={competition.title} />
          ) : null}

          {competition.description ? (
            <section className="stack-md">
              <div className="stack-xs">
                <h2 className="section-title">Gambaran umum</h2>
              </div>
              <p className="detail-description">{competition.description}</p>
            </section>
          ) : null}

          {competition.rounds.length > 0 ? (
            <section className="stack-md">
              <div className="stack-xs">
                <h2 className="section-title">Tahapan &amp; linimasa</h2>
              </div>
              <div className="detail-timeline">
                {competition.rounds.map((round, index) => (
                  <div className="detail-timeline-item" key={`${round.title}-${index}`}>
                    <span className="detail-timeline-node" aria-hidden="true" />
                    <div className="stack-xs">
                      <div className="cluster">
                        <strong>{round.title}</strong>
                        {round.platformLabel ? (
                          <span className="status-badge">{round.platformLabel}</span>
                        ) : null}
                      </div>
                      {round.startsAt || round.endsAt ? (
                        <span className="data-text">
                          {round.startsAt ? (
                            <LocalDate value={round.startsAt} format="longDateTime" />
                          ) : (
                            "—"
                          )}
                          {round.endsAt ? (
                            <>
                              {" "}
                              – <LocalDate value={round.endsAt} format="longDateTime" />
                            </>
                          ) : (
                            ""
                          )}
                        </span>
                      ) : null}
                      {round.description ? <p className="muted-copy">{round.description}</p> : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {competition.rounds.length === 0 ? (
            <section className="stack-md">
              <div className="stack-xs">
                <h2 className="section-title">Tanggal penting</h2>
              </div>
              <div className="detail-timeline">
                <div className="detail-timeline-item">
                  <span className="detail-timeline-node" aria-hidden="true" />
                  <div>
                    <span>Pendaftaran dibuka</span>
                    <strong>
                      {competition.registrationStartAt ? (
                        <LocalDate value={competition.registrationStartAt} format="longDateTime" />
                      ) : (
                        "—"
                      )}
                    </strong>
                  </div>
                </div>
                <div className="detail-timeline-item" data-key-date="true">
                  <span className="detail-timeline-node" aria-hidden="true" />
                  <div>
                    <span>Batas pendaftaran</span>
                    <strong>
                      {competition.registrationEndAt ? (
                        <LocalDate value={competition.registrationEndAt} format="longDateTime" />
                      ) : (
                        "—"
                      )}
                    </strong>
                  </div>
                </div>
                <div className="detail-timeline-item">
                  <span className="detail-timeline-node" aria-hidden="true" />
                  <div>
                    <span>Mulai kompetisi</span>
                    <strong>
                      {competition.eventStartAt ? (
                        <LocalDate value={competition.eventStartAt} format="longDate" />
                      ) : (
                        "—"
                      )}
                    </strong>
                  </div>
                </div>
                <div className="detail-timeline-item">
                  <span className="detail-timeline-node" aria-hidden="true" />
                  <div>
                    <span>Akhir kompetisi</span>
                    <strong>
                      {competition.eventEndAt ? (
                        <LocalDate value={competition.eventEndAt} format="longDate" />
                      ) : (
                        "—"
                      )}
                    </strong>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {holdsHostedCabang ? (
            <CategoriesPart
              categories={competition.cabang}
              kind="hosted"
              isLombaClosed={competition.ctaState === "closed"}
              now={new Date()}
              winnerLinesByCategoryId={winnerLinesByCategoryId}
            />
          ) : null}

          {competition.prizes.length > 0 && !holdsHostedCabang ? (
            <section className="stack-md">
              <div className="stack-xs">
                <h2 className="section-title">Hadiah</h2>
                {competition.prizePoolTotal ? (
                  <p className="detail-prize-total data-text">
                    Total hadiah senilai Rp {competition.prizePoolTotal.toLocaleString("id-ID")}
                  </p>
                ) : null}
              </div>
              <PrizeList prizes={competition.prizes} />
            </section>
          ) : null}

          <Fact icon="pin" label="Lokasi" value={locationText} />
          {isPhysicalLocation(competition.location) ? (
            <Fact icon="pin" label="Kota" value={competition.locationCity || NOT_STATED_TEXT} />
          ) : null}
          {competition.guidebookUrl ? (
            <Fact
              icon="link"
              label="Buku panduan"
              value={<ExternalLink href={competition.guidebookUrl}>Buka buku panduan</ExternalLink>}
            />
          ) : null}
          {holdsHostedCabang ? null : <Fact icon="users" label="Untuk" value={audienceText} />}

          {showTeamSize && !holdsHostedCabang ? (
            <Fact
              icon="users"
              label="Ukuran tim"
              value={formatTeamSizeText(competition.minTeamSize, competition.maxTeamSize)}
            />
          ) : null}

          {competition.contacts.length > 0 ? (
            <DetailList
              rows={[
                { label: "Kontak", value: <ContactPersons contacts={competition.contacts} /> },
              ]}
            />
          ) : null}

          {competition.eligibilityNote ? (
            <section className="stack-md">
              <div className="stack-xs">
                <h2 className="section-title">Kelayakan</h2>
              </div>
              <p className="detail-description">{competition.eligibilityNote}</p>
            </section>
          ) : null}

          <section className="stack-md">
            <div className="stack-xs">
              <h2 className="section-title">Ulasan</h2>
              {reviewSummary.count > 0 ? (
                <p className="data-text">
                  ★ {reviewSummary.averageStars?.toFixed(1)} · {reviewSummary.count} ulasan
                </p>
              ) : (
                <p className="muted-copy">Belum ada ulasan.</p>
              )}
            </div>

            {canReview ? (
              <CompetitionReviewForm
                competitionId={competition.id}
                expectedUserId={session!.user.id}
                initialReview={myReview ? { stars: myReview.stars, body: myReview.body } : null}
              />
            ) : reviewEligibility === "not_open_yet" ? (
              <p className="muted-copy">Ulasan dibuka setelah hasil diumumkan.</p>
            ) : reviewEligibility === "competition_cancelled" ? (
              <p className="muted-copy">Kompetisi ini dibatalkan, jadi tidak menerima ulasan.</p>
            ) : isCandidate && !isHostOfCompetition ? (
              <p className="muted-copy">Daftar dan ikuti kompetisi ini untuk memberi ulasan.</p>
            ) : !session?.user ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>Masuk</Link> sebagai kandidat untuk memberi ulasan.
              </p>
            ) : null}

            {reviews.length > 0 ? (
              <ul className="detail-review-list stack-sm">
                {reviews.map((review, index) => (
                  <li key={`${review.authorName}-${index}`} className="detail-review-item stack-xs">
                    <div className="cluster">
                      <strong aria-label={`${review.stars} dari 5 bintang`}>
                        {"★".repeat(review.stars)}
                        {"☆".repeat(5 - review.stars)}
                      </strong>
                      <span className="muted-copy">{review.authorName}</span>
                    </div>
                    {review.body ? <p>{review.body}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section
            className="detail-verification-panel"
            data-verified={organizerIsVerified ? "true" : "false"}
            aria-labelledby="organizer-verification-title"
          >
            <span className="detail-verification-icon" aria-hidden="true">
              <Icon name={organizerIsVerified ? "check" : "info"} size="md" />
            </span>
            <div className="stack-xs">
              <h2 id="organizer-verification-title">
                {organizerIsVerified ? "Institusi terverifikasi" : "Belum terverifikasi"}
              </h2>
              <p>
                {organizerIsVerified
                  ? "Identitas institusi ini telah ditinjau oleh tim Lombakita."
                  : "Institusi ini belum memperoleh verifikasi dari tim Lombakita."}
              </p>
            </div>
          </section>
        </article>

        <aside className="glass-focus detail-cta-rail" aria-label="Ringkasan pendaftaran">
          <div className="detail-rail-summary">
            <CompetitionPhaseSummary
              phase={competition.phase}
              phaseDate={competitionPhaseDate}
              hasSeveralCloses={hasSeveralCloses}
            />
            <div className="stack-xs">
              <p>Batas pendaftaran</p>
              <p className="detail-deadline data-text">
                {competition.registrationEndAt ? (
                  <LocalDate value={competition.registrationEndAt} format="longDateTime" />
                ) : (
                  "—"
                )}
              </p>
            </div>
            <ResultAnnouncementSummary
              phase={competition.phase}
              resultAnnouncementAt={competition.resultAnnouncementAt}
              eventEndAt={competition.eventEndAt}
            />
            {showsRegistrantCount ? (
              <div className="stack-xs">
                <p>Terdaftar</p>
                <p className="detail-deadline data-text">
                  {competition.registrantCount.toLocaleString("id-ID")} peserta
                </p>
              </div>
            ) : null}
            {competition.prizePoolTotal ? (
              <div className="stack-xs">
                <p>Total hadiah</p>
                <p className="detail-deadline data-text">
                  Rp {competition.prizePoolTotal.toLocaleString("id-ID")}
                </p>
              </div>
            ) : null}
          </div>

          <div className="detail-rail-divider" />

          <div className="stack-xs">
            <p>Biaya pendaftaran</p>
            {competition.cabangFeeFacts !== null ? (
              <CabangFeeDisplay facts={competition.cabangFeeFacts} />
            ) : (
              <FeeDisplay feeAmount={competition.feeAmount} feeCurrency={competition.feeCurrency} />
            )}
          </div>
          <div className="detail-rail-actions">
            <div className="detail-primary-actions" id="register-actions">
              {isHostOfCompetition ? (
                <p className="detail-rail-note">{COMPETITION_HOST_CANNOT_JOIN_MESSAGE}</p>
              ) : (
                <RegistrationButton
                  ctaState={competition.ctaState}
                  registrationPath={registrationPath}
                  signInPath={signInPath}
                  candidateRoleOfferPath={roleOfferPath}
                  isCandidate={isCandidate}
                  isSignedIn={Boolean(session?.user)}
                  isCancelled={competition.cancelledAt !== null}
                  calendarEvent={calendarEvent}
                />
              )}
              {isCandidate ? (
                <SaveButton
                  competitionId={competition.id}
                  initialSaved={initialSaved}
                  expectedUserId={session!.user.id}
                />
              ) : null}
            </div>
            {competition.underReview ? (
              <p className="detail-rail-note">{REGISTRATION_CLOSED_FOR_REVIEW_NOTE}</p>
            ) : competition.registrationPaused ? (
              <p className="detail-rail-note">{REGISTRATION_PAUSED_NOTE}</p>
            ) : null}
            {organizerIsVerified ? (
              <div className="pf-badges">
                <span className="status-badge" data-status="verified">
                  <Icon name="check" size="sm" aria-hidden="true" />
                  Institusi Terverifikasi
                </span>
              </div>
            ) : null}
            {!session?.user ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>Masuk</Link> sebagai kandidat untuk mendaftar.
              </p>
            ) : null}
            {session?.user && !isHostOfCompetition && !isCandidate && roleOfferPath === null ? (
              <p className="detail-rail-note">Hanya akun kandidat yang dapat mendaftar.</p>
            ) : null}

            {!session?.user ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>Masuk</Link> untuk menyimpan kompetisi ini.
              </p>
            ) : null}

            <DetailActions {...calendarEvent} />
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
              calendarEvent={calendarEvent}
            />
          </RegisterStickyBar>
        ) : null}
      </div>

      <CompetitionRail
        heading={`Lainnya dari ${competition.organizer.name}`}
        items={organizerRail}
      />
      <CompetitionRail heading="Kompetisi serupa" items={relatedRail} />
    </main>
  );
}
