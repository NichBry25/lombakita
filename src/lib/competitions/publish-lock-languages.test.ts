// @vitest-environment node

import { describe, expect, it } from "vitest";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { assertCompetitionTimelineChronological } from "@/server/competitions/competition-core";
import { buildRepostPatch } from "@/server/reposts/repost-fields";
import { validateCompetitionTimeline } from "./competition-timeline";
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
} from "./publish-locks";

describe("the reason beside each locked field", () => {
  const ENGLISH: Record<PublishLockedField, string> = {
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
  };

  it.each(Object.keys(PUBLISH_LOCK_REASONS) as PublishLockedField[])(
    "reads in both languages: %s",
    (field) => {
      expect(PUBLISH_LOCK_WORDS.id.lockedField[field]).toBe(PUBLISH_LOCK_REASONS[field]);
      expect(PUBLISH_LOCK_WORDS.en.lockedField[field]).toBe(ENGLISH[field]);
    },
  );
});

type Beside = Exclude<keyof (typeof PUBLISH_LOCK_WORDS)["id"], "lockedField" | "timeline">;

describe("the reasons beside the locked fields", () => {
  const REASONS: [Beside, string, string][] = [
    ["cabangList", CABANG_LIST_LOCK_REASON, "The branch list is locked after publishing"],
    [
      "cancellationSection",
      CANCELLATION_SECTION_LOCK_REASON,
      "After publishing, the permission to cancel cannot be taken away and its deadline can only be moved closer to the event.",
    ],
    [
      "bothModeMinimumTeamSize",
      BOTH_MODE_MIN_TEAM_SIZE_REASON,
      "The minimum number of team members stays at 1 because this competition also accepts individual registrations.",
    ],
    [
      "closeWaitsForTransferReview",
      CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
      "Registration cannot be extended yet, because a proof of transfer is still waiting for verification. First verify or reject that proof of transfer, then save again.",
    ],
    [
      "draftPriceHeldByRegistrations",
      DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
      "The registration fee cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    ],
    [
      "draftPrizesHeldByRegistrations",
      DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
      "Prizes cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
    ],
    [
      "prizeCorrectionsOnly",
      PRIZE_CORRECTIONS_ONLY_REASON,
      "After the competition is published, you can only add prizes, raise their amounts or correct their titles.",
    ],
    [
      "minimumLowerBeforeClose",
      MINIMUM_LOWER_BEFORE_CLOSE_REASON,
      "The minimum number of participants can only be lowered, and only before registration for the branch closes.",
    ],
    [
      "minimumOnlyLowered",
      MINIMUM_ONLY_LOWERED_MESSAGE,
      "The minimum number of participants can only be lowered.",
    ],
    [
      "minimumClosed",
      MINIMUM_CLOSED_MESSAGE,
      "The minimum number of participants cannot be changed after registration for the branch closes.",
    ],
    [
      "changedDuringEdit",
      COMPETITION_CHANGED_DURING_EDIT_REASON,
      "This competition was just changed or published. Reload the page, then try again.",
    ],
    [
      "audienceCannotBeEmptied",
      COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON,
      "“For” cannot be emptied after the competition is published. Keep at least one option.",
    ],
    [
      "publicEditHeldAfterTrustRemoval",
      PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
  ];

  it.each(REASONS)("reads in both languages: %s", (key, indonesian, english) => {
    expect(PUBLISH_LOCK_WORDS.id[key]).toBe(indonesian);
    expect(PUBLISH_LOCK_WORDS.en[key]).toBe(english);
  });
});

const TIMELINE = {
  registrationStartAt: null,
  registrationEndAt: null,
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
};
const EARLY = "2027-01-01T09:00";
const LATE = "2027-02-01T09:00";

describe("the sentences of the timeline check", () => {
  it.each([
    [
      { registrationStartAt: LATE, registrationEndAt: EARLY },
      "Harus setelah pendaftaran mulai.",
      "Must be after registration starts.",
    ],
    [
      { registrationEndAt: LATE, eventStartAt: EARLY },
      "Acara harus dimulai setelah pendaftaran berakhir.",
      "The event must start after registration ends.",
    ],
    [
      { eventStartAt: LATE, eventEndAt: EARLY },
      "Acara berakhir harus setelah acara mulai.",
      "The event must end after it starts.",
    ],
    [
      { eventEndAt: LATE, resultAnnouncementAt: EARLY },
      "Pengumuman hasil harus pada atau setelah acara berakhir.",
      "The results announcement must be on or after the end of the event.",
    ],
  ])("reads in both languages: %o", (dates, indonesian, english) => {
    const timeline = { ...TIMELINE, ...dates };

    expect(validateCompetitionTimeline(timeline, "id").map(({ message }) => message)).toEqual([
      indonesian,
    ]);
    expect(validateCompetitionTimeline(timeline, "en").map(({ message }) => message)).toEqual([
      english,
    ]);
  });
});

describe("the server's use of the timeline check", () => {
  const dates = { ...TIMELINE, eventStartAt: new Date(LATE), eventEndAt: new Date(EARLY) };

  it("refuses a competition with the Indonesian sentence", () => {
    expect(() => assertCompetitionTimelineChronological(dates)).toThrow(
      "Acara berakhir harus setelah acara mulai.",
    );
  });

  it("refuses a repost with the Indonesian sentence", () => {
    const row = {
      ...dates,
      registrationStartAt: null,
      cabangFieldsMovedAt: null,
    } as unknown as Parameters<typeof buildRepostPatch>[0];

    expect(() => buildRepostPatch(row, {} as Parameters<typeof buildRepostPatch>[1])).toThrow(
      "Acara berakhir harus setelah acara mulai.",
    );
  });
});
