import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/fee-rule-change-fanout");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type FeeRuleChangeFanoutPayload } from "@/server/async/contracts";
import { enqueueFeeRuleChangeNotice } from "@/server/async/enqueue";
import { getDb } from "@/server/db/client";
import { financeFeeRules } from "@/server/db/schema";
import { listInstitutionsAskedByRule } from "@/server/finance/fee-rule-audience";

export type FeeRuleChangeFanoutJob = Job<
  FeeRuleChangeFanoutPayload,
  void,
  typeof ASYNC_JOB_NAMES.feeRuleChangeFanout
>;

const logSkipped = (feeRuleId: string, reason: "rule_not_found" | "rule_does_not_ask"): void => {
  logger.warn("fee_rule_change.fanout_skipped", { feeRuleId, reason });
};

// Queues one notice for every institution the saved rule asks. A failed enqueue throws so BullMQ
// retries the whole fanout, and the per-institution key of the notice keeps anyone from being told
// twice. A cancelled rule asks nobody, so it queues nothing.
export const processFeeRuleChangeFanoutJob = async (job: FeeRuleChangeFanoutJob): Promise<void> => {
  const { feeRuleId } = job.data;

  const [rule] = await getDb()
    .select()
    .from(financeFeeRules)
    .where(eq(financeFeeRules.id, feeRuleId))
    .limit(1);

  if (!rule) {
    logSkipped(feeRuleId, "rule_not_found");
    return;
  }

  if (!rule.asksConsent) {
    logSkipped(feeRuleId, "rule_does_not_ask");
    return;
  }

  const institutionIds = await listInstitutionsAskedByRule(rule);

  for (const institutionId of institutionIds) {
    await enqueueFeeRuleChangeNotice({ feeRuleId, institutionId, kind: "scheduled" });
  }
};
