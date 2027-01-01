"use client";

import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Icon, LinkPendingSlot } from "@/components/ui";
import { LocalDate, WibDate } from "@/components/ui/local-date";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { addressInLanguage } from "@/lib/language/english-address";
import { COMPETITION_CARD_WORDS } from "@/lib/language/words/competition-card-words";
import {
  competitionCardFeeText,
  type CompetitionCardFeeFacts,
} from "@/components/competitions/competition-card-fee";
import {
  deriveCompetitionPhaseByCabang,
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseCardLabel,
  resolveResultAnnouncement,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import type { PublicCompetitionItem } from "@/server/competitions/competition-public-service";

// One competition in a grid. Presentational and dependency-free beyond routing, so the home
// featured row, the public listing, the institution page and the detail page's rails render the
// same card rather than each keeping their own copy of the markup. A client module because a logo
// that fails to load swaps itself for the trophy.
//
// Dates arrive as strings or Dates depending on whether the caller came through the JSON API or
// read the database directly.
export type CompetitionCardItem = {
  id: string;
  slug: string;
  title: string;
  primaryTopic: string | null;
  mode: string | null;
  location: string | null;
  registrationStartAt: string | Date | null;
  registrationEndAt: string | Date | null;
  eventStartAt: string | Date | null;
  eventEndAt: string | Date | null;
  resultAnnouncementAt: string | Date | null;
  cancelledAt: string | Date | null;
  hasPublishedResult: boolean;
  institutionSlug: string;
  // On a repost, the organiser line it names.
  institutionName: string;
  institutionLogoUrl: string | null;
  // False for a repost whose close names no clock time, absent on a hosted competition.
  registrationEndHasTime?: boolean | null;
  // Absent on an item that predates reposts, which is a hosted competition.
  channel?: string;
  categoryCount?: number;
  coverImageUrl?: string | null;
  // The fee facts of the listing read. A competition that holds cabang shows the facts of its
  // cabang, and a hosted competition that holds none shows feeAmount in feeCurrency.
  feeAmount: number | null;
  feeCurrency: string | null;
  repostLowestPriceToday: number | null;
  repostEveryCabangStatesPrice: boolean;
  repostStatedPricesAllEqual: boolean;
  // The prize rows and the dates of each cabang of a repost, absent on a hosted competition.
  prizeRows?: PublicCompetitionItem["prizeRows"];
  cabangDates?: PublicCompetitionItem["cabangDates"];
};

// The date worth showing next to the phase. Before the event that is the registration deadline;
// once the event is over it is the promised announcement date, which is the only date a waiting
// participant still cares about. Null when the phase has no date to offer.
function resolvePhaseDate(
  phase: CompetitionPhase,
  competition: CompetitionCardItem,
): string | Date | null {
  if (phase === "cancelled") return competition.cancelledAt;
  if (phase === "awaiting_results" || phase === "results_overdue") {
    return resolveResultAnnouncement(competition).at;
  }
  if (phase === "results_announced" || phase === "in_progress" || phase === "finished") return null;
  return competition.registrationEndAt;
}

// The badge is var(--touch-target), 2.75rem, which is 44 px at the default root size.
const COVER_BADGE_SIZE_PX = 44;

// The organizer is named in the text under the title, so the logo carries no alt text of its own.
// A signed address can expire while a cached page is still served, so a logo that fails to load
// gives way to the trophy rather than leaving the badge empty.
function CoverBadgeGlyph({ logoUrl }: { logoUrl: string | null }) {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  if (!logoUrl || failedLogoUrl === logoUrl) return <Icon name="trophy" size="lg" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={logoUrl}
      alt=""
      width={COVER_BADGE_SIZE_PX}
      height={COVER_BADGE_SIZE_PX}
      loading="lazy"
      decoding="async"
      className="competition-cover-logo"
      onError={() => setFailedLogoUrl(logoUrl)}
    />
  );
}

const isRepostChannel = (channel: string | undefined): boolean =>
  channel === "staff_repost" || channel === "manual_repost";

const feeFactsOf = (
  competition: CompetitionCardItem,
  categoryCount: number,
): CompetitionCardFeeFacts =>
  categoryCount >= 1
    ? {
        kind: "cabang",
        lowestPriceToday: competition.repostLowestPriceToday,
        everyCabangStatesPrice: competition.repostEveryCabangStatesPrice,
        statedPricesAllEqual: competition.repostStatedPricesAllEqual,
      }
    : {
        kind: "hosted",
        amount: competition.feeAmount,
        currency: competition.feeCurrency,
      };

// The first image of a repost, which fills the cover in place of the topic block. The title link
// names the card, so the poster's alt text carries the title too.
function CoverImage({
  coverImageUrl,
  title,
  onFailed,
}: {
  coverImageUrl: string;
  title: string;
  onFailed: () => void;
}) {
  const words = useWords(COMPETITION_CARD_WORDS);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={coverImageUrl}
      alt={words.posterName(title)}
      loading="lazy"
      decoding="async"
      className="competition-cover-image"
      onError={onFailed}
    />
  );
}

