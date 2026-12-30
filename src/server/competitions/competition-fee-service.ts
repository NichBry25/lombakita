import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-fee-service");

import { and, eq, sql } from "drizzle-orm";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { getDb, type Database } from "@/server/db/client";
import { competitions, type CompetitionStatus } from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozen,
  assertInstitutionVerified,
  assertPublishedHostedHasContact,
  competitionFrozenError,
  competitionNotHostedError,
  hasActiveRegistrationsForCompetition,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
} from "@/server/competitions/competition-part-edits";
import { CATEGORY_OWNED_FIELD_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import {
  hostedCompetitionHoldsCabang,
  listPaidHostedCategories,
} from "@/server/competitions/hosted-cabang-store";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import { isMinorUnitAmount, isSupportedCurrency } from "@/lib/finance/money";
import { isValidPaymentWindowDays } from "@/lib/finance/payment-window";
import { requireFeeRuleInForce } from "@/server/finance/fee-rule-service";
import { requirePaymentInstructions } from "@/server/institutions/payment-instructions-service";
import { financeFeeDisclosureAcknowledgements } from "@/server/db/schema";
import {
  classifyCompetitionEdit,
  type EditClassification,
} from "@/server/competitions/edit-classification";
import {
  loadCompetitionPricing,
  loadEditClassificationSnapshot,
  toClassifiable,
  type CompetitionPricing,
} from "@/server/competitions/competition-service";
import { recordCompetitionWideEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import {
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";

// THE FEE-SETTING WRITE PATH. The one place a competition's price is written.
//
// `feeAmount` and `feeCurrency` are both in competition-core's SILENT_STRIP_FIELDS, so the create
// and patch endpoints drop them without error and no other service writes either column. Every
// price change in the system passes through here, which is what lets the guards below be complete
// rather than merely present.
//
// A hosted competition that holds a cabang takes its price from the cabang save, so for one this
// path only clears the competition's price and moves the payment window.
//
// Six gates, in an order chosen so the cheapest refusal that is also the most informative comes
// first, and so nothing about the platform's pricing configuration leaks to someone who is not
// allowed to charge at all:
//
//   1. Access:         assertCompetitionAccess "member", which admits an active owner or staff
//                      member of the owning institution. Each binds the institution to the fee
//                      with its own recorded consent (DEC-0337). The payment instructions stay
//                      with the owner.
//   2. Publish lock:   the competition's status, read under the participation lock and compared
//                      again by the write. After publish classifyCompetitionEdit refuses a new
//                      amount or currency, and only the payment window still moves. A draft takes
//                      any price unless it still holds a non-cancelled registration.
//   3. Charging:       assertInstitutionVerified. Only for a NON-ZERO fee, so a draft that gate 2
//                      lets change its price can always go back to free, including for an
//                      institution whose verification was just revoked. Revocation must not trap
//                      an organiser into keeping a price it can no longer honour.
//   4. Payable:        the institution must have published payment instructions. Only for a
//                      NON-ZERO fee. Enabling a price with nowhere to send the money produces a
//                      candidate who owes a debt they cannot discharge.
//   5. Priceable:      requireFeeRuleInForce (fail-closed). Only for a NON-ZERO fee.
//   6. Disclosed:      the organiser must have acknowledged the platform's rate, and the
//                      acknowledgement is RECORDED. Only for a NON-ZERO fee.
//
// THE EDIT MATRIX IS NOT RE-IMPLEMENTED HERE. The classifier is the single statement of what a
// published competition may change, the ordinary edit path asks it too, and both write paths in
// this file call it. Two statements of one rule drift apart silently, and which one applied
// would depend on which surface the organiser happened to use.

export type SetCompetitionFeeInput = {
  // Integer smallest unit (@/lib/finance/money). Only 0 means free.
  feeAmount: number;
  // Required whenever the fee is non-zero; ignored and cleared when it is not.
  feeCurrency: string | null;
  // Optional. Left unchanged when omitted.
  paymentWindowDays?: number;
  // The organiser confirming they have been shown what the platform charges. REQUIRED to enable a
  // price and refused when absent. A disclosure the organiser can skip is not a disclosure, and
  // the recorded acknowledgement is the platform's only evidence when a bill is later disputed.
  feeDisclosureAcknowledged?: boolean;
  // Asked about only when paymentWindowDays moves: see CompetitionPartSave.
  seenEditedAt?: string | null;
};

const paymentWindowSaveOf = (
  actorUserId: string,
  competitionId: string,
  seenEditedAt: string | null | undefined,
): CompetitionPartSave => ({
  competitionId,
  part: "payment_window",
  scopeId: competitionId,
  actorUserId,
  seenEditedAt,
});

/**
 * The three gates that decide whether an institution may take money, in the order they refuse:
 * verified, published payment instructions, a fee rule in force at `now`. Returns that rule.
 */
export const requireInstitutionCanCharge = async (
  institutionId: string,
  db: Database,
  now: Date,
) => {
  await assertInstitutionVerified(institutionId, db);

  // NOWHERE TO SEND THE MONEY IS NOT A CHARGEABLE STATE. The payer transfers directly into the
  // institution's own account, so an institution that has published none leaves a candidate owing
  // a debt with no way to discharge it and no party able to tell them where to send it.
  await requirePaymentInstructions(institutionId, db);

  // FAIL-CLOSED FEE RESOLUTION. `resolveFeeRule` returning null is a real state (no commercial
  // rate is seeded) and treating it as zero here would let an organiser switch pricing on, take
  // real money, and accrue nothing, with every downstream assertion passing. A refusal is
  // recoverable by configuring a rule; a ledger of silently free transactions is not.
  return requireFeeRuleInForce(institutionId, now, db);
};

/**
 * Sets (or clears) a competition's registration fee.
 *
 * `pricedAt` is `now` by design: the question this gate asks is whether a rule is in force AT THE
 * MOMENT THE ORGANISER TURNS PRICING ON, which is when they need to be told that no rate is
 * configured. A payment resolves its own rule again at its own instant. The two are separate
 * questions and this one must not pre-empt the other.
 */
export const setCompetitionFee = async (
  actorUserId: string,
  competitionId: string,
  input: SetCompetitionFeeInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const { competition, membershipRole } = await assertCompetitionAccess(
    actorUserId,
    competitionId,
    "member",
    db,
  );
  assertCompetitionIsHosted(competition, competitionNotHostedError);

  const { feeAmount } = input;

  if (!isMinorUnitAmount(feeAmount) || feeAmount < 0) {
    throw new CompetitionError(
      "competition_invalid_value",
      400,
      "Biaya pendaftaran harus berupa bilangan bulat non-negatif",
      { fields: ["feeAmount"] },
    );
  }

  if (input.paymentWindowDays !== undefined && !isValidPaymentWindowDays(input.paymentWindowDays)) {
    throw new CompetitionError(
      "competition_invalid_value",
      400,
      "Batas waktu pembayaran tidak valid",
      { fields: ["paymentWindowDays"] },
    );
  }

  // THE PUBLISH LOCK, decided by the same classifier the ordinary edit path uses.
  //
  // A draft with nobody registered takes any price, and nobody is told about it. Once the
  // competition is published the classifier refuses any change to the amount or the currency, and
  // `paymentWindowDays` is threaded in as the value that will actually be written, so a window
  // moved at an unchanged price is announced rather than refused.
  //
  // ONE TRANSACTION, UNDER THE PARTICIPATION LOCK, from the status read to the write. A candidate
  // registers only on a published competition and takes the same lock to do it, so reading the
  // status under the lock means no one registers at the old price and then owes a new one. The
  // advisory lock is the same one every other path that reasons about the participation set takes:
  // registration, team registration, participation changes, results, unpublish, the operator's
  // cancellation, and a proof upload or refile.
  await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const pricing = await loadCompetitionPricing(competitionId, tx);
    const movesPaymentWindow =
      input.paymentWindowDays !== undefined &&
      input.paymentWindowDays !== pricing.paymentWindowDays;
    // A price save that leaves the window alone asks nothing about it.
    const seenEditedAt = movesPaymentWindow ? input.seenEditedAt : undefined;
    const windowSave = paymentWindowSaveOf(actorUserId, competitionId, seenEditedAt);

    const applyFeeChange = async (): Promise<void> => {
      await assertNoPendingHostCheck(tx, competitionId);
      await assertCompetitionNotFrozen(tx, competitionId, competitionFrozenError);
      await assertPublishedHostedHasContact(tx, competition);

      const status = await loadCompetitionStatus(competitionId, tx);
      const nextPricing: CompetitionPricing = {
        feeAmount,
        feeCurrency: feeAmount > 0 ? input.feeCurrency : null,
        paymentWindowDays: input.paymentWindowDays ?? pricing.paymentWindowDays,
      };

      const classification = await classifyPricingChange(competition, pricing, nextPricing, tx);
      // Both sides share every field but the price, so a blocked field is the amount or the currency.
      const priceChanges = classification.blocked.length > 0;
      if (priceChanges && status !== "draft") {
        throw new CompetitionError(
          "competition_fee_locked_after_publish",
          409,
          PUBLISH_LOCK_REASONS.feeAmount,
          { fields: classification.blocked },
        );
      }
      if (priceChanges) {
        await assertDraftPriceMayChange(competitionId, classification.blocked, tx);
      }
      const announcedFields = status === "draft" ? [] : classification.notify;

      const isCharging = feeAmount > 0;

      if (!isCharging) {
        // Clearing a fee needs none of the gates below. They exist to stop money being taken; none
        // of them has anything to say about stopping.
        await writeFee(competitionId, null, null, input.paymentWindowDays, status, tx);
        if (status === "published" && announcedFields.length > 0) {
          await recordCompetitionWideEditNotices(tx, competitionId, announcedFields);
        }
        return;
      }

      if (await hostedCompetitionHoldsCabang(tx, competitionId)) {
        throw new CompetitionError(
          "competition_field_owned_by_category",
          409,
          CATEGORY_OWNED_FIELD_MESSAGE,
          { fields: ["feeAmount"] },
        );
      }

      const currency = input.feeCurrency;

      if (currency === null || !isSupportedCurrency(currency)) {
        throw new CompetitionError(
          "competition_invalid_value",
          400,
          "Mata uang wajib diisi dan harus didukung ketika biaya pendaftaran lebih dari nol",
          { fields: ["feeCurrency"] },
        );
      }

      const rule = await requireInstitutionCanCharge(competition.institutionId, tx, now);

      if (input.feeDisclosureAcknowledged !== true) {
        throw new CompetitionError(
          "competition_fee_disclosure_required",
          422,
          "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar",
          { fields: ["feeDisclosureAcknowledged"] },
        );
      }

      // The acknowledgement and the price land together or not at all. An acknowledgement recorded
      // against a fee that was never written would evidence consent to a bill nobody incurred, and a
      // price written without one is the evidence gap this whole gate exists to close.
      await tx.insert(financeFeeDisclosureAcknowledgements).values({
        competitionId,
        institutionId: competition.institutionId,
        acknowledgedByUserId: actorUserId,
        acknowledgedByRole: membershipRole,
        // No page sends this acknowledgement today, so there is no language to name.
        acknowledgedLanguage: null,
        feeRuleId: rule.id,
        feeBasisPoints: rule.basisPoints,
        feeFlatAmount: rule.flatAmount,
        feeAmount,
        feeCurrency: currency,
      });

      await writeFee(competitionId, feeAmount, currency, input.paymentWindowDays, status, tx);

      if (status === "published" && announcedFields.length > 0) {
        await recordCompetitionWideEditNotices(tx, competitionId, announcedFields);
      }
    };

    await saveUnlessColleagueChangedPart(tx, windowSave, async () => {
      await applyFeeChange();
      return { result: undefined, changedThePart: movesPaymentWindow };
    });
  });
};

// THE WINDOW-ONLY WRITE PATH. An owner or staff member may move the payment window of a fee that
// was already turned on (DEC-0337: an owner or staff member turns a fee on, each with a recorded
// consent). It writes no consent row and no price, so the consent on file still matches the stored
// fee, and it has none of the charging gates, because it cannot turn money on. It holds the
// participation lock so the fee it found on cannot be turned off under it, and it asks the edit
// matrix only which fields to announce, because the matrix never blocks a window change.
export const setCompetitionPaymentWindow = async (
  actorUserId: string,
  competitionId: string,
  paymentWindowDays: number,
  db: Database = getDb(),
  seenEditedAt?: string | null,
): Promise<void> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);

  if (!isValidPaymentWindowDays(paymentWindowDays)) {
    throw new CompetitionError(
      "competition_invalid_value",
      400,
      "Batas waktu pembayaran tidak valid",
      { fields: ["paymentWindowDays"] },
    );
  }

  const windowSave = paymentWindowSaveOf(actorUserId, competitionId, seenEditedAt);

  await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    await saveUnlessColleagueChangedPart(tx, windowSave, async () => {
      await assertNoPendingHostCheck(tx, competitionId);
      await assertCompetitionNotFrozen(tx, competitionId, competitionFrozenError);
      await assertPublishedHostedHasContact(tx, competition);

      const paidCabang = await listPaidHostedCategories(tx, competitionId);
      if (paidCabang.length === 0) {
        throw new CompetitionError(
          "competition_fee_not_enabled",
          409,
          "Biaya pendaftaran belum aktif. Aktifkan dulu biayanya di bagian biaya pendaftaran.",
          { fields: ["paymentWindowDays"] },
        );
      }
      const pricing = await loadCompetitionPricing(competitionId, tx);
      const nextPricing: CompetitionPricing = { ...pricing, paymentWindowDays };

      const snapshot = await loadEditClassificationSnapshot(
        competitionId,
        competition.dateCheckRequiredAt,
        tx,
      );
      const classification = classifyCompetitionEdit(
        toClassifiable(competition, pricing),
        toClassifiable(competition, nextPricing),
        snapshot,
      );

      await writePaymentWindow(competitionId, paymentWindowDays, tx);

      if (competition.status === "published" && classification.notify.length > 0) {
        await recordCompetitionWideEditNotices(tx, competitionId, classification.notify);
      }
      const changedThePart = paymentWindowDays !== pricing.paymentWindowDays;
      return { result: undefined, changedThePart };
    });
  });
};

