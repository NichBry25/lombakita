"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { Feedback, FormField, FormHelp, FormInput, FormLabel, SelectField } from "@/components/ui";
import { useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { computePlatformFee, findFeeRuleRejection, type FeeRuleTerms } from "@/lib/finance/fee";
import {
  earliestFeeRuleStartMinute,
  formatFeeRuleStart,
  wibDateTimeInputValue,
} from "@/lib/finance/fee-rule-start";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/money";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import type { FeeRuleErrorDetails } from "@/server/finance/fee-rule-service";
import { formatBasisPoints, formatMinorUnits } from "./fee-rule-display";

// A representative sale used only to show the operator what their terms would charge. Nothing is
// stored from it and no payment uses it. It exists so a rate is legible as money before it is
// saved, rather than as an abstract basis-point figure.
const PREVIEW_GROSS_AMOUNT = 100_000;

export const FEE_RULE_FORM_ID = "fee-rule-form";

const scopeOptionsOf = (language: AppLanguage) => {
  const words = wordsIn(FEE_RULE_WORDS, language).form;
  return [
    { value: "global", label: words.globalScopeOption },
    { value: "institution", label: words.institutionScopeOption },
  ];
};

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }));

type SaveErrorBody = {
  error?: { code?: string; message?: string; details?: FeeRuleErrorDetails };
};

// The endpoint answers with a stable machine code beside an English developer message. The operator
// reads the line keyed off that code; the developer message is never surfaced. Codes createFeeRule
// cannot raise are deliberately absent and fall through to the generic line.
const messageFor = (code: string | undefined, language: AppLanguage): string => {
  const words = wordsIn(FEE_RULE_WORDS, language).form;
  return errorMessageFor(
    code,
    { ...words.refusals, ...words.operatorRefusals },
    words.fallback,
    language,
  );
};

const refusalMessageOf = (body: SaveErrorBody | null, language: AppLanguage): string => {
  const code = body?.error?.code;
  const message = body?.error?.message;

  if (code === "fee_rule_start_too_early") {
    const words = wordsIn(FEE_RULE_WORDS, language).form;
    const earliestStart = body?.error?.details?.earliestStart;
    if (earliestStart) return words.startTooEarly(formatFeeRuleStart(earliestStart, language));
    if (message) return words.startTooEarlyUndated(message);
  }
  return messageFor(code, language);
};

// A blank optional amount is null, not zero: "no maximum" and "a maximum of nothing" are different
// rules, and coercing the first into the second would cap every fee at zero.
const toOptionalAmount = (raw: string): number | null => {
  const trimmed = raw.trim();

  return trimmed === "" ? null : Number(trimmed);
};

const toAmount = (raw: string): number => {
  const trimmed = raw.trim();

  return trimmed === "" ? 0 : Number(trimmed);
};

