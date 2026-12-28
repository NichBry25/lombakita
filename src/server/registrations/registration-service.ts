import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/registration-service");

import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionRegistrations, competitions } from "@/server/db/schema";
import {
  MAX_CANCELLATION_REASON_LENGTH,
  RegistrationError,
  type RegistrationRecord,
} from "@/server/registrations/registration-core";
import { LEGAL_DOCUMENT } from "@/config/company";
import { logger } from "@/lib/logger";
import {
  INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  REGISTRATION_FEE_CHANGED_MESSAGE,
} from "@/lib/errors/error-copy";
import { enqueueRegistrationConfirmed, enqueueRegistrationCancelled } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { recordOrganizerActivityQuietly } from "@/server/notifications/organizer-activity-batch";
import { isParticipantCancellationClosedByRegistrationClose } from "@/lib/competitions/competition-participation";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  assertCompetitionIsHosted,
  assertCompetitionTakesNewParticipantsUnderLock,
  assertInstitutionNotSuspended,
  isCompetitionHost,
  type CompetitionChannel,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  loadEntryCabang,
  resolveRequestedCabang,
  type EntryCabang,
} from "@/server/competitions/hosted-cabang-store";
import {
  hasSubmittedPaymentProof,
  lockPaymentGroupAnchorRow,
} from "@/server/finance/paid-registration";
import {
  createRegistrationPayment,
  isShownFeeOutdated,
  loadRegistrationPricing,
} from "@/server/registrations/registration-payment";
import { RegistrationPaymentError } from "@/server/registrations/registration-payment-core";
import { isRemovedFromCompetition } from "@/server/participants/participant-removal-service";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { REMOVED_BY_HOST_REGISTRATION_MESSAGE } from "@/server/participants/participant-removal-core";
import {
  askRequiredDocumentsForRegistrations,
  notifyRegistrantsOfRequiredDocuments,
} from "@/server/registration-documents/registration-document-service";

const REGISTRATION_COLUMNS = {
  id: competitionRegistrations.id,
  competitionId: competitionRegistrations.competitionId,
  studentId: competitionRegistrations.studentId,
  categoryId: competitionRegistrations.categoryId,
  registrationType: competitionRegistrations.registrationType,
  status: competitionRegistrations.status,
  registeredAt: competitionRegistrations.registeredAt,
  cancelledAt: competitionRegistrations.cancelledAt,
  cancellationReason: competitionRegistrations.cancellationReason,
  createdAt: competitionRegistrations.createdAt,
  updatedAt: competitionRegistrations.updatedAt,
} as const;

// Pure read for downstream steps (4.5 dashboard, 4.6 submission intake).
// Returns the candidate's most recent registration row for this competition (any status) in its
// current publication, or null when there is none. Callers must scope `studentId` to the
// authenticated session. This helper performs no authorization of its own.
// Called with a categoryId, it reads only the registration in that cabang.
export const getStudentRegistration = async (
  studentId: string,
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string | null,
): Promise<RegistrationRecord | null> => {
  const [row] = await db
    .select(REGISTRATION_COLUMNS)
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.studentId, studentId),
        eq(competitionRegistrations.competitionId, competitionId),
        categoryId === undefined
          ? undefined
          : sql`${competitionRegistrations.categoryId} is not distinct from ${categoryId}`,
        isNull(competitionRegistrations.publicationClosedAt),
      ),
    )
    .orderBy(desc(competitionRegistrations.registeredAt))
    .limit(1);

  return row ?? null;
};

type CompetitionGuardSnapshot = {
  id: string;
  institutionId: string;
  channel: CompetitionChannel;
  status: "draft" | "published" | "archived";
  mode: "individual" | "team" | "both" | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  cancelledAt: Date | null;
  frozenAt: Date | null;
  allowCancellation: boolean;
  cancellationCutoffDays: number | null;
};

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

const loadCompetitionForRegistration = async (
  competitionId: string,
  db: DbOrTx,
): Promise<CompetitionGuardSnapshot | null> => {
  const [row] = await db
    .select({
      id: competitions.id,
      institutionId: competitions.institutionId,
      channel: competitions.channel,
      status: competitions.status,
      mode: competitions.mode,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      cancelledAt: competitions.cancelledAt,
      frozenAt: competitions.frozenAt,
      allowCancellation: competitions.allowCancellation,
      cancellationCutoffDays: competitions.cancellationCutoffDays,
    })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);

  return row ?? null;
};

