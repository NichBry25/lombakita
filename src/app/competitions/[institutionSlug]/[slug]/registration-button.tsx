import { Button, ButtonLink, Icon } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { AddToCalendarButton, type CalendarEventProps } from "./detail-actions";

/** True when the full-width "Tambahkan ke kalender" stands in for the registration button. */
export const isCalendarTheMainAction = ({
  ctaState,
  isCancelled,
  calendarEvent,
}: {
  ctaState: PublicCompetitionDetail["ctaState"];
  isCancelled: boolean;
  calendarEvent?: CalendarEventProps;
}): boolean => !isCancelled && ctaState === "not_yet_open" && Boolean(calendarEvent?.eventStartAt);

export function RegistrationButton({
  ctaState,
  registrationPath,
  signInPath,
  candidateRoleOfferPath,
  isCandidate,
  isSignedIn,
  isCancelled,
  isUnderReview = false,
  calendarEvent,
  language,
}: {
  ctaState: PublicCompetitionDetail["ctaState"];
  registrationPath: string;
  signInPath: string;
  candidateRoleOfferPath: string | null;
  isCandidate: boolean;
  isSignedIn: boolean;
  isCancelled: boolean;
  // Staff froze the competition: registration is closed only for the review.
  isUnderReview?: boolean;
  calendarEvent?: CalendarEventProps;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_ACTION_WORDS, language).register;

  if (isCancelled) {
    return (
      <Button disabled size="lg" fullWidth>
        {words.competitionCanceled}
      </Button>
    );
  }
  if (ctaState === "open" && !isSignedIn) {
    return (
      <ButtonLink href={signInPath} variant="primary" size="lg" fullWidth>
        {words.action}
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }
  if (ctaState === "open" && isCandidate) {
    return (
      <ButtonLink href={registrationPath} variant="primary" size="lg" fullWidth>
        {words.action}
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }

  if (ctaState === "open" && !isCandidate && candidateRoleOfferPath) {
    return (
      <ButtonLink href={candidateRoleOfferPath} variant="primary" size="lg" fullWidth>
        {words.action}
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }

  if (ctaState === "open" && !isCandidate) {
    return (
      <Button disabled size="lg" fullWidth>
        {words.action}
      </Button>
    );
  }

  // "Pendaftaran belum dibuka" sits exactly on the 24-character button label cap. The visible label
  // shortens to "Belum dibuka" so it reads as a status rather than a sentence; the accessible name
  // keeps the full phrase, because someone reaching this control by screen reader has no visual
  // heading above it to supply the missing subject.
  if (calendarEvent && isCalendarTheMainAction({ ctaState, isCancelled, calendarEvent })) {
    return <AddToCalendarButton {...calendarEvent} />;
  }

  if (ctaState === "not_yet_open") {
    return (
      <Button disabled size="lg" fullWidth aria-label={words.notOpenYetName}>
        {words.notOpenYet}
      </Button>
    );
  }

  return (
    <Button
      disabled
      size="lg"
      fullWidth
      aria-label={isUnderReview ? words.closedForReviewName : words.closedName}
    >
      {isUnderReview ? words.closedForReview : words.closed}
    </Button>
  );
}