/**
 * The competition's status, read inside the price change's transaction after the participation
 * lock, so it is the status a registration taking the same lock also sees.
 */
const loadCompetitionStatus = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionStatus> => {
  const [row] = await db
    .select({ status: competitions.status })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  return row.status;
};

/**
 * Classifies a price change with the classifier the ordinary edit path uses. Its blocked list names
 * the amount or the currency when either changed.
 */
const classifyPricingChange = async (
  competition: CompetitionRow,
  pricing: CompetitionPricing,
  nextPricing: CompetitionPricing,
  db: Database,
): Promise<EditClassification> => {
  const snapshot = await loadEditClassificationSnapshot(
    competition.id,
    competition.dateCheckRequiredAt,
    db,
  );
  return classifyCompetitionEdit(
    toClassifiable(competition, pricing),
    toClassifiable(competition, nextPricing),
    snapshot,
  );
};

/**
 * Refuses a new price on a draft that still holds a non-cancelled registration, which would owe a
 * price it never agreed to.
 */
const assertDraftPriceMayChange = async (
  competitionId: string,
  changedFields: string[],
  db: Database,
): Promise<void> => {
  if (await hasActiveRegistrationsForCompetition(competitionId, db)) {
    throw new CompetitionError(
      "competition_fee_blocked_active_registrations",
      409,
      DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
      { fields: changedFields },
    );
  }
};

// Writes the price only onto the status it was judged under, so a publish that commits after the
// status read matches no row and the change is refused instead of landing on a published row.
const writeFee = async (
  competitionId: string,
  feeAmount: number | null,
  feeCurrency: string | null,
  paymentWindowDays: number | undefined,
  judgedStatus: CompetitionStatus,
  db: Database,
): Promise<void> => {
  const [row] = await db
    .update(competitions)
    .set({
      feeAmount,
      feeCurrency,
      ...(paymentWindowDays === undefined ? {} : { paymentWindowDays }),
      updatedAt: sql`now()`,
    })
    .where(and(eq(competitions.id, competitionId), eq(competitions.status, judgedStatus)))
    .returning({ id: competitions.id });

  if (!row) {
    throw new CompetitionError(
      "competition_changed_during_edit",
      409,
      COMPETITION_CHANGED_DURING_EDIT_REASON,
    );
  }
};

const writePaymentWindow = async (
  competitionId: string,
  paymentWindowDays: number,
  db: Database,
): Promise<void> => {
  const [row] = await db
    .update(competitions)
    .set({ paymentWindowDays, updatedAt: sql`now()` })
    .where(eq(competitions.id, competitionId))
    .returning({ id: competitions.id });

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }
};