const findActiveRegistration = async (
  studentId: string,
  competitionId: string,
  categoryId: string,
  db: DbOrTx,
): Promise<{ id: string; status: string } | null> => {
  const [row] = await db
    .select({ id: competitionRegistrations.id, status: competitionRegistrations.status })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.studentId, studentId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .limit(1);

  return row ?? null;
};

// A cancelled individual registration that a payment proof was sent for keeps blocking a new one
// (DEC-0264: the proof, not the competition's price) within its cabang and its publication. A row
// whose publication an unpublish closed blocks nothing. The page asks the same question with this
// reader, so the card does not offer what the server refuses. A stale tab can still show it, and
// the server refuses. Called with no categoryId, as the page calls it, it counts every cabang.
export const hasPaymentProofOnCancelledIndividualRegistrations = async (
  studentId: string,
  competitionId: string,
  db: DbOrTx = getDb(),
  categoryId?: string,
): Promise<boolean> => {
  const cancelledRows = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.studentId, studentId),
        eq(competitionRegistrations.competitionId, competitionId),
        categoryId === undefined ? undefined : eq(competitionRegistrations.categoryId, categoryId),
        eq(competitionRegistrations.status, "cancelled"),
        eq(competitionRegistrations.registrationType, "individual"),
        isNull(competitionRegistrations.publicationClosedAt),
      ),
    );

  for (const { id } of cancelledRows) {
    if (await hasSubmittedPaymentProof(id, db)) {
      return true;
    }
  }
  return false;
};

// Marks every registration of the competition, cancelled or not, as made in a publication that has
// ended. Called inside an unpublish's transaction, under the competition's participation lock, so
// every row written later belongs to a later publication.
export const markCompetitionRegistrationsPublicationClosed = async (
  competitionId: string,
  closedAt: Date,
  tx: DbOrTx,
): Promise<void> => {
  await tx
    .update(competitionRegistrations)
    .set({ publicationClosedAt: closedAt })
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        isNull(competitionRegistrations.publicationClosedAt),
      ),
    );
};

const assertNoPaymentProofOnCancelledIndividualRegistrations = async (
  studentId: string,
  competitionId: string,
  tx: DbOrTx,
  categoryId: string,
): Promise<void> => {
  if (
    await hasPaymentProofOnCancelledIndividualRegistrations(
      studentId,
      competitionId,
      tx,
      categoryId,
    )
  ) {
    throw new RegistrationError(
      "registration_already_exists",
      "A payment proof was sent for the cancelled registration, so it cannot register again",
      { existingStatus: "cancelled" },
    );
  }
};

const assertCompetitionOpenForRegistration = (competition: CompetitionGuardSnapshot): void => {
  if (competition.status !== "published" || competition.cancelledAt) {
    throw new RegistrationError(
      "competition_not_published",
      "Competition is not open for registration",
    );
  }
};

const assertCabangTakesIndividualRegistration = (cabang: EntryCabang, now: Date): void => {
  if (cabang.cancelledAt) {
    throw new RegistrationError("cabang_cancelled", "Cabang has been cancelled");
  }
  if (cabang.mode !== "individual" && cabang.mode !== "both") {
    throw new RegistrationError(
      "competition_wrong_mode",
      "This competition does not accept individual registrations",
    );
  }
  if (!cabang.registrationEndAt || cabang.registrationEndAt.getTime() <= now.getTime()) {
    throw new RegistrationError("registration_deadline_passed", "Registration deadline has passed");
  }
};

const throwCategoryNotFound = (): never => {
  throw new RegistrationError(
    "registration_category_not_found",
    "Cabang tidak ditemukan di lomba ini.",
  );
};

const requireEntryCabang = (cabang: EntryCabang | null): EntryCabang => {
  if (!cabang) return throwCategoryNotFound();
  return cabang;
};

