"use client";

import { useEffect, useState } from "react";
import {
  CheckboxField,
  Feedback,
  FormLabelText,
  Skeleton,
  Table,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { describePartLoadFailure } from "@/components/institution/competition-editor-parts";
import { longDateOf } from "@/components/reposts/repost-reading-panel";
import { computePlatformFee, type FeeRuleTerms } from "@/lib/finance/fee";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import { formatRupiah } from "@/lib/finance/payment-display";

type FeeRule = {
  id: string;
  basisPoints: number;
  flatAmount: number;
  currency: string;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
};

type ScheduledFeeRule = FeeRule & { effectiveFrom: string };

type FeeLoadOutcome =
  | { failed: true }
  | { failed: false; feeRule: FeeRule | null; scheduledFeeRule: ScheduledFeeRule | null };

export type PaidCabangWave = { position: number; amount: number; endDate: string | null };

export type PaidCabang = { id: string; title: string; waves: ReadonlyArray<PaidCabangWave> };

// What the account that presses ticked: the fee rule the panel showed. The waves it showed are the
// paidCabang the panel was given.
export type GivenFeeConsent = { feeRuleId: string };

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

const FEE_BREAKDOWN_COLUMNS: readonly TableColumn[] = [
  { key: "wave", header: "Gelombang", kind: "name", nowrap: true },
  { key: "until", header: "Berlaku", kind: "text" },
  { key: "gross", header: "Dibayar peserta", kind: "number" },
  { key: "fee", header: "Biaya layanan Lombakita", kind: "number" },
  { key: "net", header: "Diterima lembaga Anda", kind: "number" },
];

// One row per wave in the shared table. The amounts come from the ledger's own function, so what
// the organiser is shown and what they are billed are the same arithmetic rather than two
// implementations that agree today.
function FeeBreakdownTable({ cabang, terms }: { cabang: PaidCabang; terms: FeeRuleTerms }) {
  const rows: TableRowData[] = cabang.waves.map((wave) => {
    const preview = computePlatformFee(wave.amount, terms);
    return {
      key: String(wave.position),
      cells: {
        wave: `Gelombang ${wave.position + 1}`,
        until: waveEndText(wave),
        gross: formatRupiah(preview.grossAmount, CURRENCY),
        fee: formatRupiah(preview.platformFeeAmount, CURRENCY),
        net: formatRupiah(preview.institutionNetAmount, CURRENCY),
      },
    };
  });
  return (
    <Table label="Rincian per pendaftaran" columns={FEE_BREAKDOWN_COLUMNS} rows={rows} stacked />
  );
}

const readFeeRule = async (competitionId: string): Promise<FeeLoadOutcome> => {
  try {
    const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}/fee`, {
      credentials: "include",
    });
    if (!response.ok) return { failed: true };
    const data = (await response.json()) as {
      feeRule: FeeRule | null;
      scheduledFeeRule?: ScheduledFeeRule | null;
    };
    return {
      failed: false,
      feeRule: data.feeRule,
      scheduledFeeRule: data.scheduledFeeRule ?? null,
    };
  } catch {
    return { failed: true };
  }
};

const paidCabangKeyOf = (paidCabang: readonly PaidCabang[]): string =>
  paidCabang
    .map((cabang) => {
      const waveKeys = cabang.waves.map((wave) => `${wave.position}=${wave.amount}`);
      return `${cabang.id}:${waveKeys.join(",")}`;
    })
    .join("|");

const waveEndText = (wave: PaidCabangWave): string =>
  wave.endDate === null ? "sampai pendaftaran ditutup" : `sampai ${longDateOf(wave.endDate)}`;

// The part of the publish body that says what the account that presses saw, for the server to
// compare with what is stored. A press without the tick carries no terms.
export const feeConsentBodyOf = (
  consent: GivenFeeConsent | null,
  paidCabang: ReadonlyArray<PaidCabang>,
) => {
  if (consent === null) return { feeDisclosureAcknowledged: false };
  const shownWaves = paidCabang.flatMap((cabang) =>
    cabang.waves.map((wave) => ({
      categoryId: cabang.id,
      wavePosition: wave.position,
      amount: wave.amount,
      endsOn: wave.endDate,
    })),
  );
  return { feeDisclosureAcknowledged: true, feeRuleId: consent.feeRuleId, shownWaves };
};

// DEC-0337: a paid publish binds the institution to the platform fee, so the account that presses
// agrees to the breakdown of every wave of every paid cabang at the press that publishes it.
export function PaidPublishConsent({
  competitionId,
  paidCabang,
  cabangCount,
  onConsentChange,
}: {
  competitionId: string;
  paidCabang: ReadonlyArray<PaidCabang>;
  // Every cabang the competition holds, paid or not: with one, the cabang is not named.
  cabangCount: number;
  onConsentChange: (consent: GivenFeeConsent | null) => void;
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
    onConsentChange(null);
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

  const changeTick = (next: boolean, feeRuleId: string) => {
    setTick({ paidCabangKey, given: next });
    onConsentChange(next ? { feeRuleId } : null);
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
  const feeRuleId = outcome.feeRule.id;
  const scheduledFeeRule = outcome.scheduledFeeRule;

  return (
    <div className="stack-md">
      {paidCabang.map((cabang) => (
        <div key={cabang.id} className="stack-sm">
          {cabangCount === 1 ? null : (
            <FormLabelText as="p">{`Cabang ${cabang.title}`}</FormLabelText>
          )}
          <FeeBreakdownTable cabang={cabang} terms={terms} />
        </div>
      ))}
      <p className="form-help">
        Dana peserta masuk langsung ke rekening lembaga Anda. Biaya layanan dicatat sebagai tagihan
        Lombakita kepada lembaga, bukan dipotong dari transfer peserta.
      </p>
      {scheduledFeeRule === null ? null : (
        <Feedback tone="info">
          Biaya layanan Lombakita berubah mulai{" "}
          <time dateTime={scheduledFeeRule.effectiveFrom}>
            {formatFeeRuleStart(scheduledFeeRule.effectiveFrom)}
          </time>{" "}
          menjadi {describeFeeTerms(scheduledFeeRule)}. Setelah lomba terbit, setujui biaya baru di
          halaman lomba agar pendaftaran berbayar tetap dibuka setelah waktu itu.
        </Feedback>
      )}
      <CheckboxField
        id="publish-fee-ack"
        checked={given}
        onChange={(event) => changeTick(event.target.checked, feeRuleId)}
      >
        Saya menyetujui rincian biaya layanan di atas.
      </CheckboxField>
    </div>
  );
}
