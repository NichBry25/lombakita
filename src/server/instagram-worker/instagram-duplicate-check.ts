import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-duplicate-check");

import { and, asc, eq, exists, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import {
  competitions,
  institutions,
  instagramSeenPosts,
  repostTakedownRequests,
} from "@/server/db/schema";
import { containsMatchKey, toMatchKey } from "@/server/instagram-worker/instagram-match-key";

export type DuplicateSubject = {
  judulKey: string;
  organizerKey: string;
  latestCloseAt: Date | null;
};

export type DuplicateTargetKind =
  | "listing"
  | "organiser_takedown"
  | "staff_draft"
  | "deleted_worker_draft";

export type DuplicateTarget = {
  kind: DuplicateTargetKind;
  id: string | null;
  judulKey: string;
  organizerKey: string;
  latestCloseAt: Date | null;
};

export type DuplicateMatchStrength = "clear" | "borderline";

const isSamePair = (subject: DuplicateSubject, target: DuplicateTarget): boolean =>
  subject.judulKey !== "" &&
  subject.judulKey === target.judulKey &&
  subject.organizerKey !== "" &&
  subject.organizerKey === target.organizerKey;

// A target that is open and closes no earlier than the subject could be the same event. One that
// closed, or closes earlier, may be another edition or an extension of it.
const targetCloseRuleHolds = (
  subject: DuplicateSubject,
  target: DuplicateTarget,
  now: Date,
): boolean => {
  if (target.latestCloseAt === null) return true;
  const targetClose = target.latestCloseAt.getTime();
  if (targetClose <= now.getTime()) return false;
  if (subject.latestCloseAt === null) return true;
  return targetClose >= subject.latestCloseAt.getTime();
};

const hasSameJudul = (subject: DuplicateSubject, target: DuplicateTarget): boolean =>
  subject.judulKey !== "" && subject.judulKey === target.judulKey;

const hasOneJudulInsideTheOther = (subject: DuplicateSubject, target: DuplicateTarget): boolean =>
  containsMatchKey(subject.judulKey, target.judulKey) ||
  containsMatchKey(target.judulKey, subject.judulKey);

const hasSameOrganiser = (subject: DuplicateSubject, target: DuplicateTarget): boolean =>
  subject.organizerKey !== "" && subject.organizerKey === target.organizerKey;

/**
 * How one target relates to the subject post, or null. A target taken from a deleted draft's seen
 * row is only ever a clear match, because a deleted draft can hold no link.
 */
export const matchOfTarget = (
  subject: DuplicateSubject,
  target: DuplicateTarget,
  now: Date,
): DuplicateMatchStrength | null => {
  const samePair = isSamePair(subject, target);
  if (samePair && target.kind === "organiser_takedown") return "clear";
  if (samePair && targetCloseRuleHolds(subject, target, now)) return "clear";
  if (samePair) return target.kind === "deleted_worker_draft" ? null : "borderline";
  if (target.kind === "deleted_worker_draft") return null;
  if (hasSameJudul(subject, target)) return "borderline";
  if (hasOneJudulInsideTheOther(subject, target) && hasSameOrganiser(subject, target)) {
    return "borderline";
  }
  return null;
};

export type DuplicateMatch =
  | { kind: "clear"; targetId: string | null }
  | { kind: "borderline"; targetId: string }
  | null;

/** The first clear target in the given order, else the first borderline one, else null. */
export const findDuplicateMatch = (
  subject: DuplicateSubject,
  targets: readonly DuplicateTarget[],
  now: Date,
): DuplicateMatch => {
  let firstBorderline: DuplicateMatch = null;
  for (const target of targets) {
    const strength = matchOfTarget(subject, target, now);
    if (strength === "clear") return { kind: "clear", targetId: target.id };
    const isFirstBorderline = strength === "borderline" && firstBorderline === null;
    if (isFirstBorderline && target.id !== null) {
      firstBorderline = { kind: "borderline", targetId: target.id };
    }
  }
  return firstBorderline;
};

const hasOpenWholeListingRequest = (db: Database) =>
  sql<boolean>`${exists(
    db
      .select({ one: sql`1` })
      .from(repostTakedownRequests)
      .where(
        and(
          eq(repostTakedownRequests.competitionId, competitions.id),
          eq(repostTakedownRequests.status, "open"),
          eq(repostTakedownRequests.scope, "whole_listing"),
        ),
      ),
  )}`;

type CompetitionTargetRow = {
  id: string;
  title: string;
  organizerDisplayName: string | null;
  institutionName: string;
  channel: string;
  status: string;
  registrationEndAt: Date | null;
  takenDownAt: Date | null;
  takenDownKind: string | null;
  createdAt: Date;
  hasOpenWholeListingRequest: boolean;
};

const loadCompetitionRows = (db: Database): Promise<CompetitionTargetRow[]> =>
  db
    .select({
      id: competitions.id,
      title: competitions.title,
      organizerDisplayName: competitions.organizerDisplayName,
      institutionName: institutions.displayName,
      channel: competitions.channel,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      takenDownAt: competitions.takenDownAt,
      takenDownKind: competitions.takenDownKind,
      createdAt: competitions.createdAt,
      hasOpenWholeListingRequest: hasOpenWholeListingRequest(db),
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        isNull(competitions.deletedAt),
        or(
          eq(competitions.status, "published"),
          and(eq(competitions.status, "draft"), eq(competitions.channel, "staff_repost")),
        ),
      ),
    );

const organizerNameOf = (row: CompetitionTargetRow): string =>
  row.channel === "hosted" ? row.institutionName : (row.organizerDisplayName ?? "");

const kindOfCompetitionRow = (row: CompetitionTargetRow): DuplicateTargetKind | null => {
  if (row.status === "draft") return "staff_draft";
  if (row.takenDownAt === null) return "listing";
  const isTakenDownForOrganiser =
    row.takenDownKind === "organizer_request" || row.hasOpenWholeListingRequest;
  return isTakenDownForOrganiser ? "organiser_takedown" : null;
};

const toCompetitionTarget = (row: CompetitionTargetRow, kind: DuplicateTargetKind) => ({
  kind,
  id: row.id,
  judulKey: toMatchKey(row.title),
  organizerKey: toMatchKey(organizerNameOf(row)),
  latestCloseAt: row.registrationEndAt,
});

const KIND_ORDER: readonly DuplicateTargetKind[] = ["organiser_takedown", "listing", "staff_draft"];

const competitionTargetsOf = (rows: readonly CompetitionTargetRow[]): DuplicateTarget[] => {
  const oldestFirst = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const targets: DuplicateTarget[] = [];
  for (const kind of KIND_ORDER) {
    for (const row of oldestFirst) {
      if (kindOfCompetitionRow(row) === kind) targets.push(toCompetitionTarget(row, kind));
    }
  }
  return targets;
};

const SEEN_OUTCOMES_THAT_MADE_A_DRAFT = [
  "draft_created",
  "borderline_draft",
  "below_bar_draft",
  "no_image_draft",
] as const;

const loadDeletedWorkerDraftTargets = async (db: Database): Promise<DuplicateTarget[]> => {
  const rows = await db
    .select({
      draftId: instagramSeenPosts.draftId,
      judulKey: instagramSeenPosts.judulKey,
      organizerKey: instagramSeenPosts.organizerKey,
      latestCloseAt: instagramSeenPosts.latestCloseAt,
    })
    .from(instagramSeenPosts)
    .leftJoin(competitions, eq(competitions.id, instagramSeenPosts.draftId))
    .where(
      and(
        inArray(instagramSeenPosts.outcome, [...SEEN_OUTCOMES_THAT_MADE_A_DRAFT]),
        isNotNull(instagramSeenPosts.judulKey),
        or(isNull(instagramSeenPosts.draftId), isNotNull(competitions.deletedAt)),
      ),
    )
    .orderBy(asc(instagramSeenPosts.seenAt));
  return rows.map((row) => ({
    kind: "deleted_worker_draft",
    id: row.draftId,
    judulKey: row.judulKey ?? "",
    organizerKey: row.organizerKey ?? "",
    latestCloseAt: row.latestCloseAt,
  }));
};

/**
 * Everything a new post may repeat, in the order a match is taken: organiser takedowns, listings,
 * staff drafts, then the seen rows of worker drafts that were deleted. A hosted or manual draft is
 * never a target.
 */
export const loadDuplicateTargets = async (db: Database): Promise<DuplicateTarget[]> => {
  const competitionRows = await loadCompetitionRows(db);
  const deletedWorkerDrafts = await loadDeletedWorkerDraftTargets(db);
  return [...competitionTargetsOf(competitionRows), ...deletedWorkerDrafts];
};
