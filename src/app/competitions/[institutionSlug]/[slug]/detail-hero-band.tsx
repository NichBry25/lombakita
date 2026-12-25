import type { ReactNode } from "react";
import { Icon } from "@/components/ui";
import { COMPETITION_UNDER_REVIEW_TITLE } from "@/lib/competitions/competition-freeze-copy";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { BackToListingLink } from "./back-to-listing-link";

function HeroPhasePill({
  phase,
  underReview,
  language,
}: {
  phase: CompetitionPhase;
  underReview: boolean;
  language: AppLanguage;
}) {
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
      {getCompetitionPhaseLabel(phase, language)}
    </span>
  );
}

/** The title band of a competition page: back arrow, phase, title, tags, organiser and poster. */
export function DetailHeroBand({
  topicForColour,
  phase,
  underReview,
  title,
  description,
  tags,
  organizerLogoUrl,
  organizerName,
  organizerMark,
  poster,
  language,
}: {
  topicForColour: string | undefined;
  phase: CompetitionPhase;
  underReview: boolean;
  title: string;
  description: ReactNode | null;
  tags: string[];
  organizerLogoUrl: string | null;
  organizerName: ReactNode;
  organizerMark: ReactNode | null;
  poster: ReactNode;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <section
      className="brand-band competition-detail-hero"
      data-topic={topicForColour ?? "other"}
      data-layout="poster"
    >
      <div className="content-shell detail-hero-grid">
        <div className="detail-hero-text">
          <BackToListingLink />
          <HeroPhasePill phase={phase} underReview={underReview} language={language} />
          <h1>{title}</h1>
          {description ? <p className="detail-hero-description">{description}</p> : null}

          <div className="cluster detail-hero-tags">
            {tags.map((tag) => (
              <span className="status-badge" key={tag}>
                {tag}
              </span>
            ))}
          </div>

          <div className="detail-organizer-line">
            {organizerLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={organizerLogoUrl} alt="" />
            ) : (
              <span className="detail-organizer-mark" aria-hidden="true">
                <Icon name="trophy" size="sm" />
              </span>
            )}
            <span>
              {words.organizedBy} {organizerName}
            </span>
            {organizerMark}
          </div>
        </div>
        {poster}
      </div>
    </section>
  );
}
