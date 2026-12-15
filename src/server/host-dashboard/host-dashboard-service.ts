import { and, count, desc, eq, inArray, isNotNull, isNull, max, ne, or } from "drizzle-orm";
import { competitionHasPublishedResultSql } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionDocumentRequests,
  competitionRegistrations,
  competitions,
  financeManualPaymentProofs,
  institutionVerificationSubmissions,
  recruiterVerificationSubmissions,
} from "@/server/db/schema";
import {
  listUserInstitutionMemberships,
  type UserInstitutionMembership,
} from "@/server/institution-workspace/institution-service";

// Where a draft stands with staff: its check is still open, or its newest decision turned it down.
export type DraftStaffCheck = "pending" | "turned_down";

// One hosted lomba of an institution the account runs, with what waits on its organizer.
export type HostDashboardLomba = {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "published";
  institutionId: string;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  resultAnnouncementAt: Date | null;
  cancelledAt: Date | null;
  hasPublishedResult: boolean;
  // Registrations that are not cancelled, one per person.
  participantCount: number;
  newestRegistrationAt: Date | null;
  // Transfer proofs nobody has decided on yet.
  awaitingProofCount: number;
  newestAwaitingProofAt: Date | null;
  // Document requests a participant has answered and nobody has checked yet.
  submittedDocumentCount: number;
  newestSubmittedDocumentAt: Date | null;
  staffCheck: DraftStaffCheck | null;
};

export type HostDashboard = {
  institutions: UserInstitutionMembership[];
  // Institutions whose documents are with staff now, so nothing more is asked of their owner.
  institutionIdsWithDocumentsInReview: string[];
  lomba: HostDashboardLomba[];
};

type Tally = { count: number; newestAt: Date | null };
type TallyRow = Tally & { competitionId: string };

const NO_TALLY: Tally = { count: 0, newestAt: null };

const tallyByLomba = (rows: TallyRow[]): Map<string, Tally> =>
  new Map(rows.map((row) => [row.competitionId, { count: row.count, newestAt: row.newestAt }]));

const readHostedLomba = (db: Database, institutionIds: string[]) =>
  db
    .select({
      id: competitions.id,
      slug: competitions.slug,
      title: competitions.title,
      status: competitions.status,
      institutionId: competitions.institutionId,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
      resultAnnouncementAt: competitions.resultAnnouncementAt,
      cancelledAt: competitions.cancelledAt,
      hasPublishedResult: competitionHasPublishedResultSql,
    })
    .from(competitions)
    .where(
      and(
        inArray(competitions.institutionId, institutionIds),
        eq(competitions.channel, "hosted"),
        isNull(competitions.deletedAt),
        ne(competitions.status, "archived"),
      ),
    )
    .orderBy(desc(competitions.createdAt));

