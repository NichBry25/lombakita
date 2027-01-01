import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/my-competition-answer");

import {
  CONTACT_SECTION_ID,
  getCompetitionPageHref,
  getCompetitionStepHref,
  type CompetitionStep,
} from "@/components/institution/competition-steps";
import { absoluteSiteUrl } from "@/config/site-url";
import type { CabangDashboardCard } from "@/server/competitions/cabang-dashboard-service";
import type { CompetitionRow } from "@/server/competitions/competition-access";
import type { CompetitionPublishReadinessWithFailures } from "@/server/competitions/competition-publish-readiness";
import type { StoredHostedCategory } from "@/server/competitions/hosted-cabang-store";
import type { ManagedCompetitionRow } from "@/server/competitions/managed-competition-list";
import type { CompetitionTopic } from "@/server/db/schema";
import type { HostCheckStateName } from "@/server/host-trust/host-check-service";
import { toListingText } from "@/server/mcp/competition-answers";
import type { DateAndTime } from "@/server/reposts/repost-body-readers";
import { closeInstantOf } from "@/server/reposts/repost-category-fields";

// What the tools say to the people who run a competition. Each answer is built field by field, so a
// contact person, a phone number of a field, a group link, a guidebook address, a note of the staff
// and a user id never leave.

export const LIST_NOTE = "Reposts are not in this list.";

export const PUBLISH_NOTES = {
  pending: "Lombakita staff are checking this competition.",
  blocked: "Publishing is refused until blockers is empty.",
  not_needed: "Pressing publish makes the competition public at once.",
  needed:
    "Pressing publish sends the competition to Lombakita staff. It goes public after they " +
    "approve it.",
  pending_other_draft:
    "Lombakita staff are checking another draft of the person. This one can be sent after their " +
    "answer.",
  turned_down:
    "Lombakita staff turned this draft down. The person corrects it and sends it again on the page.",
} as const;

const teamUrlOf = (institutionSlug: string): string =>
  absoluteSiteUrl(`/institution/${encodeURIComponent(institutionSlug)}/team`);

export const toManagedListItem = (competition: ManagedCompetitionRow) => {
  const { institutionSlug, slug } = competition;
  const managePath = getCompetitionPageHref(institutionSlug, slug, "manage");
  return {
    competitionId: competition.id,
    title: toListingText(competition.title),
    institutionName: toListingText(competition.institutionName),
    status: competition.status,
    isCancelled: competition.cancelledAt !== null,
    isSuspended: competition.institutionSuspendedAt !== null,
    registrationEndAt: competition.registrationEndAt,
    eventStartAt: competition.eventStartAt,
    eventEndAt: competition.eventEndAt,
    manageUrl: absoluteSiteUrl(managePath),
    teamUrl: teamUrlOf(institutionSlug),
  };
};

// The first line that fits: a check under way says more than a blocker, and a blocker more than what
// a press would do.
const publishNoteOf = (state: HostCheckStateName, blockerCount: number): string => {
  if (state === "pending") return PUBLISH_NOTES.pending;
  if (blockerCount > 0) return PUBLISH_NOTES.blocked;
  return PUBLISH_NOTES[state];
};

/** The publishing answer of a draft. Of the staff check only the state is taken. */
export const toPublishingAnswer = ({
  readiness,
  checklistFailures,
}: CompetitionPublishReadinessWithFailures) => {
  const staffCheckState = readiness.hostCheck!.state;
  return {
    canPublish: readiness.canPublish,
    blockers: readiness.blockers,
    missing: checklistFailures,
    staffCheckState,
    publishNote: publishNoteOf(staffCheckState, readiness.blockers.length),
  };
};

