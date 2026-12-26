"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Feedback, FormField, FormHelp, FormInput, FormLabel, SelectField } from "@/components/ui";
import { useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { computePlatformFee, findFeeRuleRejection, type FeeRuleTerms } from "@/lib/finance/fee";
import {
  earliestFeeRuleStartMinute,
  FEE_RULE_START_TOO_EARLY_MESSAGE,
  formatFeeRuleStart,
  wibDateTimeInputValue,
} from "@/lib/finance/fee-rule-start";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/money";
import type { FeeRuleErrorCode } from "@/server/finance/fee-rule-service";
import { formatBasisPoints, formatMinorUnits } from "./fee-rule-display";

// A representative sale used only to show the operator what their terms would charge. Nothing is
// stored from it and no payment uses it. It exists so a rate is legible as money before it is
// saved, rather than as an abstract basis-point figure.
const PREVIEW_GROSS_AMOUNT = 100_000;

export const FEE_RULE_FORM_ID = "fee-rule-form";

const SCOPE_OPTIONS = [
  { value: "global", label: "Global (semua institusi)" },
  { value: "institution", label: "Institusi tertentu" },
];

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }));

// The endpoint answers with a stable machine code beside an English developer message. The operator
// reads the Indonesian line keyed off that code; the developer message is never surfaced. Codes
// createFeeRule cannot raise are deliberately absent and fall through to the generic line, and the
// `satisfies` clause makes a key that no longer matches a server code a compile error.
const ERROR_MESSAGES: Record<string, string> = {
  fee_rule_takes_entire_payment:
    "Tarif ini mengambil seluruh pembayaran. Institusi tidak menerima apa pun dari penjualannya sendiri, jadi aturan ini ditolak.",
  fee_rule_terms_invalid:
    "Nilai aturan tidak valid. Setiap nominal harus bilangan bulat dan tidak boleh negatif.",
  fee_rule_effective_window_invalid:
    "Tanggal dan jam mulai wajib diisi, dan aturan baru tidak memiliki tanggal berakhir.",
  fee_rule_start_too_early: FEE_RULE_START_TOO_EARLY_MESSAGE,
  fee_rule_currency_unsupported: "Mata uang ini belum didukung.",
  fee_rule_institution_not_found: "Institusi tidak ditemukan. Periksa kembali ID institusi.",
} satisfies Partial<Record<FeeRuleErrorCode, string>>;

// Raised by the operator check in front of the service, so they are not FeeRuleErrorCode values.
export const OPERATOR_ERROR_MESSAGES: Partial<Record<string, string>> = {
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  operator_actor_conflicted:
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
};

const SAVE_FALLBACK = "Aturan gagal disimpan. Coba lagi.";

type SaveErrorBody = { error?: { code?: string; message?: string } };

const messageFor = (code: string | undefined): string =>
  errorMessageFor(code, { ...ERROR_MESSAGES, ...OPERATOR_ERROR_MESSAGES }, SAVE_FALLBACK);

const refusalMessageOf = (body: SaveErrorBody | null): string => {
  const code = body?.error?.code;
  const message = body?.error?.message;

  // This refusal comes from the server already worded in Indonesian, with the earliest start it allows now.
  if (code === "fee_rule_start_too_early" && typeof message === "string") {
    return message;
  }
  return messageFor(code);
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
        return { ok: false, message: refusalMessageOf(data) };
      }

      addToast({ type: "success", message: "Aturan biaya tersimpan." });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Terjadi kesalahan jaringan." };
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
            Cakupan
          </FormLabel>
          <SelectField
            id="fee-rule-scope"
            label="Cakupan aturan biaya"
            required
            options={SCOPE_OPTIONS}
            value={scope}
            onChange={setScope}
          />
          <FormHelp>Aturan institusi mengalahkan aturan global saat keduanya berlaku.</FormHelp>
        </FormField>

        {scope === "institution" && (
          <FormField>
            <FormLabel htmlFor="fee-rule-institution" required>
              ID institusi
            </FormLabel>
            <FormInput
              id="fee-rule-institution"
              value={institutionId}
              onChange={(event) => setInstitutionId(event.target.value)}
              required
            />
            <FormHelp>Institusi yang tidak ditemukan akan ditolak saat disimpan.</FormHelp>
          </FormField>
        )}

        <FormField>
          <FormLabel htmlFor="fee-rule-currency" required>
            Mata uang
          </FormLabel>
          <SelectField
            id="fee-rule-currency"
            label="Mata uang aturan biaya"
            required
            options={CURRENCY_OPTIONS}
            value={currency}
            onChange={setCurrency}
          />
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-basis-points" required>
            Tarif (basis poin)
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
          <FormHelp>
            100 basis poin = 1%. Saat ini {formatBasisPoints(toAmount(basisPoints), "id")}.
          </FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-flat" optional>
            Biaya tetap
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
          <FormHelp>Ditambahkan di atas komponen persentase.</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-minimum" optional>
            Biaya minimum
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
          <FormHelp>Kosongkan bila tidak ada batas bawah.</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-maximum" optional>
            Biaya maksimum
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
          <FormHelp>Kosongkan bila tidak ada batas atas.</FormHelp>
        </FormField>

        <FormField>
          <FormLabel htmlFor="fee-rule-effective-from" required>
            Berlaku mulai (WIB)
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
            Paling cepat{" "}
            <time dateTime={earliestStart.toISOString()}>
              {formatFeeRuleStart(earliestStart, "id")}
            </time>
            .
          </FormHelp>
        </FormField>
      </div>

      {preview?.rejected === true && (
        <Feedback tone="warning">
          Tarif ini mengambil seluruh pembayaran. Institusi tidak menerima apa pun dari penjualannya
          sendiri, jadi aturan ini akan ditolak saat disimpan.
        </Feedback>
      )}

      {preview?.rejected === false && (
        <Feedback tone="info">
          Pada penjualan {formatMinorUnits(PREVIEW_GROSS_AMOUNT, currency)}: platform menerima{" "}
          {formatMinorUnits(preview.fee, currency)}, institusi menerima{" "}
          {formatMinorUnits(preview.net, currency)}.
        </Feedback>
      )}
    </form>
  );
}
