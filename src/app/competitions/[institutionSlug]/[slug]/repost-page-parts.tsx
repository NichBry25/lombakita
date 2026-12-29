import type { ReactNode } from "react";
import Link from "next/link";
import { Button, ButtonLink, DetailList, Icon, LinkPendingSlot } from "@/components/ui";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicGuidebookView,
  PublicPrizeView,
  RepostCategoryView,
} from "@/server/reposts/repost-public-read";
import { DetailPrizeCards } from "./detail-prize-cards";
import { formatCalendarDate } from "./repost-category-section";

type RepostOrganizer = Pick<PublicCompetitionDetail["organizer"], "slug" | "isHouseWorkspace">;

type CabangClose = Pick<RepostCategoryView, "registrationEndAt" | "registrationEndHasTime">;

export function OrganizerValue({
  organizerLine,
  organizer,
  language,
}: {
  organizerLine: string;
  organizer: RepostOrganizer;
  language: AppLanguage;
}) {
  if (organizer.isHouseWorkspace) return <>{organizerLine}</>;
  return (
    <Link
      href={addressInLanguage(language, `/institution/${organizer.slug}`)}
      className="detail-organizer-link"
    >
      {organizerLine}
      <LinkPendingSlot />
    </Link>
  );
}

export function ExternalLink({
  href,
  language,
  children,
}: {
  href: string | null;
  language: AppLanguage;
  children: string;
}) {
  if (!href) return <>{wordsIn(COMPETITION_PAGE_WORDS, language).notStated}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

// The file anchor is a plain one, never a Next link: the address answers with a signed download,
// which a prefetch would ask for before anyone clicks.
function GuidebookLine({
  competitionId,
  guidebook,
  language,
}: {
  competitionId: string;
  guidebook: PublicGuidebookView;
  language: AppLanguage;
}) {
  const { name, url, file } = guidebook;
  if (file === null) {
    return (
      <ExternalLink href={url} language={language}>
        {name}
      </ExternalLink>
    );
  }
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const uploadDay = formatWibDateStamp(file.uploadedAt);
  const uploadDayText = formatCalendarDate(uploadDay, language);
  return (
    <>
      <a
        href={`/api/v1/competitions/${competitionId}/guidebook/${file.id}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {name}
      </a>
      {` · ${words.uploadedOn(uploadDayText)}`}
    </>
  );
}

/** The guidebooks of a repost, one line each in the order of the list. */
export function GuidebookValue({
  competitionId,
  guidebooks,
  language,
}: {
  competitionId: string;
  guidebooks: PublicGuidebookView[];
  language: AppLanguage;
}) {
  const [first] = guidebooks;
  if (!first) return <>{wordsIn(COMPETITION_PAGE_WORDS, language).notStated}</>;
  if (guidebooks.length === 1) {
    return <GuidebookLine competitionId={competitionId} guidebook={first} language={language} />;
  }
  return (
    <ul className="stack-xs">
      {guidebooks.map((guidebook, index) => (
        <li key={index}>
          <GuidebookLine competitionId={competitionId} guidebook={guidebook} language={language} />
        </li>
      ))}
    </ul>
  );
}

/** One cabang tab of a repost: its rows, its Hadiah, then what the reader can do in it. */
export function RepostCabangPanel({
  rows,
  prizes,
  action,
  language,
}: {
  rows: { label: string; value: ReactNode }[];
  prizes: PublicPrizeView[];
  action: ReactNode;
  language: AppLanguage;
}) {
  return (
    <div className="stack-md">
      <DetailList rows={rows} />
      {prizes.length > 0 ? (
        <div className="stack-sm">
          <h3 className="detail-subheading">{wordsIn(COMPETITION_PAGE_WORDS, language).prizes}</h3>
          <DetailPrizeCards prizes={prizes} language={language} />
        </div>
      ) : null}
      {action}
    </div>
  );
}

// The Lomba close equals the latest cabang close, so the cabang that holds it says whether the
// close carries a clock time.
export const lombaCloseHasTime = (closeAt: Date, categories: readonly CabangClose[]): boolean => {
  const holder = categories.find(
    (category) => category.registrationEndAt?.getTime() === closeAt.getTime(),
  );
  return holder?.registrationEndHasTime === true;
};

/**
 * What stands where a repost's register button would be when there is no button: "Pendaftaran
 * ditutup" once the close has passed, else a line that no register link is available.
 */
export function RegistrationUnavailable({
  isLombaClosed,
  language,
}: {
  isLombaClosed: boolean;
  language: AppLanguage;
}) {
  if (isLombaClosed) {
    return (
      <Button disabled size="lg" fullWidth>
        {wordsIn(COMPETITION_PAGE_WORDS, language).registrationClosed}
      </Button>
    );
  }
  return (
    <p className="detail-rail-note">
      {wordsIn(COMPETITION_REPOST_WORDS, language).noRegistrationLink}
    </p>
  );
}

// A repost a trusted workspace posted under its own name is already run by its organiser, so it has
// no claim to make. A claimed one stays claimable, because a second claim is stored as disputed.
export function ClaimLink({
  competitionId,
  organizer,
  claimedAt,
  language,
}: {
  competitionId: string;
  organizer: RepostOrganizer;
  claimedAt: Date | null;
  language: AppLanguage;
}) {
  const isClaimable = organizer.isHouseWorkspace || claimedAt !== null;
  if (!isClaimable) return null;
  return (
    <ButtonLink
      href={`/klaim/${competitionId}`}
      variant="link"
      size="sm"
      leadingIcon={<Icon name="check-circle" size="sm" />}
    >
      {wordsIn(COMPETITION_REPOST_WORDS, language).claim}
    </ButtonLink>
  );
}