// The cabang a request registers in: the one it names, or the only one the competition holds. A
// competition that holds none is refused as a cabang that is not found.
export const resolveRegistrationCategoryId = async (
  db: Database,
  competitionId: string,
  requestedCategoryId: unknown,
): Promise<string> => {
  const choice = await resolveRequestedCabang(db, competitionId, requestedCategoryId);
  if (choice.kind === "choice_required") {
    throw new RegistrationError(
      "registration_category_required",
      "Pilih cabang lomba yang ingin diikuti.",
    );
  }
  if (choice.kind === "not_found") return throwCategoryNotFound();
  if (choice.kind === "no_cabang") return throwCategoryNotFound();
  return choice.categoryId;
};

// A competition whose institution is suspended, by staff or by an account deletion that anonymised
// it, takes no new registration. Cancelling is not refused here.
const assertInstitutionTakesNewRegistrations = async (
  institutionId: string,
  tx: DbOrTx,
): Promise<void> => {
  try {
    await assertInstitutionNotSuspended(institutionId, tx);
  } catch (error) {
    if (error instanceof CompetitionError && error.code === "institution_suspended") {
      throw new RegistrationError(
        "institution_suspended",
        INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
      );
    }
    throw error;
  }
};

const assertParticipantCancellationWindowOpen = (
  competition: CompetitionGuardSnapshot,
  cabangClose: Date | null,
  now: Date,
): void => {
  if (isParticipantCancellationClosedByRegistrationClose(cabangClose, now)) {
    throw new RegistrationError(
      "cancellation_window_closed",
      "The cancellation window closed when registration closed",
    );
  }

  const cutoffDays = competition.cancellationCutoffDays;
  if (!competition.eventStartAt || cutoffDays === null) {
    throw new RegistrationError("cancellation_window_closed", "The cancellation window is closed");
  }
  // During a freeze only the days-before-the-event cutoff is lifted, so the window ends at the
  // event start. The arms above still refuse.
  const effectiveCutoffDays = competition.frozenAt === null ? cutoffDays : 0;
  const windowEnd = competition.eventStartAt.getTime() - effectiveCutoffDays * DAY_MS;
  if (now.getTime() > windowEnd) {
    throw new RegistrationError("cancellation_window_closed", "The cancellation window has closed");
  }
};

// The partial unique index that holds one live registration of a person in a cabang.
const ONE_LIVE_REGISTRATION_INDEX = "competition_registrations_student_category_active_unique_idx";

const isSecondLiveRegistrationViolation = (error: unknown): boolean => {
  const driverError = findPostgresDriverError(error);
  if (driverError?.code !== "23505") return false;
  const constraint = driverError.constraint_name ?? driverError.constraint;
  return constraint === ONE_LIVE_REGISTRATION_INDEX;
};

