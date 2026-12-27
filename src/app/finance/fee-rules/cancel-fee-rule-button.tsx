"use client";

import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import type { FeeRuleErrorDetails } from "@/server/finance/fee-rule-service";

type CancelErrorBody = {
  error?: { code?: string; message?: string; details?: FeeRuleErrorDetails };
};

type ExposedRule = NonNullable<FeeRuleErrorDetails["exposedRule"]>;

const exposedRuleMessageOf = (exposedRule: ExposedRule, language: AppLanguage): string => {
  const words = wordsIn(FEE_RULE_WORDS, language).cancel;
  const terms = describeFeeTerms(exposedRule.terms, language);
  const start = formatFeeRuleStart(exposedRule.effectiveFrom, language);

  return words.exposesRule({ scope: exposedRule.scope, terms, start });
};

const isKeyOf = <Words extends object>(
  words: Words,
  key: string,
): key is Extract<keyof Words, string> => Object.hasOwn(words, key);

const refusalMessageOf = (body: CancelErrorBody | null, language: AppLanguage): string => {
  const words = wordsIn(FEE_RULE_WORDS, language);
  const code = body?.error?.code;
  const exposedRule = body?.error?.details?.exposedRule;

  if (code === undefined) return words.cancel.fallback;
  if (exposedRule) return exposedRuleMessageOf(exposedRule, language);
  if (isKeyOf(words.cancel.refusals, code)) {
    return words.cancel.refusals[code](body?.error?.message || words.cancel.fallback);
  }
  const operatorRefusals: Partial<Record<string, string>> = words.form.operatorRefusals;
  return operatorRefusals[code] ?? words.cancel.fallback;
};

export function CancelFeeRuleButton({ ruleId }: { ruleId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = wordsIn(FEE_RULE_WORDS, language).cancel;

  const cancelRule = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`/api/finance-ops/fee-rules/${encodeURIComponent(ruleId)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CancelErrorBody | null;
        return { ok: false, message: refusalMessageOf(body, language) };
      }

      addToast({ type: "success", message: words.cancelled });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.networkFailed };
    }
  };

  const openConfirm = () => {
    openModal({
      title: words.title,
      alert: true,
      body: <p>{words.consequence}</p>,
      actions: [
        { label: words.goBack },
        { label: words.button, variant: "primary", tone: "danger", onClick: cancelRule },
      ],
    });
  };

  return (
    <Button variant="link" size="sm" className="danger-link" onClick={openConfirm}>
      {words.button}
    </Button>
  );
}
