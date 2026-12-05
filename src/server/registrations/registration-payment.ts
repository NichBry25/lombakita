import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/registration-payment");

import { eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { getDb, type Database } from "@/server/db/client";
import { competitions } from "@/server/db/schema";
import { isPaidCompetition } from "@/lib/competitions/paid-competition";
import { resolvePaymentDueAt } from "@/lib/finance/payment-window";
import { loadCabangWavePriceAt } from "@/server/competitions/cabang-wave-price";
import { CompetitionError } from "@/server/competitions/competition-core";
import { loadEntryCabang } from "@/server/competitions/hosted-cabang-store";
import { createPayment, PaymentError } from "@/server/finance/payment-service";
import { PaymentInstructionsError } from "@/server/institutions/payment-instructions-service";
import { RegistrationPaymentError } from "@/server/registrations/registration-payment-core";

// WHERE A REGISTRATION ACQUIRES ITS DEBT.
//
// One implementation, called by BOTH the individual and the team registration paths. Two copies of
// "work out what this costs and record it" is how one mode ends up charging and the other silently
// not, and the mode that silently does not charge produces registrations the organiser believes
// are paid for.
//
// CALLED INSIDE THE REGISTRATION'S OWN TRANSACTION, always. A paid registration without its payment
// is unreachable because the two are written together or neither is: the registration insert and
// this call share one transaction, so a refusal here takes the registration down with it. That is
// the intended behaviour and not a rough edge. A candidate holding a registration for a
// competition that could not price them is worse than a candidate who was told to try later.
//
// A TEAM PAYS ONCE. The caller passes the captain's registration id and nothing else; the payment
// anchors there, and the payment-group predicates resolve the other members' rows back to it. This
// function has no notion of team versus individual, deliberately. That distinction lives in which
// registration id the caller hands it.

/** Everything the pricing decision needs: the competition's institution and payment window, and the price and close the registration is held to. */
export type RegistrationPricingSnapshot = {
  id: string;
  institutionId: string;
  feeAmount: number | null;
  feeCurrency: string | null;
  paymentWindowDays: number;
  registrationEndAt: Date | null;
};

const loadCompetitionPricing = async (
  competitionId: string,
  db: Database,
): Promise<RegistrationPricingSnapshot | null> => {
  const [row] = await db
    .select({
      id: competitions.id,
      institutionId: competitions.institutionId,
      feeAmount: competitions.feeAmount,
      feeCurrency: competitions.feeCurrency,
      paymentWindowDays: competitions.paymentWindowDays,
      registrationEndAt: competitions.registrationEndAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  return row ?? null;
};

const loadCabangPricing = async (
  competitionId: string,
  categoryId: string,
  at: Date,
  db: Database,
): Promise<RegistrationPricingSnapshot | null> => {
  const [competition] = await db
    .select({
      id: competitions.id,
      institutionId: competitions.institutionId,
      paymentWindowDays: competitions.paymentWindowDays,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!competition) return null;

  const cabang = await loadEntryCabang(db, competitionId, categoryId);
  if (!cabang) return null;

  const feeAmount = await loadCabangWavePriceAt(db, competitionId, categoryId, at);
  return {
    ...competition,
    feeAmount,
    feeCurrency: feeAmount === null ? null : "IDR",
    registrationEndAt: cabang.registrationEndAt,
  };
};

/**
 * The pricing fields of one registration, read as their own query rather than taken from a caller's
 * projection: a money decision made from a projection that excludes the fee columns reads every
 * competition as free.
 *
 * A registration in a cabang is priced at the cabang's fee wave in force on the WIB date of `at`,
 * in IDR, and its deadline is clamped at the cabang's close. A registration with no cabang reads
 * the competition's fee and close.
 */
export const loadRegistrationPricing = async (
  competitionId: string,
  categoryId: string | null,
  at: Date,
  db: Database = getDb(),
): Promise<RegistrationPricingSnapshot | null> => {
  if (categoryId === null) return loadCompetitionPricing(competitionId, db);
  return loadCabangPricing(competitionId, categoryId, at, db);
};

// The codes of the three refusals that mean the organiser is not ready to take money yet. Any other
// failure is a platform fault, so it surfaces as the unexpected error it is.
const organiserRefusalCodeOf = (error: unknown): string | null => {
  if (error instanceof CompetitionError && error.code === "competition_institution_not_verified") {
    return error.code;
  }
  if (error instanceof PaymentInstructionsError && error.code === "payment_instructions_missing") {
    return error.code;
  }
  if (error instanceof PaymentError && error.code === "payment_fee_rule_not_found") {
    return error.code;
  }
  return null;
};

/**
 * Records the payment a new registration owes, or does nothing when its price is free.
 *
 * FREE COMPETITIONS GET NO PAYMENT ROW AT ALL. Not a zero-gross row, none. A free registration has
 * no debt, no deadline and no instructions to snapshot, and recording one would put a row in the
 * ledger that every "has this been paid" question then has to learn to ignore.
 *
 * The deadline is resolved HERE, at the moment of registration, and clamped to the registration
 * close of the registration's cabang, or of the competition for a registration with no cabang.
 * It is snapshotted onto the payment, so an organiser who later shortens the window does not move a
 * deadline this candidate was already given. The one later change is the lift of a freeze, which
 * moves a running deadline later by the length of the freeze (payment-deadline-extension.ts).
 *
 * The three refusals that mean the organiser cannot take money (the institution is unverified, it
 * has published no account, no fee rule is in force) collapse to ONE candidate-facing code. All
 * three mean the same thing to the person registering: this organiser cannot take payment right
 * now, and none of it is the candidate's to fix. Distinguishing them here would leak the
 * organiser's verification state and its billing configuration to anyone who clicks register.
 */
export const createRegistrationPayment = async (
  pricing: RegistrationPricingSnapshot,
  registrationId: string,
  payerUserId: string,
  at: Date,
  db: Database,
): Promise<void> => {
  if (!isPaidCompetition(pricing.feeAmount)) return;

  if (pricing.feeCurrency === null) {
    // A priced registration always carries a currency: the competition's CHECK holds it for a registration with no cabang, and loadRegistrationPricing sets IDR for one in a cabang.
    throw new Error("A priced competition has no currency, which its CHECK forbids");
  }

  const dueAt = resolvePaymentDueAt(at, pricing.paymentWindowDays, pricing.registrationEndAt);

  try {
    await createPayment(
      {
        payerUserId,
        receivingInstitutionId: pricing.institutionId,
        origin: "manual_transfer",
        subject: { type: "competition_registration", competitionRegistrationId: registrationId },
        grossAmount: pricing.feeAmount ?? 0,
        currency: pricing.feeCurrency,
        pricedAt: at,
        dueAt,
      },
      db,
    );
  } catch (error) {
    const refusalCode = organiserRefusalCodeOf(error);
    if (refusalCode === null) throw error;
    // The candidate sees one code; operators see which of the three it was.
    logger.warn("registration.payment_unavailable", {
      institutionId: pricing.institutionId,
      reason: refusalCode,
    });
    throw new RegistrationPaymentError(
      "registration_payment_unavailable",
      "Kompetisi ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
      error,
    );
  }
};