const CARD_PRIZE_LIMIT = 3;

function CardPrizes({ prizeRows }: { prizeRows: NonNullable<CompetitionCardItem["prizeRows"]> }) {
  const words = useWords(COMPETITION_CARD_WORDS);
  if (prizeRows.length === 0) return null;
  return (
    <ul className="competition-card-prizes" aria-label={words.prizes}>
      {prizeRows.slice(0, CARD_PRIZE_LIMIT).map((row, index) => (
        <li key={index} className="competition-prize">
          {row.description ? `${row.title}: ${row.description}` : row.title}
        </li>
      ))}
    </ul>
  );
}

export function CompetitionCard({ competition }: { competition: CompetitionCardItem }) {
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const language = useLanguage();
  const words = useWords(COMPETITION_CARD_WORDS);
  const detailPath = addressInLanguage(
    language,
    `/competitions/${competition.institutionSlug}/${competition.slug}`,
  );
  const phase = deriveCompetitionPhaseByCabang(competition);
  const phaseDate = resolvePhaseDate(phase, competition);
  // A close with no clock time is the same day for a reader in every zone.
  const isDayOnlyClose =
    phaseDate === competition.registrationEndAt && competition.registrationEndHasTime === false;
  const PhaseDateText = isDayOnlyClose ? WibDate : LocalDate;
  const locationLabel = getCompetitionLocationLabel(competition.location, language);
  const isRepost = isRepostChannel(competition.channel);
  const coverImageUrl =
    competition.coverImageUrl && failedCoverUrl !== competition.coverImageUrl
      ? competition.coverImageUrl
      : null;
  const categoryCount = competition.categoryCount ?? 0;
  const cabangLabel = categoryCount >= 2 ? words.cabangCount(categoryCount) : null;
  const cabangPill = cabangLabel ? (
    <span className="competition-cover-label">{cabangLabel}</span>
  ) : null;
  const coverLinkName = cabangLabel
    ? words.coverLinkNameWithCabang(competition.title, cabangLabel)
    : words.coverLinkName(competition.title);

  return (
    <article className="competition-card">
      <Link
        href={detailPath}
        className="competition-cover"
        data-topic={competition.primaryTopic ?? "other"}
        aria-label={coverLinkName}
      >
        {coverImageUrl ? (
          <>
            <CoverImage
              coverImageUrl={coverImageUrl}
              title={competition.title}
              onFailed={() => setFailedCoverUrl(coverImageUrl)}
            />
            {cabangPill ? <span className="competition-cover-foot">{cabangPill}</span> : null}
          </>
        ) : (
          <>
            {/* The competition detail route has no `loading.tsx` — it cannot have one without
                streaming its body out of the initial shell — so the pending signal for this
                navigation lives here, on the control that starts it. The badge's slot is a
                fixed-size centred grid cell, so the spinner replaces the logo or trophy with no
                layout shift. */}
            <span className="competition-cover-icon" aria-hidden="true">
              <LinkPendingSlot
                leadingIcon={<CoverBadgeGlyph logoUrl={competition.institutionLogoUrl} />}
              />
            </span>
            <span className="competition-cover-foot">
              <span className="competition-cover-label">
                {competition.primaryTopic
                  ? getCompetitionTopicLabel(competition.primaryTopic, language)
                  : words.topicFallback}
              </span>
              {cabangPill}
            </span>
          </>
        )}
      </Link>

      <div className="competition-card-body">
        <div className="competition-card-badges">
          {competition.mode ? (
            <span className="status-badge">
              {getCompetitionModeLabel(competition.mode, language)}
            </span>
          ) : null}
          {locationLabel ? <span className="status-badge">{locationLabel}</span> : null}
          {isRepost ? <span className="status-badge">{words.repostBadge}</span> : null}
        </div>

        <div className="stack-xs">
          {/* Its own signal rather than relying on the cover's: `useLinkStatus` reports only the
              navigation its enclosing Link started, so a click on the title would otherwise
              acknowledge nothing. */}
          <Link href={detailPath} className="competition-title-link">
            <span className="competition-title-text">{competition.title}</span>
            <LinkPendingSlot />
          </Link>
          <p className="competition-organizer">{competition.institutionName}</p>
          <p className="competition-fee">
            {competitionCardFeeText(feeFactsOf(competition, categoryCount), language)}
          </p>
        </div>

        <CardPrizes prizeRows={competition.prizeRows ?? []} />

        <div className="competition-card-footer">
          <span className="status-badge" data-status={getCompetitionPhaseBadgeStatus(phase)}>
            {getCompetitionPhaseCardLabel(phase, language)}
            {phaseDate ? (
              <>
                {" "}
                · <PhaseDateText value={phaseDate} format="shortDate" />
              </>
            ) : (
              ""
            )}
          </span>
        </div>
      </div>
    </article>
  );
}