const tallyParticipants = (db: Database, lombaIds: string[]): Promise<TallyRow[]> =>
  db
    .select({
      competitionId: competitionRegistrations.competitionId,
      count: count(),
      newestAt: max(competitionRegistrations.createdAt),
    })
    .from(competitionRegistrations)
    .where(
      and(
        inArray(competitionRegistrations.competitionId, lombaIds),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .groupBy(competitionRegistrations.competitionId);

const tallyAwaitingProofs = (db: Database, lombaIds: string[]): Promise<TallyRow[]> =>
  db
    .select({
      competitionId: financeManualPaymentProofs.competitionId,
      count: count(),
      newestAt: max(financeManualPaymentProofs.submittedAt),
    })
    .from(financeManualPaymentProofs)
    .where(
      and(
        inArray(financeManualPaymentProofs.competitionId, lombaIds),
        eq(financeManualPaymentProofs.status, "pending_review"),
      ),
    )
    .groupBy(financeManualPaymentProofs.competitionId);

// A request of a cancelled registration waits on nobody, so it is not counted.
const tallySubmittedDocuments = (db: Database, lombaIds: string[]): Promise<TallyRow[]> =>
  db
    .select({
      competitionId: competitionRegistrations.competitionId,
      count: count(),
      newestAt: max(competitionDocumentRequests.submittedAt),
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .where(
      and(
        inArray(competitionRegistrations.competitionId, lombaIds),
        eq(competitionDocumentRequests.status, "submitted"),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .groupBy(competitionRegistrations.competitionId);

// An open check locks its draft for everyone who runs the institution, so it is read whoever opened
// it. Otherwise the newest staff decision on the draft speaks: a turn-down always names a guideline
// item, and a check closed for another reason names none and is not a decision.
const readStaffCheckOfDrafts = async (
  db: Database,
  draftIds: string[],
): Promise<Map<string, DraftStaffCheck>> => {
  if (draftIds.length === 0) return new Map();
  const checks = await db
    .select({
      competitionId: recruiterVerificationSubmissions.competitionId,
      status: recruiterVerificationSubmissions.status,
    })
    .from(recruiterVerificationSubmissions)
    .where(
      and(
        inArray(recruiterVerificationSubmissions.competitionId, draftIds),
        or(
          eq(recruiterVerificationSubmissions.status, "pending_review"),
          and(
            isNotNull(recruiterVerificationSubmissions.reviewedAt),
            or(
              eq(recruiterVerificationSubmissions.status, "approved"),
              and(
                eq(recruiterVerificationSubmissions.status, "rejected"),
                isNotNull(recruiterVerificationSubmissions.guidelineItem),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(
      desc(recruiterVerificationSubmissions.reviewedAt),
      desc(recruiterVerificationSubmissions.id),
    );

  const stateByDraft = new Map<string, DraftStaffCheck>();
  const decidedDrafts = new Set<string>();
  for (const check of checks) {
    if (check.competitionId === null) continue;
    if (check.status === "pending_review") {
      stateByDraft.set(check.competitionId, "pending");
      continue;
    }
    if (decidedDrafts.has(check.competitionId)) continue;
    decidedDrafts.add(check.competitionId);
    const isOpenCheckKnown = stateByDraft.get(check.competitionId) === "pending";
    if (check.status === "rejected" && !isOpenCheckKnown) {
      stateByDraft.set(check.competitionId, "turned_down");
    }
  }
  return stateByDraft;
};

const readInstitutionIdsWithDocumentsInReview = async (
  db: Database,
  institutionIds: string[],
): Promise<string[]> => {
  const rows = await db
    .selectDistinct({ institutionId: institutionVerificationSubmissions.institutionId })
    .from(institutionVerificationSubmissions)
    .where(
      and(
        inArray(institutionVerificationSubmissions.institutionId, institutionIds),
        eq(institutionVerificationSubmissions.status, "pending_review"),
        eq(institutionVerificationSubmissions.requestedPath, "documents"),
      ),
    );
  return rows.map((row) => row.institutionId);
};

/**
 * The organizer dashboard of one account: the institutions it runs as owner or staff, and every
 * hosted lomba of those institutions with what waits on its organizer. The institutions come from
 * the account's own active memberships and nothing else, so no lomba of another institution is read.
 */
export const readHostDashboard = async (
  userId: string,
  db: Database = getDb(),
): Promise<HostDashboard> => {
  const institutions = await listUserInstitutionMemberships(userId, db);
  if (institutions.length === 0) {
    return { institutions, institutionIdsWithDocumentsInReview: [], lomba: [] };
  }

  const institutionIds = institutions.map((institution) => institution.institutionId);
  const [rows, institutionIdsWithDocumentsInReview] = await Promise.all([
    readHostedLomba(db, institutionIds),
    readInstitutionIdsWithDocumentsInReview(db, institutionIds),
  ]);
  if (rows.length === 0) return { institutions, institutionIdsWithDocumentsInReview, lomba: [] };

  const lombaIds = rows.map((row) => row.id);
  const draftIds = rows.filter((row) => row.status === "draft").map((row) => row.id);
  const [participants, proofs, documents, staffCheckByDraft] = await Promise.all([
    tallyParticipants(db, lombaIds),
    tallyAwaitingProofs(db, lombaIds),
    tallySubmittedDocuments(db, lombaIds),
    readStaffCheckOfDrafts(db, draftIds),
  ]);
  const participantsByLomba = tallyByLomba(participants);
  const proofsByLomba = tallyByLomba(proofs);
  const documentsByLomba = tallyByLomba(documents);

  const lomba = rows.map((row): HostDashboardLomba => {
    const participantTally = participantsByLomba.get(row.id) ?? NO_TALLY;
    const proofTally = proofsByLomba.get(row.id) ?? NO_TALLY;
    const documentTally = documentsByLomba.get(row.id) ?? NO_TALLY;
    return {
      ...row,
      status: row.status === "draft" ? "draft" : "published",
      participantCount: participantTally.count,
      newestRegistrationAt: participantTally.newestAt,
      awaitingProofCount: proofTally.count,
      newestAwaitingProofAt: proofTally.newestAt,
      submittedDocumentCount: documentTally.count,
      newestSubmittedDocumentAt: documentTally.newestAt,
      staffCheck: staffCheckByDraft.get(row.id) ?? null,
    };
  });
  return { institutions, institutionIdsWithDocumentsInReview, lomba };
};
