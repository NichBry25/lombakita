import type { FeeRuleListEntry } from "@/server/finance/fee-rule-service";

export type ActiveFeeRules = {
  global: FeeRuleListEntry | null;
  institutions: FeeRuleListEntry[];
};

const isInForce = (rule: FeeRuleListEntry, at: Date): boolean => {
  const hasStarted = rule.effectiveFrom.getTime() <= at.getTime();
  const hasNotEnded = rule.effectiveTo === null || rule.effectiveTo.getTime() > at.getTime();

  return hasStarted && hasNotEnded;
};

// Same order the fee rule resolver uses inside one scope: latest start, then latest created, then
// larger id.
const isStrongerWithinScope = (candidate: FeeRuleListEntry, current: FeeRuleListEntry): boolean => {
  const startDifference = candidate.effectiveFrom.getTime() - current.effectiveFrom.getTime();
  if (startDifference !== 0) return startDifference > 0;

  const createdDifference = candidate.createdAt.getTime() - current.createdAt.getTime();
  if (createdDifference !== 0) return createdDifference > 0;

  return candidate.id > current.id;
};

const scopeKeyOf = (rule: FeeRuleListEntry): string | null =>
  rule.institutionId === null ? null : (rule.institutionSlug ?? rule.institutionId);

export const selectActiveFeeRules = (rules: FeeRuleListEntry[], at: Date): ActiveFeeRules => {
  const winnerByScope = new Map<string | null, FeeRuleListEntry>();

  for (const rule of rules) {
    if (!isInForce(rule, at)) continue;

    const scopeKey = scopeKeyOf(rule);
    const current = winnerByScope.get(scopeKey);
    if (current === undefined || isStrongerWithinScope(rule, current)) {
      winnerByScope.set(scopeKey, rule);
    }
  }

  const global = winnerByScope.get(null) ?? null;
  winnerByScope.delete(null);

  const institutions = [...winnerByScope.values()].sort((a, b) => {
    const slugA = scopeKeyOf(a) ?? "";
    const slugB = scopeKeyOf(b) ?? "";
    if (slugA === slugB) return 0;
    return slugA < slugB ? -1 : 1;
  });

  return { global, institutions };
};