// Create an individual registration for the calling candidate.
// Enforcement order matches the contract:
//   (a) competition exists (and is not soft-deleted)
//   (b) competition.status === 'published'
//   (c) the cabang's mode is 'individual' or 'both'
//   (d) the cabang's registration close not yet passed
//   (e) eligibility helper returns eligible
//   (f) no registration that is not cancelled, and no cancelled individual one that a payment
//       proof was sent for
//   (g) the candidate is not an owner or staff member of the competition's institution
// The route layer already enforces (auth + role=candidate). This helper does not re-check role
// because it requires `studentId` as input — callers must pass session.user.id.
export const createIndividualRegistration = async (
  studentId: string,
  competitionId: string,
  db: Database = getDb(),
  now?: Date,
  requestedCategoryId?: unknown,
  expectedFeeAmount?: unknown,
): Promise<RegistrationRecord> => {
  const requestAt = now ?? new Date();

  // (a) competition exists
  const competition = await loadCompetitionForRegistration(competitionId, db);

  if (!competition) {
    throw new RegistrationError("competition_not_found", "Competition not found");
  }

  // (b-d) publication, mode, and deadline.
  // DEBT (4.4-D2 carry-forward): this individual-registration path enforces only the END
  // bound of the registration window. The team-submission path enforces BOTH start
  // and end (registration_not_yet_open vs registration_window_closed as distinct codes). A
  // candidate registering individually before `registrationStartAt` currently succeeds. This
  // is documented as a cleanup target — either add `registration_not_yet_open` here
  // for parity, or downgrade the team-side enforcement. Decision deferred until the contract
  // pass.
  assertCompetitionIsHosted(competition, (code, message) => new RegistrationError(code, message));
  assertCompetitionOpenForRegistration(competition);
  const categoryId = await resolveRegistrationCategoryId(db, competitionId, requestedCategoryId);
  const cabang = requireEntryCabang(await loadEntryCabang(db, competitionId, categoryId));
  assertCabangTakesIndividualRegistration(cabang, requestAt);

  // (f) duplicate guard: a registration that is not cancelled in this cabang always blocks. The
  // partial unique index still refuses a second active row that races past this read.
  const active = await findActiveRegistration(studentId, competitionId, categoryId, db);

  if (active) {
    throw new RegistrationError(
      "registration_already_exists",
      "Student is already registered for this competition",
      { existingStatus: active.status },
    );
  }

  // THE REGISTRATION IS `confirmed` WHETHER OR NOT IT HAS BEEN PAID, and that is a deliberate
  // choice rather than the `pending_payment` state going unused by oversight.
  //
  // Payment state is DERIVED by folding the payment's event stream; there is no status column
  // anywhere in the finance domain, precisely so that no second copy of a money fact can disagree
  // with the ledger. Projecting it onto `registrations.status` would create exactly that copy, in
  // the table with the most readers. The paid predicates are the only correct answer to "has this
  // been paid", and they read the events.
  //
  // It also keeps the right to cancel intact: a candidate who has registered and transferred
  // nothing may still withdraw, and `cancelRegistration` admits only `confirmed` rows.
  try {
    const created = await db.transaction(async (tx) => {
      await acquireCompetitionParticipationLock(tx, competitionId);
      await assertCompetitionTakesNewParticipantsUnderLock(
        tx,
        competitionId,
        (code, message) => new RegistrationError(code, message),
      );
      const mutationAt = now ?? new Date();
      const lockedCompetition = await loadCompetitionForRegistration(competitionId, tx);

      if (!lockedCompetition) {
        throw new RegistrationError("competition_not_found", "Competition not found");
      }
      assertCompetitionIsHosted(
        lockedCompetition,
        (code, message) => new RegistrationError(code, message),
      );
      assertCompetitionOpenForRegistration(lockedCompetition);
      const lockedCabang = requireEntryCabang(await loadEntryCabang(tx, competitionId, categoryId));
      assertCabangTakesIndividualRegistration(lockedCabang, mutationAt);
      await assertInstitutionTakesNewRegistrations(lockedCompetition.institutionId, tx);
      if (await isRemovedFromCompetition(tx, studentId, competitionId)) {
        throw new RegistrationError(
          "registration_removed_by_host",
          REMOVED_BY_HOST_REGISTRATION_MESSAGE,
        );
      }
      await assertNoPaymentProofOnCancelledIndividualRegistrations(
        studentId,
        competitionId,
        tx,
        categoryId,
      );
      if (await isCompetitionHost(studentId, competitionId, tx)) {
        throw new RegistrationError(
          "registration_host_of_competition",
          "The owner and staff of the competition's institution cannot register for it",
        );
      }

      const [row] = await tx
        .insert(competitionRegistrations)
        .values({
          competitionId,
          categoryId,
          studentId,
          registrationType: "individual",
          status: "confirmed",
          registeredAt: mutationAt,
          legalVersion: LEGAL_DOCUMENT.version,
        })
        .returning(REGISTRATION_COLUMNS);

      if (!row) return null;

      // IN THE SAME TRANSACTION as the registration it prices, so a paid registration without its
      // payment cannot exist. A refusal here (unverified institution, no published account, no fee
      // rule) rolls the registration back with it.
      const pricing = await loadRegistrationPricing(competitionId, categoryId, mutationAt, tx);

      if (isShownFeeOutdated(expectedFeeAmount, pricing)) {
        throw new RegistrationError("registration_fee_changed", REGISTRATION_FEE_CHANGED_MESSAGE);
      }

      if (pricing) {
        await createRegistrationPayment(pricing, row.id, studentId, mutationAt, tx);
      }

      const askedDocuments = await askRequiredDocumentsForRegistrations(
        tx,
        competitionId,
        [{ id: row.id, studentId, teamId: null }],
        mutationAt,
      );

      return { row, askedDocuments };
    });

    if (!created) {
      throw new RegistrationError(
        "registration_already_exists",
        "Registration could not be created",
      );
    }
    const inserted = created.row;

    await notifyRegistrantsOfRequiredDocuments(competitionId, created.askedDocuments, db);

    finishAfterResponse(
      enqueueRegistrationConfirmed({
        registrationId: inserted.id,
        studentId,
        competitionId,
        registrationType: "individual",
      }).catch((err: unknown) => {
        logger.warn("registration.confirmed.enqueue_failed", {
          registrationId: inserted.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }),
    );

    await recordOrganizerActivityQuietly(db, {
      registrationId: inserted.id,
      activityKind: "registration",
    });

    return inserted;
  } catch (error) {
    if (error instanceof RegistrationError || error instanceof RegistrationPaymentError) {
      throw error;
    }
    // A concurrent registration can land between the existence check and the insert.
    if (isSecondLiveRegistrationViolation(error)) {
      throw new RegistrationError(
        "registration_already_exists",
        "Student is already registered for this competition",
      );
    }
    throw error;
  }
};

const loadRegistrationById = async (
  registrationId: string,
  db: Database,
): Promise<RegistrationRecord | null> => {
  const [row] = await db
    .select(REGISTRATION_COLUMNS)
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  return row ?? null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Cancel an individual registration owned by the calling candidate.
// Enforcement order (fail-closed, ownership before any policy or reason error):
//   (a) registration exists and matches the URL competitionId
//   (b) registration belongs to this candidate (ownership)
//   (b2) registration is not a team row: a team row leaves through the team flows only
//   (c) registration.status === 'confirmed' (cancelled terminal; pending_payment is Phase 7)
//   (d) cancellationReason required (non-empty, <= 500 chars)
//   (e) if the competition is priced, no bukti transfer has been submitted for this payment group
//   (f) institution allows cancellation (allow_cancellation = true)
//   (g) within the cancellation window: now <= event_start_at - cutoff days
export const cancelRegistration = async (
  studentId: string,
  competitionId: string,
  registrationId: string,
  cancellationReason: string | null,
  db: Database = getDb(),
  now?: Date,
): Promise<RegistrationRecord> => {
  const requestAt = now ?? new Date();
  const registration = await loadRegistrationById(registrationId, db);

  if (!registration || registration.competitionId !== competitionId) {
    throw new RegistrationError("registration_not_found", "Registration not found");
  }

  if (registration.studentId !== studentId) {
    throw new RegistrationError(
      "registration_not_owner",
      "Registration does not belong to the current user",
    );
  }

  // The registration_type CHECK ties registration_type 'team' to a non-null team_id, and no code
  // path changes either column on an existing row, so this read cannot go stale before the write.
  if (registration.registrationType === "team") {
    throw new RegistrationError(
      "registration_team_row_use_team_flow",
      "Pendaftaran ini terdaftar sebagai tim. Hanya ketua tim yang dapat membatalkan pendaftaran tim, lewat bagian Tim di halaman ini.",
    );
  }

  if (registration.status !== "confirmed") {
    throw new RegistrationError(
      "registration_wrong_status",
      "Only confirmed registrations can be cancelled",
      { currentStatus: registration.status },
    );
  }

  // (d) reason is required and bounded. Enforced here (after ownership + status) so a non-owner
  // never sees a reason-validation error.
  if (cancellationReason === null || cancellationReason.length === 0) {
    throw new RegistrationError(
      "cancellation_reason_required",
      "A cancellation reason is required",
    );
  }
  if (cancellationReason.length > MAX_CANCELLATION_REASON_LENGTH) {
    throw new RegistrationError(
      "cancellation_reason_too_long",
      `Cancellation reason must be at most ${MAX_CANCELLATION_REASON_LENGTH} characters`,
    );
  }

  const competition = await loadCompetitionForRegistration(competitionId, db);

  if (!competition) {
    // Defensive: the FK guarantees this row exists, but a CASCADE delete in flight could
    // remove it. Treat as not-found from the caller's perspective.
    throw new RegistrationError("competition_not_found", "Competition not found");
  }

  const cabang = requireEntryCabang(
    await loadEntryCabang(db, competitionId, registration.categoryId),
  );

  // (e) a paid registration may self-cancel until its payer has claimed to have sent money.
  //
  // This was a blanket refusal on every priced competition. It is now conditional, because the
  // blanket version stripped the right to leave from a candidate who had registered, paid nothing,
  // and simply changed their mind, while the platform holds no money of theirs and has nothing to
  // refund. The line falls at the moment a bukti transfer is submitted: before it, cancelling
  // costs nobody anything; after it, the candidate has asserted a transfer the platform cannot
  // independently verify or reverse.
  //
  // Deliberately the proof-submitted predicate and not either of the other two. Confirmed-paid
  // would leave a candidate whose proof is still awaiting review able to cancel out from under an
  // organiser mid-review, and payment-in-flight would hand the right to cancel BACK the moment a
  // proof was rejected, even though the transfer it evidences may well have happened.
  // Asked of the REGISTRATION'S OWN MONEY, never of the competition's current price. The predicate
  // resolves the payment group and already returns false when no chargeable payment exists, so it
  // answers "did this candidate assert a transfer?" without consulting a column an organiser can
  // edit afterwards. Gating it on the competition's fee meant a fee lowered to zero skipped the
  // check entirely: a rejected proof stops the competition counting as payment-in-flight, which
  // unblocks the fee edit, and the guard then never ran against a registration whose payment row
  // still carries its original gross amount.
  if (await hasSubmittedPaymentProof(registration.id, db)) {
    throw new RegistrationError(
      "cancellation_not_supported_for_paid",
      "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim",
    );
  }

  // (f) institution must allow cancellation at all.
  if (!competition.allowCancellation) {
    throw new RegistrationError(
      "cancellation_disabled_by_institution",
      "Cancellation is not enabled for this competition",
    );
  }

  // A minimum-participation commitment needs a stable count at its confirmation moment. Once that
  // moment arrives, participant withdrawals close even when the older policy cutoff would allow
  // them; otherwise a confirmed competition could fall below its minimum and reopen cancellation.
  // (g) confirmation and event cutoffs.
  assertParticipantCancellationWindowOpen(competition, cabang.registrationEndAt, requestAt);

  const updated = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const mutationAt = now ?? new Date();
    const lockedCompetition = await loadCompetitionForRegistration(competitionId, tx);
    if (!lockedCompetition) {
      throw new RegistrationError("competition_not_found", "Competition not found");
    }
    const lockedCabang = requireEntryCabang(
      await loadEntryCabang(tx, competitionId, registration.categoryId),
    );
    assertParticipantCancellationWindowOpen(
      lockedCompetition,
      lockedCabang.registrationEndAt,
      mutationAt,
    );

    // Read again under the payment's row lock. The read above runs before this transaction, so a
    // proof sent after it would land on a registration this cancel ends. Here, a proof whose upload
    // holds the row is committed before this read, and an upload that waits behind this cancel
    // reads the row as this cancel left it.
    const lockedAnchorRegistrationId = await lockPaymentGroupAnchorRow(registrationId, tx);

    if (
      lockedAnchorRegistrationId !== null &&
      (await hasSubmittedPaymentProof(lockedAnchorRegistrationId, tx))
    ) {
      throw new RegistrationError(
        "cancellation_not_supported_for_paid",
        "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim",
      );
    }

    const [row] = await tx
      .update(competitionRegistrations)
      .set({
        status: "cancelled",
        cancelledAt: mutationAt,
        cancellationReason,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(competitionRegistrations.id, registrationId),
          eq(competitionRegistrations.status, "confirmed"),
        ),
      )
      .returning(REGISTRATION_COLUMNS);

    return row;
  });

  if (!updated) {
    throw new RegistrationError("registration_not_found", "Registration not found");
  }

  finishAfterResponse(
    enqueueRegistrationCancelled({
      registrationId: updated.id,
      studentId,
      competitionId,
      registrationType: "individual",
    }).catch((err: unknown) => {
      logger.warn("registration.cancelled.enqueue_failed", {
        registrationId: updated.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }),
  );

  return updated;
};
