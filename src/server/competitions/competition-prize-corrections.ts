import type { CompetitionPrizeInput } from "@/server/competitions/competition-prizes-core";

export type StoredPrizeForCorrection = {
  id: string;
  rankLabel: string | null;
  title: string;
  description: string | null;
  cashAmount: string | null;
  isCertificate: boolean;
};

export type PrizeCorrectionPlan = {
  updates: Array<{ id: string; title: string; cashAmount: string | null }>;
  additions: CompetitionPrizeInput[];
};

const numberOfCash = (cashAmount: string | null): number | null =>
  cashAmount === null ? null : Number(cashAmount);

// Cash amounts are numeric strings of different widths ("99.00", "100.00"), so they are compared as
// numbers. A prize with no amount may take one, and an amount never goes down or away.
const isCashCorrection = (stored: string | null, requested: string | null): boolean => {
  if (stored === null) return true;
  if (requested === null) return false;
  return Number(requested) >= Number(stored);
};

const keepsFixedFields = (
  stored: StoredPrizeForCorrection,
  requested: CompetitionPrizeInput,
): boolean =>
  stored.rankLabel === requested.rankLabel &&
  stored.description === requested.description &&
  stored.isCertificate === requested.isCertificate;

/**
 * Plans a save of a published cabang's prizes: every stored prize is carried by id and keeps its
 * rank label, description and certificate flag, its amount may only rise, and its title may be
 * corrected. An entry with no id is an addition. Returns null when the request asks for anything else.
 */
export const planPrizeCorrections = (
  stored: readonly StoredPrizeForCorrection[],
  requested: readonly CompetitionPrizeInput[],
): PrizeCorrectionPlan | null => {
  const storedById = new Map(stored.map((prize) => [prize.id, prize]));
  const carriedIds = new Set<string>();
  const updates: PrizeCorrectionPlan["updates"] = [];
  const additions: CompetitionPrizeInput[] = [];

  for (const entry of requested) {
    if (entry.id === undefined) {
      additions.push(entry);
      continue;
    }
    const storedPrize = storedById.get(entry.id);
    if (storedPrize === undefined) return null;
    if (carriedIds.has(entry.id)) return null;
    carriedIds.add(entry.id);
    if (!keepsFixedFields(storedPrize, entry)) return null;
    if (!isCashCorrection(storedPrize.cashAmount, entry.cashAmount)) return null;

    const cashChanged = numberOfCash(storedPrize.cashAmount) !== numberOfCash(entry.cashAmount);
    if (storedPrize.title !== entry.title || cashChanged) {
      updates.push({ id: entry.id, title: entry.title, cashAmount: entry.cashAmount });
    }
  }

  if (carriedIds.size !== stored.length) return null;
  return { updates, additions };
};
