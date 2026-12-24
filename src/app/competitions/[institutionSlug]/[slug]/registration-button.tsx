import { Button, ButtonLink, Icon } from "@/components/ui";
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
}) {
  if (isCancelled) {
    return (
      <Button disabled size="lg" fullWidth>
        Lomba dibatalkan
      </Button>
    );
  }
  if (ctaState === "open" && !isSignedIn) {
    return (
      <ButtonLink href={signInPath} variant="primary" size="lg" fullWidth>
        Daftar
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }
  if (ctaState === "open" && isCandidate) {
    return (
      <ButtonLink href={registrationPath} variant="primary" size="lg" fullWidth>
        Daftar
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }

  if (ctaState === "open" && !isCandidate && candidateRoleOfferPath) {
    return (
      <ButtonLink href={candidateRoleOfferPath} variant="primary" size="lg" fullWidth>
        Daftar
        <Icon name="arrow-right" size="sm" />
      </ButtonLink>
    );
  }

  if (ctaState === "open" && !isCandidate) {
    return (
      <Button disabled size="lg" fullWidth>
        Daftar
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
      <Button disabled size="lg" fullWidth aria-label="Pendaftaran belum dibuka">
        Belum dibuka
      </Button>
    );
  }

  return (
    <Button
      disabled
      size="lg"
      fullWidth
      aria-label={isUnderReview ? "Pendaftaran ditutup sementara" : "Pendaftaran ditutup"}
    >
      {isUnderReview ? "Ditutup sementara" : "Ditutup"}
    </Button>
  );
}
