import Link from "next/link";
import { Button, ButtonLink, Icon, LinkPendingSlot } from "@/components/ui";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";

type RepostOrganizer = Pick<PublicCompetitionDetail["organizer"], "slug" | "isHouseWorkspace">;

type CabangClose = Pick<RepostCategoryView, "registrationEndAt" | "registrationEndHasTime">;

export function OrganizerValue({
  organizerLine,
  organizer,
  language = DEFAULT_APP_LANGUAGE,
}: {
  organizerLine: string;
  organizer: RepostOrganizer;
  language?: AppLanguage;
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
 * ditutup" once the close has passed, else a line that the organiser gave no register link.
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
