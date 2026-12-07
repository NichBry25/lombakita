import { COMPETITION_CHANGED_DURING_EDIT_REASON } from "@/lib/competitions/publish-locks";
import { CompetitionError } from "@/server/competitions/competition-core";
import type { InstitutionMembershipRole } from "@/server/db/schema";

type WaveAmountTerms = { categoryId: string; wavePosition: number; amount: number };

// endsOn is a WIB calendar date (YYYY-MM-DD), or null for the wave that holds until the close.
type ShownFeeWave = WaveAmountTerms & { endsOn: string | null };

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
  consentedByRole: InstitutionMembershipRole;
  consentedAt: Date;
};

// What a publish press carries about the fee. shownFeeTerms is what the screen of the account that
// pressed showed, and carriedConsent is what that account agreed to at an earlier press that opened
// a host check.
export type PaidPublishOptions = {
  feeDisclosureAcknowledged?: boolean;
  shownFeeTerms?: ShownFeeTerms;
  carriedConsent?: CarriedFeeConsent[];
};

type RuleInForce = { id: string; basisPoints: number; flatAmount: number };

const waveAmountKeyOf = (wave: WaveAmountTerms): string =>
  `${wave.categoryId}:${wave.wavePosition}:${wave.amount}`;

const waveKeyOf = (wave: ShownFeeWave): string => `${waveAmountKeyOf(wave)}:${wave.endsOn}`;

const sameWaveSets = <Wave extends WaveAmountTerms>(
  left: readonly Wave[],
  right: readonly Wave[],
  keyOf: (wave: Wave) => string,
): boolean => {
  if (left.length !== right.length) return false;
  const leftKeys = new Set(left.map(keyOf));
  const rightKeys = new Set(right.map(keyOf));
  if (leftKeys.size !== left.length || rightKeys.size !== right.length) return false;
  return left.every((wave) => rightKeys.has(keyOf(wave)));
};

export const shownFeeTermsEqualStored = (
  shown: ShownFeeTerms,
  rule: Pick<RuleInForce, "id">,
  storedWaves: readonly StoredFeeWave[],
): boolean => {
  if (shown.feeRuleId !== rule.id) return false;
  return sameWaveSets(shown.waves, storedWaves, waveKeyOf);
};

export const carriedConsentEqualsStored = (
  carried: readonly CarriedFeeConsent[],
  rule: RuleInForce,
  storedWaves: readonly StoredFeeWave[],
): boolean => {
  const sameTerms = carried.every(
    (row) =>
      row.feeRuleId === rule.id &&
      row.feeBasisPoints === rule.basisPoints &&
      row.feeFlatAmount === rule.flatAmount,
  );
  if (!sameTerms) return false;
  // The carried consent binds the amounts only: host_check_fee_consents has no end date column.
  const carriedWaves = carried.map((row) => ({
    categoryId: row.categoryId,
    wavePosition: row.wavePosition,
    amount: row.feeAmount,
  }));
  return sameWaveSets<WaveAmountTerms>(carriedWaves, storedWaves, waveAmountKeyOf);
};

const feeTermsChangedError = (): CompetitionError =>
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
  if (shownFeeTermsEqualStored(shown, rule, storedWaves)) return;
  throw feeTermsChangedError();
};

export const assertCarriedConsentEqualsStored = (
  carried: readonly CarriedFeeConsent[],
  rule: RuleInForce,
  storedWaves: readonly StoredFeeWave[],
): void => {
  if (carriedConsentEqualsStored(carried, rule, storedWaves)) return;
  throw feeTermsChangedError();
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isWaveEndDate = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && CALENDAR_DATE_PATTERN.test(value));

const toShownFeeWave = (raw: unknown): ShownFeeWave | null => {
  if (!isPlainObject(raw)) return null;
  const { categoryId, wavePosition, amount, endsOn } = raw;
  if (typeof categoryId !== "string" || categoryId === "") return null;
  if (!Number.isInteger(wavePosition)) return null;
  if (!Number.isInteger(amount)) return null;
  if (!isWaveEndDate(endsOn)) return null;
  return { categoryId, wavePosition: wavePosition as number, amount: amount as number, endsOn };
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
