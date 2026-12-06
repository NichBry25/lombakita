"use client";

import { useEffect, useState } from "react";
import { CheckboxField, Feedback, FormLabelText, Panel, Skeleton } from "@/components/ui";
import { describePartLoadFailure } from "@/components/institution/competition-editor-parts";
import { computePlatformFee, type FeeComputation, type FeeRuleTerms } from "@/lib/finance/fee";
import { formatRupiah } from "@/lib/finance/payment-display";

type FeeRule = {
  basisPoints: number;
  flatAmount: number;
  currency: string;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
};

type FeeLoadOutcome = { failed: true } | { failed: false; feeRule: FeeRule | null };

type PaidCabang = { id: string; title: string; firstWaveAmount: number };

const CURRENCY = "IDR";

const NO_FEE_RULE_MESSAGE =
  "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.";

export const FEE_CONSENT_REQUIRED_REASON =
  "Setujui rincian biaya layanan Lombakita sebelum menerbitkan lomba berbayar.";

const toFeeRuleTerms = (feeRule: FeeRule): FeeRuleTerms => ({
  basisPoints: feeRule.basisPoints,
  flatAmount: feeRule.flatAmount,
  minimumFeeAmount: feeRule.minimumFeeAmount,
  maximumFeeAmount: feeRule.maximumFeeAmount,
  currency: feeRule.currency as FeeRuleTerms["currency"],
});

function FeeBreakdownPanel({ preview }: { preview: FeeComputation }) {
  return (
    <Panel className="stack-sm">
      <FormLabelText as="p">Rincian per pendaftaran</FormLabelText>
      <dl className="detail-grid">
        <div>
          <dt>Dibayar peserta</dt>
          <dd className="data-text">{formatRupiah(preview.grossAmount, CURRENCY)}</dd>
        </div>
        <div>
          <dt>Biaya layanan Lombakita</dt>
          <dd className="data-text">{formatRupiah(preview.platformFeeAmount, CURRENCY)}</dd>
        </div>
        <div>
          <dt>Diterima lembaga Anda</dt>
          <dd className="data-text">{formatRupiah(preview.institutionNetAmount, CURRENCY)}</dd>
        </div>
      </dl>
      <p className="form-help">
        Dana peserta masuk langsung ke rekening lembaga Anda. Biaya layanan dicatat sebagai tagihan
        Lombakita kepada lembaga, bukan dipotong dari transfer peserta.
      </p>
    </Panel>
  );
}

const readFeeRule = async (competitionId: string): Promise<FeeLoadOutcome> => {
  try {
    const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}/fee`, {
      credentials: "include",
    });
    if (!response.ok) return { failed: true };
    const data = (await response.json()) as { feeRule: FeeRule | null };
    return { failed: false, feeRule: data.feeRule };
  } catch {
    return { failed: true };
  }
};

const paidCabangKeyOf = (paidCabang: readonly PaidCabang[]): string =>
  paidCabang.map((cabang) => `${cabang.id}:${cabang.firstWaveAmount}`).join("|");

// DEC-0179: a paid publish binds the institution to the platform fee, so the owner agrees to the
// breakdown of every paid cabang at the press that publishes it.
export function PaidPublishConsent({
  competitionId,
  paidCabang,
  onConsentChange,
}: {
  competitionId: string;
  paidCabang: ReadonlyArray<PaidCabang>;
  onConsentChange: (given: boolean) => void;
}) {
  const [feeLoad, setFeeLoad] = useState<{
    competitionId: string;
    outcome: FeeLoadOutcome;
  } | null>(null);
  const paidCabangKey = paidCabangKeyOf(paidCabang);
  const [tick, setTick] = useState<{ paidCabangKey: string; given: boolean }>({
    paidCabangKey,
    given: false,
  });
  const hasPaidCabang = paidCabang.length > 0;
  const outcome = feeLoad?.competitionId === competitionId ? feeLoad.outcome : null;
  const given = tick.paidCabangKey === paidCabangKey && tick.given;

  useEffect(() => {
    onConsentChange(false);
  }, [paidCabangKey, onConsentChange]);

  useEffect(() => {
    if (!hasPaidCabang) return;
    let isCurrent = true;
    void readFeeRule(competitionId).then((loaded) => {
      if (isCurrent) setFeeLoad({ competitionId, outcome: loaded });
    });
    return () => {
      isCurrent = false;
    };
  }, [competitionId, hasPaidCabang]);

  const changeTick = (next: boolean) => {
    setTick({ paidCabangKey, given: next });
    onConsentChange(next);
  };

  if (!hasPaidCabang) return null;

  if (outcome === null) {
    return (
      <div className="stack-md" aria-label="Memuat rincian biaya layanan">
        <Skeleton variant="title" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (outcome.failed) {
    return <Feedback tone="error">{describePartLoadFailure("fee")}</Feedback>;
  }

  if (outcome.feeRule === null) {
    return <Feedback tone="error">{NO_FEE_RULE_MESSAGE}</Feedback>;
  }

  const terms = toFeeRuleTerms(outcome.feeRule);

  return (
    <div className="stack-md">
      {paidCabang.map((cabang) => (
        <div key={cabang.id} className="stack-sm">
          <FormLabelText as="p">{`Cabang ${cabang.title}`}</FormLabelText>
          {/* Computed with the ledger's own function, so what the organiser is shown and what they
              are billed are the same arithmetic rather than two implementations that agree today. */}
          <FeeBreakdownPanel preview={computePlatformFee(cabang.firstWaveAmount, terms)} />
        </div>
      ))}
      <CheckboxField
        id="publish-fee-ack"
        checked={given}
        onChange={(event) => changeTick(event.target.checked)}
      >
        Saya menyetujui rincian biaya layanan di atas.
      </CheckboxField>
    </div>
  );
}
