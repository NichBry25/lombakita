import {
  FEE_RULE_NOTICE_DAYS,
  FEE_RULE_START_TOO_EARLY_MESSAGE,
} from "@/lib/finance/fee-rule-start";
import type { FeeRuleErrorCode } from "@/server/finance/fee-rule-service";
import type { WordsByLanguage } from "../words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

// A code that the service no longer has does not compile.
type CodeOfService<Code extends FeeRuleErrorCode> = Code;

type SaveRefusalCode = CodeOfService<
  | "fee_rule_takes_entire_payment"
  | "fee_rule_terms_invalid"
  | "fee_rule_effective_window_invalid"
  | "fee_rule_start_too_early"
  | "fee_rule_currency_unsupported"
  | "fee_rule_institution_not_found"
>;

// Raised by the operator check in front of the service.
type OperatorRefusalCode =
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended"
  | "operator_actor_conflicted";

type CancelRefusalCode = CodeOfService<
  "fee_rule_cancel_exposes_rule" | "fee_rule_cancel_too_late" | "fee_rule_not_cancellable"
>;

// The rule a refused cancellation names, with its terms and start already worded.
type NamedFeeRule = { scope: "global" | "institution"; terms: string; start: string };

// The finance page of platform fee rules: its tables, the form of a new rule and the cancellation.
type FeeRuleWords = {
  page: { title: string; description: string };
  newRule: { title: string; cancel: string; save: string };
  form: {
    scopeLabel: string;
    scopeName: string;
    globalScopeOption: string;
    institutionScopeOption: string;
    scopeHelp: string;
    institutionIdLabel: string;
    institutionIdHelp: string;
    currencyLabel: string;
    currencyName: string;
    rateLabel: string;
    rateHelp: (rate: string) => string;
    flatLabel: string;
    flatHelp: string;
    minimumLabel: string;
    minimumHelp: string;
    maximumLabel: string;
    maximumHelp: string;
    startLabel: string;
    // The earliest start follows in an element of its own.
    earliestStartLead: string;
    takesEntirePaymentWarning: string;
    preview: (saleAmount: string, platformAmount: string, institutionAmount: string) => string;
    refusals: Record<SaveRefusalCode, string>;
    // A start that is too early, naming the first start the server allows now.
    startTooEarly: (earliestStart: string) => string;
    // The same refusal from an answer without that start.
    startTooEarlyUndated: (serverSentence: string) => string;
    operatorRefusals: Record<OperatorRefusalCode, string>;
    fallback: string;
    saved: string;
    networkFailed: string;
  };
  cancel: {
    button: string;
    title: string;
    consequence: string;
    goBack: string;
    cancelled: string;
    fallback: string;
    networkFailed: string;
    // The server writes its sentence in Indonesian only.
    refusals: Record<CancelRefusalCode, (serverSentence: string) => string>;
    exposesRule: (rule: NamedFeeRule) => string;
  };
  tables: {
    sorts: { newest: string; oldest: string; rateHigh: string; rateLow: string };
    columns: {
      scope: string;
      rate: string;
      flatAmount: string;
      minimum: string;
      maximum: string;
      from: string;
      to: string;
      status: string;
    };
    noGlobalRule: string;
    cancelledBadge: string;
    replacedBadge: string;
    scheduledBadge: string;
    consentCount: (consented: number, asked: number) => string;
    suggestionKinds: { globalRule: string; institution: string };
    searchLabel: string;
    searchPlaceholder: string;
    sortLabel: string;
    fromLabel: string;
    toLabel: string;
    rateFilterLabel: string;
    rateFilterPlaceholder: string;
    matchLine: (activeCount: number, savedCount: number) => string;
    showAll: string;
    activeTitle: string;
    activePagingName: string;
    noActiveMatch: string;
    savedTitle: string;
    savedPagingName: string;
    noSavedMatch: string;
    emptyTitle: string;
    emptyDescription: string;
  };
};

const START_TOO_EARLY_EN = `A new fee rule starts no earlier than ${FEE_RULE_NOTICE_DAYS} days after you save it, so that organizers have time to approve it.`;

