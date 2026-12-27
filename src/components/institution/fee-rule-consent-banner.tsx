"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Feedback } from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { useToast } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { SERVICE_FEE_WORDS, type ServiceFeeWords } from "@/lib/language/words/service-fee-words";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";

export type FeeConsentBannerView = {
  feeRuleId: string;
  phase: "scheduled" | "in_force";
  startDateText: string;
  currentTermsText: string | null;
  newTermsText: string;
  institutionName: string;
};

const STALE_CONSENT_CODE = "fee_rule_consent_stale";

type BannerWords = ServiceFeeWords["banner"];

const leadOf = (view: FeeConsentBannerView, words: BannerWords): string =>
  view.phase === "scheduled"
    ? words.changesFrom(view.startDateText)
    : words.pausedSince(view.startDateText);

const bodyOf = (view: FeeConsentBannerView, words: BannerWords): string => {
  const scope = words.scope(view.institutionName);
  const newTerms = words.newTerms(view.newTermsText);

  if (view.phase === "scheduled") {
    const currentTerms =
      view.currentTermsText === null ? "" : `${words.currentTerms(view.currentTermsText)} `;
    return `${currentTerms}${newTerms} ${words.approveBefore(view.startDateText)} ${scope}`;
  }

  const previousTerms =
    view.currentTermsText === null ? "" : `${words.previousTerms(view.currentTermsText)} `;
  return `${previousTerms}${newTerms} ${words.receivedUnchanged} ${scope}`;
};

type Refusal = { code: string | null; message: string | null };

const readRefusal = async (response: Response): Promise<Refusal> => {
  const body: unknown = await response.json().catch(() => null);
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return {
    code: typeof error?.code === "string" ? error.code : null,
    message: typeof error?.message === "string" ? error.message : null,
  };
};

const refusalMessageOf = (refusal: Refusal, words: BannerWords, language: AppLanguage): string => {
  const serverWords =
    refusal.code === STALE_CONSENT_CODE && refusal.message !== null
      ? refusal.message
      : words.notApproved;
  return resolveSessionMismatchMessage(refusal.code, serverWords, language);
};

export function FeeRuleConsentBanner({
  view,
  competitionId,
  expectedUserId,
}: {
  view: FeeConsentBannerView;
  competitionId: string;
  expectedUserId: string;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const words = useWords(SERVICE_FEE_WORDS).banner;
  const language = useLanguage();
  const [pending, setPending] = useState(false);

  const giveConsent = async () => {
    setPending(true);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${encodeURIComponent(competitionId)}/fee-rule-consent`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ feeRuleId: view.feeRuleId }),
        },
      );

      if (!response.ok) {
        const refusal = await readRefusal(response);
        addToast({ type: "error", message: refusalMessageOf(refusal, words, language) });
        return;
      }

      addToast({ type: "success", message: words.approved });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.networkFailed });
    } finally {
      setPending(false);
    }
  };

  return (
    <Feedback
      tone="warning"
      lead={leadOf(view, words)}
      action={
        <Button type="button" loading={pending} onClick={() => void giveConsent()}>
          {words.approveButton}
        </Button>
      }
    >
      <p>{bodyOf(view, words)}</p>
    </Feedback>
  );
}