export const toLinks = (
  institutionSlug: string,
  competition: Pick<CompetitionRow, "slug" | "status">,
  cabangIds: readonly string[],
) => {
  const { slug, status } = competition;
  const stepUrl = (step: CompetitionStep): string =>
    absoluteSiteUrl(getCompetitionStepHref(institutionSlug, slug, step));
  const cabangPagesOf = (page: "participants" | "payments") =>
    cabangIds.map((cabangId) => {
      const namedCabangId = cabangIds.length > 1 ? cabangId : undefined;
      const path = getCompetitionPageHref(institutionSlug, slug, page, namedCabangId);
      return { cabangId, url: absoluteSiteUrl(path) };
    });

  return {
    manage: absoluteSiteUrl(getCompetitionPageHref(institutionSlug, slug, "manage")),
    edit: stepUrl(1),
    cabang: stepUrl(2),
    dates: stepUrl(3),
    price: stepUrl(4),
    contactPersons: `${stepUrl(1)}#${CONTACT_SECTION_ID}`,
    participants: cabangPagesOf("participants"),
    payments: cabangPagesOf("payments"),
    team: teamUrlOf(institutionSlug),
    publish: status === "draft" ? stepUrl(5) : null,
  };
};

const instantOf = (value: DateAndTime | null): Date | null =>
  value === null ? null : closeInstantOf(value);

const hasTimeOf = (value: DateAndTime | null): boolean | null =>
  value === null ? null : value.time !== null;

const toCabangAnswer = (cabang: StoredHostedCategory, card: CabangDashboardCard) => ({
  cabangId: cabang.id,
  title: toListingText(cabang.title),
  description: toListingText(cabang.description),
  audience: cabang.audience,
  mode: cabang.mode,
  minTeamSize: cabang.minTeamSize,
  maxTeamSize: cabang.maxTeamSize,
  registrationEndAt: instantOf(cabang.registrationEnd),
  registrationEndHasTime: hasTimeOf(cabang.registrationEnd),
  submissionDeadlineAt: instantOf(cabang.submissionDeadline),
  submissionDeadlineHasTime: hasTimeOf(cabang.submissionDeadline),
  feeState: cabang.feeState,
  feeWaves: cabang.feeWaves.map((wave) => ({ amount: wave.amount, endsOn: wave.endsOn })),
  topics: cabang.topics,
  minimumParticipantEntries: cabang.minimumParticipantEntries,
  resultAnnouncementAt: instantOf(cabang.resultAnnouncement),
  hasGroupLink: cabang.groupLinks.length > 0,
  participationState: card.participationState,
  entryCount: card.entrantCount,
  entriesWithMissingDocumentCount: card.missingDocumentCount,
});

export type ManagedCompetitionReading = {
  competition: CompetitionRow;
  institutionSlug: string;
  isSuspended: boolean;
  topics: CompetitionTopic[];
  categories: StoredHostedCategory[];
  cards: CabangDashboardCard[];
  // Null for a competition that is not a draft.
  publishRead: CompetitionPublishReadinessWithFailures | null;
  editedAt: { mainFields: string | null; cabang: string | null };
};

export const toManagedCompetitionAnswer = (reading: ManagedCompetitionReading) => {
  const { competition, categories, cards, publishRead } = reading;
  const cardById = new Map(cards.map((card) => [card.id, card]));
  // The cards are read after the cabang, so a cabang removed between the two reads has none.
  const cabangWithCards = categories.flatMap((cabang) => {
    const card = cardById.get(cabang.id);
    return card ? [{ cabang, card }] : [];
  });
  const cabangIds = cabangWithCards.map(({ cabang }) => cabang.id);

  return {
    title: toListingText(competition.title),
    status: competition.status,
    isCancelled: competition.cancelledAt !== null,
    isFrozen: competition.frozenAt !== null,
    isSuspended: reading.isSuspended,
    description: toListingText(competition.description),
    topics: reading.topics,
    location: competition.location,
    city: toListingText(competition.locationCity),
    registrationStartAt: competition.registrationStartAt,
    registrationEndAt: competition.registrationEndAt,
    eventStartAt: competition.eventStartAt,
    eventEndAt: competition.eventEndAt,
    resultAnnouncementAt: competition.resultAnnouncementAt,
    cabang: cabangWithCards.map(({ cabang, card }) => toCabangAnswer(cabang, card)),
    // Readiness has no staff check when the competition stopped being a draft before it was read.
    publishing: publishRead?.readiness.hostCheck ? toPublishingAnswer(publishRead) : null,
    links: toLinks(reading.institutionSlug, competition, cabangIds),
    editedAt: reading.editedAt,
  };
};
