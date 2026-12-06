import { COMPETITION_CHANGED_DURING_EDIT_REASON } from "@/lib/competitions/publish-locks";
import { CompetitionError } from "@/server/competitions/competition-core";

export type ShownFeeWave = { categoryId: string; wavePosition: number; amount: number };

export type ShownFeeTerms = { feeRuleId: string; waves: ShownFeeWave[] };

export type StoredFeeWave = ShownFeeWave;

// One host_check_fee_consents row as the publish reads it back.
export type CarriedFeeConsent = {
  feeRuleId: string;
  feeBasisPoints: number;
  feeFlatAmount: number;
  categoryId: string;
  wavePosition: number;
  feeAmount: number;
  consentedByUserId: string;
  consentedAt: Date;
};

// What a publish press carries about the fee. shownFeeTerms is what the owner's screen showed, and
// carriedConsent is what the owner agreed to at an earlier press that opened a host check.
export type PaidPublishOptions = {
  feeDisclosureAcknowledged?: boolean;
  shownFeeTerms?: ShownFeeTerms;
  carriedConsent?: CarriedFeeConsent[];
};

type RuleInForce = { id: string; basisPoints: number; flatAmount: number };

export type ShownTermsComparison = "equal" | "different";

const waveKeyOf = (wave: ShownFeeWave): string =>
  `${wave.categoryId}:${wave.wavePosition}:${wave.amount}`;

const sameWaveSets = (left: readonly ShownFeeWave[], right: readonly ShownFeeWave[]): boolean => {
  if (left.length !== right.length) return false;
  const leftKeys = new Set(left.map(waveKeyOf));
  const rightKeys = new Set(right.map(waveKeyOf));
  if (leftKeys.size !== left.length || rightKeys.size !== right.length) return false;
  return left.every((wave) => rightKeys.has(waveKeyOf(wave)));
};

export const compareShownFeeTerms = (
  shown: ShownFeeTerms,
  rule: Pick<RuleInForce, "id">,
  storedWaves: readonly StoredFeeWave[],
): ShownTermsComparison => {
  if (shown.feeRuleId !== rule.id) return "different";
  return sameWaveSets(shown.waves, storedWaves) ? "equal" : "different";
};

export const compareCarriedConsent = (
  carried: readonly CarriedFeeConsent[],
  rule: RuleInForce,
  storedWaves: readonly StoredFeeWave[],
): ShownTermsComparison => {
  const sameTerms = carried.every(
    (row) =>
      row.feeRuleId === rule.id &&
      row.feeBasisPoints === rule.basisPoints &&
      row.feeFlatAmount === rule.flatAmount,
  );
  if (!sameTerms) return "different";
  const carriedWaves = carried.map((row) => ({
    categoryId: row.categoryId,
    wavePosition: row.wavePosition,
    amount: row.feeAmount,
  }));
  return sameWaveSets(carriedWaves, storedWaves) ? "equal" : "different";
};

export const feeTermsChangedError = (): CompetitionError =>
  new CompetitionError(
    "competition_changed_during_edit",
    409,
    COMPETITION_CHANGED_DURING_EDIT_REASON,
  );

// A missing shown set is a difference, so a press that carries no terms never writes a consent.
export const assertShownFeeTermsEqualStored = (
  shown: ShownFeeTerms | undefined,
  rule: Pick<RuleInForce, "id">,
  storedWaves: readonly StoredFeeWave[],
): void => {
  if (shown === undefined) throw feeTermsChangedError();
  if (compareShownFeeTerms(shown, rule, storedWaves) === "equal") return;
  throw feeTermsChangedError();
};

export const assertCarriedConsentEqualsStored = (
  carried: readonly CarriedFeeConsent[],
  rule: RuleInForce,
  storedWaves: readonly StoredFeeWave[],
): void => {
  if (compareCarriedConsent(carried, rule, storedWaves) === "equal") return;
  throw feeTermsChangedError();
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toShownFeeWave = (raw: unknown): ShownFeeWave | null => {
  if (!isPlainObject(raw)) return null;
  const { categoryId, wavePosition, amount } = raw;
  if (typeof categoryId !== "string" || categoryId === "") return null;
  if (!Number.isInteger(wavePosition)) return null;
  if (!Number.isInteger(amount)) return null;
  return { categoryId, wavePosition: wavePosition as number, amount: amount as number };
};

// Null means the value is not a list of well-formed waves.
export const parseShownFeeWaves = (value: unknown): ShownFeeWave[] | null => {
  if (!Array.isArray(value)) return null;
  const waves: ShownFeeWave[] = [];
  for (const raw of value) {
    const wave = toShownFeeWave(raw);
    if (wave === null) return null;
    waves.push(wave);
  }
  return waves;
};
