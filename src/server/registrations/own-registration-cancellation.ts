import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/own-registration-cancellation");

import { and, eq, isNull, sql } from "drizzle-orm";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  teams,
} from "@/server/db/schema";
import { hasSubmittedPaymentProof } from "@/server/finance/paid-registration";
import { readCancellationWindow } from "@/server/registrations/cancellation-window";
import { registrationCabangJoinOn } from "@/server/submissions/submission-window-sql";

export type CancellationRefusal =
  | "not_registered"
  | "only_captain"
  | "not_public"
  | "proof_sent"
  | "not_allowed"
  | "too_late";

export type OwnRegistrationCancellation =
  | { canCancel: true; until: Date; whyNot: null }
  | { canCancel: false; until: null; whyNot: CancellationRefusal };

const refusedFor = (whyNot: CancellationRefusal): OwnRegistrationCancellation => ({
  canCancel: false,
  until: null,
  whyNot,
});

const loadOwnCancellationFacts = async (userId: string, registrationId: string, db: Database) => {
  const [row] = await db
    .select({
      status: competitionRegistrations.status,
      registrationType: competitionRegistrations.registrationType,
      captainId: teams.captainId,
      allowCancellation: competitions.allowCancellation,
      eventStartAt: competitions.eventStartAt,
      cancellationCutoffDays: competitions.cancellationCutoffDays,
      frozenAt: competitions.frozenAt,
      cabangClose: competitionCategories.registrationEndAt,
      isPublic: sql<boolean>`${buildPublicVisibilityCondition()}`,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(competitionCategories, registrationCabangJoinOn())
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.studentId, userId),
        isNull(competitions.deletedAt),
      ),
    )
    .limit(1);

  return row ?? null;
};

/**
 * Whether the person can cancel their own registration now, asked in the order the two cancel
 * services of the site refuse. The registration's page is stricter than the two services in one
 * point, which this follows: it offers no cancel for a lomba that is not public. It changes
 * nothing, and those services decide again on a cancel.
 */
export const readOwnRegistrationCancellation = async (
  userId: string,
  registrationId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<OwnRegistrationCancellation> => {
  const facts = await loadOwnCancellationFacts(userId, registrationId, db);

  if (facts?.status !== "confirmed") return refusedFor("not_registered");
  if (facts.registrationType === "team" && facts.captainId !== userId) {
    return refusedFor("only_captain");
  }
  if (!facts.isPublic) return refusedFor("not_public");
  if (await hasSubmittedPaymentProof(registrationId, db)) return refusedFor("proof_sent");
  if (!facts.allowCancellation) return refusedFor("not_allowed");

  const window = readCancellationWindow(facts, facts.cabangClose, now);
  if (!window.isOpen) return refusedFor("too_late");

  return { canCancel: true, until: window.until, whyNot: null };
};
