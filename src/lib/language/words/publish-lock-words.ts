import { EARLIEST_PLAUSIBLE_YEAR, LATEST_PLAUSIBLE_YEAR } from "@/lib/competitions/plausible-year";
import {
  BOTH_MODE_MIN_TEAM_SIZE_REASON,
  CABANG_LIST_LOCK_REASON,
  CANCELLATION_SECTION_LOCK_REASON,
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
  MINIMUM_CLOSED_MESSAGE,
  MINIMUM_LOWER_BEFORE_CLOSE_REASON,
  MINIMUM_ONLY_LOWERED_MESSAGE,
  PRIZE_CORRECTIONS_ONLY_REASON,
  PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
  PUBLISH_LOCK_REASONS,
  type PublishLockedField,
} from "@/lib/competitions/publish-locks";
import type { WordsByLanguage } from "../words";

type PublishLockWords = {
  lockedField: Record<PublishLockedField, string>;
  cabangList: string;
  cancellationSection: string;
  bothModeMinimumTeamSize: string;
  closeWaitsForTransferReview: string;
  draftPriceHeldByRegistrations: string;
  draftPrizesHeldByRegistrations: string;
  prizeCorrectionsOnly: string;
  minimumLowerBeforeClose: string;
  minimumOnlyLowered: string;
  minimumClosed: string;
  changedDuringEdit: string;
  audienceCannotBeEmptied: string;
  publicEditHeldAfterTrustRemoval: string;
  timeline: {
    registrationEndNotAfterStart: string;
    eventStartNotAfterRegistrationEnd: string;
    eventEndNotAfterStart: string;
    resultBeforeEventEnd: string;
    implausibleYear: string;
    implausibleYearOf: (names: string) => string;
  };
};

const YEAR_RANGE_ID = `Isi tahun antara ${EARLIEST_PLAUSIBLE_YEAR} dan ${LATEST_PLAUSIBLE_YEAR}.`;
const YEAR_RANGE_EN = `Enter a year between ${EARLIEST_PLAUSIBLE_YEAR} and ${LATEST_PLAUSIBLE_YEAR}.`;

export const PUBLISH_LOCK_WORDS: WordsByLanguage<PublishLockWords> = {
  id: {
    lockedField: PUBLISH_LOCK_REASONS,
    cabangList: CABANG_LIST_LOCK_REASON,
    cancellationSection: CANCELLATION_SECTION_LOCK_REASON,
    bothModeMinimumTeamSize: BOTH_MODE_MIN_TEAM_SIZE_REASON,
    closeWaitsForTransferReview: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
    draftPriceHeldByRegistrations: DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
    draftPrizesHeldByRegistrations: DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
    prizeCorrectionsOnly: PRIZE_CORRECTIONS_ONLY_REASON,
    minimumLowerBeforeClose: MINIMUM_LOWER_BEFORE_CLOSE_REASON,
    minimumOnlyLowered: MINIMUM_ONLY_LOWERED_MESSAGE,
    minimumClosed: MINIMUM_CLOSED_MESSAGE,
    changedDuringEdit: COMPETITION_CHANGED_DURING_EDIT_REASON,
    audienceCannotBeEmptied: COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON,
    publicEditHeldAfterTrustRemoval: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
    timeline: {
      registrationEndNotAfterStart: "Harus setelah pendaftaran mulai.",
      eventStartNotAfterRegistrationEnd: "Acara harus dimulai setelah pendaftaran berakhir.",
      eventEndNotAfterStart: "Acara berakhir harus setelah acara mulai.",
      resultBeforeEventEnd: "Pengumuman hasil harus pada atau setelah acara berakhir.",
      implausibleYear: `Periksa tahunnya. ${YEAR_RANGE_ID}`,
      implausibleYearOf: (names) => `Periksa tahun pada ${names}. ${YEAR_RANGE_ID}`,
    },
  },
  en: {
    lockedField: {
      slug: "The slug cannot be changed after the competition is published, so that links already shared keep working.",
      mode: "The mode cannot be changed after the competition is published.",
      location:
        "After the competition is published, the location cannot be emptied or narrowed. Choosing Hybrid is always allowed.",
      minTeamSize:
        "After the competition is published, the minimum number of team members can only be lowered.",
      maxTeamSize:
        "After the competition is published, the maximum number of team members can only be raised.",
      registrationEndAt:
        "After the competition is published, the registration closing date cannot be changed, except after a staff check is finished.",
      eventStartAt:
        "After the competition is published, the event start date can only be moved later, as long as the event has not started.",
      eventEndAt: "After the event starts, the event end date can only be moved later.",
      allowCancellation:
        "After the competition is published, the permission to cancel cannot be taken away.",
      cancellationCutoffDays:
        "After the competition is published, the cancellation deadline can only be moved closer to the event.",
      feeAmount: "The registration fee cannot be changed after the competition is published.",
      prizes: "Prizes cannot be changed after the competition is published.",
    },
    cabangList: "The branch list is locked after publishing",
    cancellationSection:
      "After publishing, the permission to cancel cannot be taken away and its deadline can only be moved closer to the event.",
    bothModeMinimumTeamSize:
      "The minimum number of team members stays at 1 because this competition also accepts individual registrations.",
    closeWaitsForTransferReview:
      "Registration cannot be extended yet, because a proof of transfer is still waiting for verification. First verify or reject that proof of transfer, then save again.",
    draftPriceHeldByRegistrations:
      "The registration fee cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    draftPrizesHeldByRegistrations:
      "Prizes cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    prizeCorrectionsOnly:
      "After the competition is published, you can only add prizes, raise their amounts or correct their titles.",
    minimumLowerBeforeClose:
      "The minimum number of participants can only be lowered, and only before registration for the branch closes.",
    minimumOnlyLowered: "The minimum number of participants can only be lowered.",
    minimumClosed:
      "The minimum number of participants cannot be changed after registration for the branch closes.",
    changedDuringEdit:
      "This competition was just changed or published. Reload the page, then try again.",
    audienceCannotBeEmptied:
      "“For” cannot be emptied after the competition is published. Keep at least one option.",
    publicEditHeldAfterTrustRemoval:
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    timeline: {
      registrationEndNotAfterStart: "Must be after registration starts.",
      eventStartNotAfterRegistrationEnd: "The event must start after registration ends.",
      eventEndNotAfterStart: "The event must end after it starts.",
      resultBeforeEventEnd: "The results announcement must be on or after the end of the event.",
      implausibleYear: `Check the year. ${YEAR_RANGE_EN}`,
      implausibleYearOf: (names) => `Check the year of ${names}. ${YEAR_RANGE_EN}`,
    },
  },
};
