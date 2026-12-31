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
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { describePartLoadFailure } from "@/components/institution/competition-editor-parts";
import { formatWib } from "@/lib/dates/date-format";
import { computePlatformFee, type FeeRuleTerms } from "@/lib/finance/fee";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { SERVICE_FEE_WORDS, type ServiceFeeWords } from "@/lib/language/words/service-fee-words";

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

// What the account that presses ticked: the fee rule the panel showed and the language it showed it
// in. The waves it showed are the paidCabang the panel was given.
export type GivenFeeConsent = { feeRuleId: string; language: AppLanguage };

const CURRENCY = "IDR";

const toFeeRuleTerms = (feeRule: FeeRule): FeeRuleTerms => ({
  basisPoints: feeRule.basisPoints,
  flatAmount: feeRule.flatAmount,
  minimumFeeAmount: feeRule.minimumFeeAmount,
  maximumFeeAmount: feeRule.maximumFeeAmount,
  currency: feeRule.currency as FeeRuleTerms["currency"],
});

type PublishWords = ServiceFeeWords["publish"];

const feeBreakdownColumnsOf = (words: PublishWords): readonly TableColumn[] => [
  { key: "wave", header: words.periodColumn, kind: "name", nowrap: true },
  { key: "until", header: words.untilColumn, kind: "text" },
  { key: "gross", header: words.paidColumn, kind: "number" },
  { key: "fee", header: words.feeColumn, kind: "number" },
  { key: "net", header: words.receivedColumn, kind: "number" },
];

// One row per wave in the shared table. The amounts come from the ledger's own function, so what
// the organiser is shown and what they are billed are the same arithmetic rather than two
// implementations that agree today.
function FeeBreakdownTable({ cabang, terms }: { cabang: PaidCabang; terms: FeeRuleTerms }) {
  const language = useLanguage();
  const words = useWords(SERVICE_FEE_WORDS).publish;
  const rows: TableRowData[] = cabang.waves.map((wave) => {
    const preview = computePlatformFee(wave.amount, terms);
    return {
      key: String(wave.position),
      cells: {
        wave: words.periodName(wave.position + 1),
        until: waveEndText(wave, language),
        gross: formatRupiah(preview.grossAmount, CURRENCY, language),
        fee: formatRupiah(preview.platformFeeAmount, CURRENCY, language),
        net: formatRupiah(preview.institutionNetAmount, CURRENCY, language),
      },
    };
  });
  return (
    <Table label={words.breakdownName} columns={feeBreakdownColumnsOf(words)} rows={rows} stacked />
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

export const waveEndText = (
  wave: Pick<PaidCabangWave, "endDate">,
  language: AppLanguage,
): string => {
  const words = wordsIn(SERVICE_FEE_WORDS, language).publish;
  if (wave.endDate === null) return words.untilRegistrationCloses;
  // A wave ends on a calendar date of Jakarta.
  const endDate = formatWib(`${wave.endDate}T00:00:00+07:00`, "longDate", language);
  return words.until(endDate);
};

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
  return {
    feeDisclosureAcknowledged: true,
    feeRuleId: consent.feeRuleId,
    shownWaves,
    shownLanguage: consent.language,
  };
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
  const language = useLanguage();
  const words = useWords(SERVICE_FEE_WORDS).publish;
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
    onConsentChange(next ? { feeRuleId, language } : null);
  };

  if (!hasPaidCabang) return null;

  if (outcome === null) {
    return (
      <div className="stack-md" aria-label={words.loadingName}>
        <Skeleton variant="title" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (outcome.failed) {
    return (
      <Feedback tone="error">{words.loadFailed(describePartLoadFailure("fee", language))}</Feedback>
    );
  }

  if (outcome.feeRule === null) {
    return <Feedback tone="error">{words.noRate}</Feedback>;
  }

  const terms = toFeeRuleTerms(outcome.feeRule);
  const feeRuleId = outcome.feeRule.id;
  const scheduledFeeRule = outcome.scheduledFeeRule;

  return (
    <div className="stack-md">
      {paidCabang.map((cabang) => (
        <div key={cabang.id} className="stack-sm">
          {cabangCount === 1 ? null : (
            <FormLabelText as="p">{words.cabangName(cabang.title)}</FormLabelText>
          )}
          <FeeBreakdownTable cabang={cabang} terms={terms} />
        </div>
      ))}
      <p className="form-help">{words.moneyGoesToInstitution}</p>
      {scheduledFeeRule === null ? null : (
        <Feedback tone="info">
          {words.changesFromLead}{" "}
          <time dateTime={scheduledFeeRule.effectiveFrom}>
            {formatFeeRuleStart(scheduledFeeRule.effectiveFrom, language)}
          </time>{" "}
          {words.changesToTerms(describeFeeTerms(scheduledFeeRule, language))}
        </Feedback>
      )}
      <CheckboxField
        id="publish-fee-ack"
        checked={given}
        onChange={(event) => changeTick(event.target.checked, feeRuleId)}
      >
        {words.approveTick}
      </CheckboxField>
    </div>
  );
}