export const FEE_RULE_WORDS: WordsByLanguage<FeeRuleWords> = {
  id: {
    page: {
      title: "Aturan biaya platform",
      description:
        "Tarif komisi platform, berlaku mulai tanggal dan jam yang ditetapkan (WIB). Tarif baru dicatat sebagai aturan baru yang menggantikan aturan lama sejak waktu mulainya.",
    },
    newRule: { title: "Buat aturan baru", cancel: "Batal", save: "Simpan" },
    form: {
      scopeLabel: "Cakupan",
      scopeName: "Cakupan aturan biaya",
      globalScopeOption: "Global (semua institusi)",
      institutionScopeOption: "Institusi tertentu",
      scopeHelp: "Aturan institusi mengalahkan aturan global saat keduanya berlaku.",
      institutionIdLabel: "ID institusi",
      institutionIdHelp: "Institusi yang tidak ditemukan akan ditolak saat disimpan.",
      currencyLabel: "Mata uang",
      currencyName: "Mata uang aturan biaya",
      rateLabel: "Tarif (basis poin)",
      rateHelp: (rate) => `100 basis poin = 1%. Saat ini ${rate}.`,
      flatLabel: "Biaya tetap",
      flatHelp: "Ditambahkan di atas komponen persentase.",
      minimumLabel: "Biaya minimum",
      minimumHelp: "Kosongkan bila tidak ada batas bawah.",
      maximumLabel: "Biaya maksimum",
      maximumHelp: "Kosongkan bila tidak ada batas atas.",
      startLabel: "Berlaku mulai (WIB)",
      earliestStartLead: "Paling cepat",
      takesEntirePaymentWarning:
        "Tarif ini mengambil seluruh pembayaran. Institusi tidak menerima apa pun dari penjualannya sendiri, jadi aturan ini akan ditolak saat disimpan.",
      preview: (saleAmount, platformAmount, institutionAmount) =>
        `Pada penjualan ${saleAmount}: platform menerima ${platformAmount}, institusi menerima ${institutionAmount}.`,
      refusals: {
        fee_rule_takes_entire_payment:
          "Tarif ini mengambil seluruh pembayaran. Institusi tidak menerima apa pun dari penjualannya sendiri, jadi aturan ini ditolak.",
        fee_rule_terms_invalid:
          "Nilai aturan tidak valid. Setiap nominal harus bilangan bulat dan tidak boleh negatif.",
        fee_rule_effective_window_invalid:
          "Tanggal dan jam mulai wajib diisi, dan aturan baru tidak memiliki tanggal berakhir.",
        fee_rule_start_too_early: FEE_RULE_START_TOO_EARLY_MESSAGE,
        fee_rule_currency_unsupported: "Mata uang ini belum didukung.",
        fee_rule_institution_not_found: "Institusi tidak ditemukan. Periksa kembali ID institusi.",
      },
      startTooEarly: (earliestStart) =>
        `${FEE_RULE_START_TOO_EARLY_MESSAGE} Paling cepat sekarang ${earliestStart}.`,
      startTooEarlyUndated: (serverSentence) => serverSentence,
      operatorRefusals: {
        operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.id.list.rename.refusals.operator_actor_conflicted,
      },
      fallback: "Aturan gagal disimpan. Coba lagi.",
      saved: "Aturan biaya tersimpan.",
      networkFailed: "Terjadi kesalahan jaringan.",
    },
    cancel: {
      button: "Batalkan aturan",
      title: "Batalkan aturan terjadwal?",
      consequence:
        "Aturan ini tidak akan berlaku. Institusi yang sudah diberi tahu akan menerima kabar bahwa perubahan ini dibatalkan.",
      goBack: "Batal",
      cancelled: "Aturan dibatalkan.",
      fallback: "Aturan gagal dibatalkan. Coba lagi.",
      networkFailed: "Terjadi kesalahan jaringan.",
      refusals: {
        fee_rule_cancel_exposes_rule: (serverSentence) => serverSentence,
        fee_rule_cancel_too_late: (serverSentence) => serverSentence,
        fee_rule_not_cancellable: (serverSentence) => serverSentence,
      },
      exposesRule: ({ scope, terms, start }) => {
        const ruleName = scope === "global" ? "global" : "institusi ini";
        return `Membatalkan aturan ini membuat aturan ${ruleName} ${terms} yang mulai ${start} berlaku untuk institusi ini kurang dari ${FEE_RULE_NOTICE_DAYS} hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.`;
      },
    },
    tables: {
      sorts: {
        newest: "Terbaru berlaku",
        oldest: "Terlama berlaku",
        rateHigh: "Tarif tertinggi",
        rateLow: "Tarif terendah",
      },
      columns: {
        scope: "Cakupan",
        rate: "Tarif",
        flatAmount: "Biaya tetap",
        minimum: "Minimum",
        maximum: "Maksimum",
        from: "Mulai",
        to: "Sampai",
        status: "Status",
      },
      noGlobalRule: "Belum ada aturan global",
      cancelledBadge: "Dibatalkan",
      replacedBadge: "Digantikan",
      scheduledBadge: "Terjadwal",
      consentCount: (consented, asked) => `${consented} dari ${asked} institusi menyetujui`,
      suggestionKinds: { globalRule: "Aturan", institution: "Institusi" },
      searchLabel: "Cari cakupan",
      searchPlaceholder: "Global atau slug institusi",
      sortLabel: "Urutkan",
      fromLabel: "Berlaku dari",
      toLabel: "Sampai",
      rateFilterLabel: "Tarif (%)",
      rateFilterPlaceholder: "Contoh: 2,5",
      matchLine: (activeCount, savedCount) =>
        `${activeCount} aturan aktif dan ${savedCount} aturan tersimpan cocok`,
      showAll: "Tampilkan semua",
      activeTitle: "Aturan aktif",
      activePagingName: "Halaman aturan aktif",
      noActiveMatch: "Tidak ada aturan aktif yang cocok.",
      savedTitle: "Aturan tersimpan",
      savedPagingName: "Halaman aturan tersimpan",
      noSavedMatch: "Tidak ada aturan tersimpan yang cocok.",
      emptyTitle: "Belum ada aturan biaya",
      emptyDescription: "Pendaftaran berbayar tidak bisa diaktifkan sampai satu aturan berlaku.",
    },
  },
  en: {
    page: {
      title: "Platform fee rules",
      description:
        "The commission rate of the platform, in force from the set date and time (WIB). A new rate is recorded as a new rule that replaces the old rule from its start time.",
    },
    newRule: { title: "Create a new rule", cancel: "Cancel", save: "Save" },
    form: {
      scopeLabel: "Scope",
      scopeName: "Scope of the fee rule",
      globalScopeOption: "Global (all institutions)",
      institutionScopeOption: "A specific institution",
      scopeHelp: "An institution rule overrides the global rule when both are in force.",
      institutionIdLabel: "Institution ID",
      institutionIdHelp: "An ID that matches no institution is refused when you save.",
      currencyLabel: "Currency",
      currencyName: "Currency of the fee rule",
      rateLabel: "Rate (basis points)",
      rateHelp: (rate) => `100 basis points = 1%. The value you typed is ${rate}.`,
      flatLabel: "Flat fee",
      flatHelp: "Added on top of the percentage part.",
      minimumLabel: "Minimum fee",
      minimumHelp: "Leave it empty if there is no lower limit.",
      maximumLabel: "Maximum fee",
      maximumHelp: "Leave it empty if there is no upper limit.",
      startLabel: "In force from (WIB)",
      earliestStartLead: "No earlier than",
      takesEntirePaymentWarning:
        "This rate takes the whole payment. The institution receives nothing from its own sales, so this rule will be refused when you save it.",
      preview: (saleAmount, platformAmount, institutionAmount) =>
        `On a sale of ${saleAmount}: the platform receives ${platformAmount}, the institution receives ${institutionAmount}.`,
      refusals: {
        fee_rule_takes_entire_payment:
          "This rate takes the whole payment. The institution receives nothing from its own sales, so this rule is refused.",
        fee_rule_terms_invalid:
          "The values of the rule are not valid. The rate and every amount must be a whole number of zero or more, the rate cannot be above 10,000 basis points and the minimum fee cannot be above the maximum fee.",
        fee_rule_effective_window_invalid:
          "The start date and time are required, and a new rule has no end date.",
        fee_rule_start_too_early: START_TOO_EARLY_EN,
        fee_rule_currency_unsupported: "This currency is not supported yet.",
        fee_rule_institution_not_found: "Institution not found. Check the institution ID.",
      },
      startTooEarly: (earliestStart) =>
        `${START_TOO_EARLY_EN} The earliest start now is ${earliestStart}.`,
      startTooEarlyUndated: () => START_TOO_EARLY_EN,
      operatorRefusals: {
        operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.en.list.rename.refusals.operator_actor_conflicted,
      },
      fallback: "Could not save the rule. Try again.",
      saved: "Fee rule saved.",
      networkFailed: "Something went wrong with the network.",
    },
    cancel: {
      button: "Cancel rule",
      title: "Cancel the scheduled rule?",
      consequence:
        "This rule will not take effect. The institutions that were asked to approve it will be told that this change is canceled.",
      goBack: "Go back",
      cancelled: "Rule canceled.",
      fallback: "Could not cancel the rule. Try again.",
      networkFailed: "Something went wrong with the network.",
      refusals: {
        fee_rule_cancel_exposes_rule: () =>
          `Canceling this rule would let another rule take effect for an institution less than ${FEE_RULE_NOTICE_DAYS} days after the cancellation, so the institution has no time to approve it.`,
        fee_rule_cancel_too_late: () =>
          "This rule takes effect in less than 1 hour and cannot be canceled.",
        fee_rule_not_cancellable: () =>
          "This rule is already in force or has already been canceled.",
      },
      exposesRule: ({ scope, terms, start }) => {
        const ruleName = scope === "global" ? "the global rule" : "the rule of this institution";
        return `Canceling this rule would let ${ruleName} (${terms}), which starts on ${start}, take effect for this institution less than ${FEE_RULE_NOTICE_DAYS} days after the cancellation, so the institution has no time to approve it.`;
      },
    },
    tables: {
      sorts: {
        newest: "Latest start",
        oldest: "Earliest start",
        rateHigh: "Highest rate",
        rateLow: "Lowest rate",
      },
      columns: {
        scope: "Scope",
        rate: "Rate",
        flatAmount: "Flat fee",
        minimum: "Minimum",
        maximum: "Maximum",
        from: "Start",
        to: "Until",
        status: "Status",
      },
      noGlobalRule: "No global rule yet",
      cancelledBadge: "Canceled",
      replacedBadge: "Replaced",
      scheduledBadge: "Scheduled",
      consentCount: (consented, asked) =>
        `${consented} of ${asked} ${asked === 1 ? "institution" : "institutions"} approved`,
      suggestionKinds: { globalRule: "Rule", institution: "Institution" },
      searchLabel: "Search scopes",
      searchPlaceholder: "Global or institution slug",
      sortLabel: "Sort",
      fromLabel: "In force from",
      toLabel: "Until",
      rateFilterLabel: "Rate (%)",
      rateFilterPlaceholder: "Example: 2.5",
      matchLine: (activeCount, savedCount) => {
        const active = activeCount === 1 ? "1 active rule" : `${activeCount} active rules`;
        const saved = savedCount === 1 ? "1 saved rule" : `${savedCount} saved rules`;
        return `Matching: ${active} and ${saved}`;
      },
      showAll: "Show all",
      activeTitle: "Active rules",
      activePagingName: "Pages of active rules",
      noActiveMatch: "No active rule matches.",
      savedTitle: "Saved rules",
      savedPagingName: "Pages of saved rules",
      noSavedMatch: "No saved rule matches.",
      emptyTitle: "No fee rules yet",
      emptyDescription: "Paid registration cannot be turned on until a rule is in force.",
    },
  },
};