export function FeeRuleForm() {
  const router = useRouter();
  const { addToast } = useToast();
  const runModalTask = useModalTask();
  const language = useLanguage();
  const words = wordsIn(FEE_RULE_WORDS, language).form;

  const [scope, setScope] = useState("global");
  const [institutionId, setInstitutionId] = useState("");
  const [currency, setCurrency] = useState<string>(SUPPORTED_CURRENCIES[0]);
  const [basisPoints, setBasisPoints] = useState("250");
  const [flatAmount, setFlatAmount] = useState("0");
  const [minimumFeeAmount, setMinimumFeeAmount] = useState("");
  const [maximumFeeAmount, setMaximumFeeAmount] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");

  // A hint for the field only. The server checks the start against its own clock when it saves.
  const earliestStart = earliestFeeRuleStartMinute(new Date());

  // Recomputed as the operator types, through the SAME pure function the server prices with, so the
  // preview cannot drift from what the rule would actually do.
  const preview = useMemo(() => {
    const terms: FeeRuleTerms = {
      basisPoints: toAmount(basisPoints),
      flatAmount: toAmount(flatAmount),
      minimumFeeAmount: toOptionalAmount(minimumFeeAmount),
      maximumFeeAmount: toOptionalAmount(maximumFeeAmount),
      currency: currency as FeeRuleTerms["currency"],
    };

    if (!Number.isSafeInteger(terms.basisPoints) || terms.basisPoints < 0) {
      return null;
    }

    if (findFeeRuleRejection(terms) === "fee_rule_takes_entire_payment") {
      return { rejected: true as const };
    }

    try {
      const computed = computePlatformFee(PREVIEW_GROSS_AMOUNT, terms);

      return {
        rejected: false as const,
        fee: computed.platformFeeAmount,
        net: computed.institutionNetAmount,
      };
    } catch {
      return null;
    }
  }, [basisPoints, flatAmount, minimumFeeAmount, maximumFeeAmount, currency]);

  // The pop-up shows the waiting and the failure, so this reports an outcome.
  const saveRule = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch("/api/finance-ops/fee-rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          institutionId: scope === "institution" ? institutionId.trim() : null,
          currency,
          basisPoints: toAmount(basisPoints),
          flatAmount: toAmount(flatAmount),
          minimumFeeAmount: toOptionalAmount(minimumFeeAmount),
          maximumFeeAmount: toOptionalAmount(maximumFeeAmount),
          effectiveFrom,
        }),
      });

      const data = (await response.json()) as SaveErrorBody;

      if (!response.ok) {
        return { ok: false, message: refusalMessageOf(data, language) };
      }

      addToast({ type: "success", message: words.saved });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.networkFailed };
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runModalTask(saveRule);
  };

  return (
    <form id={FEE_RULE_FORM_ID} onSubmit={handleSubmit} className="fee-rule-form">
      <div className="form-grid fee-rule-form-grid">
        <FormField>
          <FormLabel htmlFor="fee-rule-scope" required>
            {words.scopeLabel}
          </FormLabel>
          <SelectField
            id="fee-rule-scope"
            label={words.scopeName}
            required
            options={scopeOptionsOf(language)}
            value={scope}
            onChange={setScope}
          />
          <FormHelp>{words.scopeHelp}</FormHelp>
        </FormField>

        {scope === "institution" && (
          <FormField>
            <FormLabel htmlFor="fee-rule-institution" required>
              {words.institutionIdLabel}
            </FormLabel>
            <FormInput
              id="fee-rule-institution"
              value={institutionId}
              onChange={(event) => setInstitutionId(event.target.value)}
              required
            />
            <FormHelp>{words.institutionIdHelp}</FormHelp>
          </FormField>
        )}

        <FormField>
          <FormLabel htmlFor="fee-rule-currency" required>
            {words.currencyLabel}
          </FormLabel>
          <SelectField
            id="fee-rule-currency"
            label={words.currencyName}
            required
            options={CURRENCY_OPTIONS}
            value={currency}
            onChange={setCurrency}
          />
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-basis-points" required>
            {words.rateLabel}
          </FormLabel>
          <FormInput
            id="fee-rule-basis-points"
            type="number"
            inputMode="numeric"
            min={0}
            max={10_000}
            step={1}
            value={basisPoints}
            onChange={(event) => setBasisPoints(event.target.value)}
            required
          />
          <FormHelp>{words.rateHelp(formatBasisPoints(toAmount(basisPoints), language))}</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-flat" optional>
            {words.flatLabel}
          </FormLabel>
          <FormInput
            id="fee-rule-flat"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={flatAmount}
            onChange={(event) => setFlatAmount(event.target.value)}
          />
          <FormHelp>{words.flatHelp}</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-minimum" optional>
            {words.minimumLabel}
          </FormLabel>
          <FormInput
            id="fee-rule-minimum"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={minimumFeeAmount}
            onChange={(event) => setMinimumFeeAmount(event.target.value)}
          />
          <FormHelp>{words.minimumHelp}</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-maximum" optional>
            {words.maximumLabel}
          </FormLabel>
          <FormInput
            id="fee-rule-maximum"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={maximumFeeAmount}
            onChange={(event) => setMaximumFeeAmount(event.target.value)}
          />
          <FormHelp>{words.maximumHelp}</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-effective-from" required>
            {words.startLabel}
          </FormLabel>
          <FormInput
            id="fee-rule-effective-from"
            type="datetime-local"
            step={60}
            min={wibDateTimeInputValue(earliestStart)}
            value={effectiveFrom}
            onChange={(event) => setEffectiveFrom(event.target.value)}
            required
          />
          <FormHelp>
            {words.earliestStartLead}{" "}
            <time dateTime={earliestStart.toISOString()}>
              {formatFeeRuleStart(earliestStart, language)}
            </time>
            .
          </FormHelp>
        </FormField>
      </div>

      {preview?.rejected === true && (
        <Feedback tone="warning">{words.takesEntirePaymentWarning}</Feedback>
      )}

      {preview?.rejected === false && (
        <Feedback tone="info">
          {words.preview(
            formatMinorUnits(PREVIEW_GROSS_AMOUNT, currency, language),
            formatMinorUnits(preview.fee, currency, language),
            formatMinorUnits(preview.net, currency, language),
          )}
        </Feedback>
      )}
    </form>
  );
}
