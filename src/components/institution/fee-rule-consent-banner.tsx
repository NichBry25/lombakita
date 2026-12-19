"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Feedback } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";

export type FeeConsentBannerView = {
  feeRuleId: string;
  phase: "scheduled" | "in_force";
  startDateText: string;
  currentTermsText: string | null;
  newTermsText: string;
  institutionName: string;
};

const CONSENT_SAVED_MESSAGE = "Biaya baru disetujui.";
const CONSENT_FAILED_MESSAGE = "Persetujuan gagal disimpan. Coba lagi.";
const NETWORK_FAILED_MESSAGE = "Terjadi kesalahan jaringan.";
const STALE_CONSENT_CODE = "fee_rule_consent_stale";

const leadOf = (view: FeeConsentBannerView): string =>
  view.phase === "scheduled"
    ? `Biaya layanan Lombakita berubah mulai ${view.startDateText}`
    : `Pendaftaran berbayar dijeda sejak ${view.startDateText} sampai biaya baru disetujui.`;

const bodyOf = (view: FeeConsentBannerView): string => {
  const scope = `Persetujuan berlaku untuk semua lomba ${view.institutionName}.`;
  const newTerms = `Biaya baru ${view.newTermsText}.`;

  if (view.phase === "scheduled") {
    const currentTerms =
      view.currentTermsText === null ? "" : `Biaya saat ini ${view.currentTermsText}. `;
    return `${currentTerms}${newTerms} Setujui sebelum ${view.startDateText} agar pendaftaran berbayar tetap dibuka. ${scope}`;
  }

  const previousTerms =
    view.currentTermsText === null ? "" : `Biaya sebelumnya ${view.currentTermsText}. `;
  return `${previousTerms}${newTerms} Pembayaran yang sudah masuk tidak berubah. Tim yang belum mengirim pendaftaran juga menunggu persetujuan ini. ${scope}`;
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

const refusalMessageOf = (refusal: Refusal): string => {
  const serverWords =
    refusal.code === STALE_CONSENT_CODE && refusal.message !== null
      ? refusal.message
      : CONSENT_FAILED_MESSAGE;
  return resolveSessionMismatchMessage(refusal.code, serverWords);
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
        addToast({ type: "error", message: refusalMessageOf(refusal) });
        return;
      }

      addToast({ type: "success", message: CONSENT_SAVED_MESSAGE });
      router.refresh();
    } catch {
      addToast({ type: "error", message: NETWORK_FAILED_MESSAGE });
    } finally {
      setPending(false);
    }
  };

  return (
    <Feedback
      tone="warning"
      lead={leadOf(view)}
      action={
        <Button type="button" loading={pending} onClick={() => void giveConsent()}>
          Setujui biaya baru
        </Button>
      }
    >
      <p>{bodyOf(view)}</p>
    </Feedback>
  );
}
