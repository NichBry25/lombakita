import { RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import { QRIS_FORMAT_HINT } from "@/lib/finance/qris-file";
import type { ChargingBlocker } from "@/server/finance/charging-readiness";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";

type RefusalAction = "grant" | "save" | "view";

type PaymentDetailsRefusalCode =
  | "rate_limited"
  | "forbidden"
  | "payment_instructions_qris_format_unsupported"
  | "payment_instructions_qris_size_invalid"
  | "payment_instructions_upload_unavailable"
  | "payment_instructions_qris_missing"
  | "payment_instructions_view_unavailable"
  | "payment_instructions_incomplete"
  | "payment_instructions_qris_key_invalid"
  | "payment_instructions_blocked_trust_removed";

export type PaymentDetailsWords = {
  loadingName: string;
  heading: string;
  checkNumberLead: string;
  moneyGoesStraight: string;
  paymentRulesLink: string;
  fillOneOfBoth: string;
  bankNameLabel: string;
  accountNumberLabel: string;
  accountNumberHelp: string;
  accountHolderLabel: string;
  accountHolderHelp: string;
  chooseQrisFile: string;
  qrisOnFile: string;
  noQrisYet: string;
  viewQrisName: string;
  viewQris: string;
  qrisHelp: (sizeLimit: string) => string;
  noteLabel: string;
  notePlaceholder: string;
  refusals: Record<PaymentDetailsRefusalCode, string>;
  fallbacks: Record<RefusalAction, string>;
  qrisNotOpened: string;
  qrisEmpty: string;
  qrisTooLarge: (size: string, sizeLimit: string) => string;
  qrisNotStored: string;
  qrisUploaded: string;
  qrisNotUploaded: string;
  saved: string;
  notSaved: string;
  readiness: {
    blockedLead: string;
    publishedStaysLive: string;
    // What is missing, and the link or the sentence that says who settles it.
    blockers: Record<ChargingBlocker, { what: string; action: string }>;
    staffPaymentDetails: string;
  };
};

const ENGLISH_QRIS_FORMATS = "PNG, JPG or WEBP";

export const PAYMENT_DETAILS_WORDS: WordsByLanguage<PaymentDetailsWords> = {
  id: {
    loadingName: "Memuat informasi pembayaran",
    heading: "Informasi pembayaran",
    checkNumberLead: "Periksa nomor rekening sebelum menyimpan.",
    moneyGoesStraight:
      "Dana peserta masuk langsung ke rekening ini, dan transfer ke rekening yang salah tidak dapat ditarik kembali.",
    paymentRulesLink: "Baca ketentuan pembayaran",
    fillOneOfBoth:
      "Isi rekening bank, unggah QRIS, atau keduanya. Lomba berbayar hanya dapat dibuka setelah salah satunya terisi.",
    bankNameLabel: "Nama bank",
    accountNumberLabel: CANDIDATE_PAYMENT_WORDS.id.accountNumberLabel,
    accountNumberHelp: "Tulis tanpa spasi atau tanda hubung.",
    accountHolderLabel: "Nama pemilik rekening",
    accountHolderHelp:
      "Harus sama persis dengan nama pada rekening, agar peserta yakin tidak salah tujuan.",
    chooseQrisFile: "Unggah",
    qrisOnFile: "QRIS tersimpan. Unggah lagi untuk mengganti.",
    noQrisYet: "Belum ada QRIS.",
    viewQrisName: "Lihat QRIS",
    viewQris: "Lihat",
    qrisHelp: (sizeLimit) =>
      `${QRIS_FORMAT_HINT}, maks ${sizeLimit}. Unggah gambar utuh, karena QRIS yang terpotong tidak dapat dipindai.`,
    noteLabel: "Catatan untuk peserta",
    notePlaceholder: "Cantumkan nama lengkap dan nama lomba pada berita transfer.",
    refusals: {
      rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      forbidden: "Hanya pemilik institusi yang dapat mengatur informasi pembayaran.",
      payment_instructions_qris_format_unsupported: `Format tidak didukung. Gunakan ${QRIS_FORMAT_HINT}.`,
      payment_instructions_qris_size_invalid: RELOAD_THEN_UPLOAD_MESSAGE,
      payment_instructions_upload_unavailable:
        "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      payment_instructions_qris_missing: "Belum ada QRIS yang tersimpan.",
      payment_instructions_view_unavailable: "QRIS sedang tidak dapat dibuka. Coba lagi nanti.",
      payment_instructions_incomplete:
        "Isi nama bank, nomor rekening, dan nama pemilik rekening, atau unggah QRIS.",
      payment_instructions_qris_key_invalid:
        "Berkas QRIS tidak valid. Unggah ulang QRIS lalu simpan.",
      payment_instructions_blocked_trust_removed:
        "Status tepercaya akun Anda dicabut staf, jadi informasi pembayaran tidak dapat Anda ubah. Minta pemilik lain di institusi ini mengubahnya, atau hubungi staf Lombakita lewat halaman Kontak.",
    },
    fallbacks: {
      grant: "QRIS gagal diunggah. Coba lagi.",
      save: "Informasi pembayaran gagal disimpan. Coba lagi.",
      view: "QRIS gagal dibuka. Coba lagi.",
    },
    qrisNotOpened: "QRIS gagal dibuka karena gangguan koneksi.",
    qrisEmpty: CANDIDATE_PAYMENT_WORDS.id.emptyFile,
    qrisTooLarge: (size, sizeLimit) => `Berkas terlalu besar (${size}). Maksimal ${sizeLimit}.`,
    qrisNotStored: "QRIS gagal diunggah ke penyimpanan.",
    qrisUploaded: "QRIS terunggah. Simpan untuk menerapkannya.",
    qrisNotUploaded: "QRIS gagal diunggah karena gangguan koneksi.",
    saved: "Informasi pembayaran disimpan.",
    notSaved: "Informasi pembayaran gagal disimpan karena gangguan koneksi.",
    readiness: {
      blockedLead: "Pendaftaran berbayar belum dapat diaktifkan.",
      publishedStaysLive: "Lomba yang terbit tetap tayang dan tidak diturunkan.",
      blockers: {
        institution_unverified: {
          what: "Institusi ini belum terverifikasi.",
          action: "Ajukan verifikasi",
        },
        payment_instructions_missing: {
          what: "Informasi pembayaran belum diisi.",
          action: "Isi informasi pembayaran",
        },
        fee_rule_not_in_force: {
          what: "Tarif layanan Lombakita belum dikonfigurasi.",
          action: "Hubungi tim Lombakita.",
        },
        fee_rule_consent_missing: {
          what: "Ada lomba berbayar yang menunggu persetujuan biaya layanan baru.",
          action: "Buka daftar lomba",
        },
      },
      staffPaymentDetails: "Pemilik institusi mengisi informasi pembayaran di Pengaturan.",
    },
  },
  en: {
    loadingName: "Loading payment details",
    heading: "Payment details",
    checkNumberLead: "Check the account number before you save.",
    moneyGoesStraight:
      "Participants' money goes straight into this account, and a transfer to the wrong account cannot be taken back.",
    paymentRulesLink: "Read the payment rules",
    fillOneOfBoth:
      "Fill in a bank account, upload a QRIS or do both. A paid competition can only open after one of them is filled in.",
    bankNameLabel: "Bank name",
    accountNumberLabel: CANDIDATE_PAYMENT_WORDS.en.accountNumberLabel,
    accountNumberHelp: "Write it without spaces or hyphens.",
    accountHolderLabel: "Account holder name",
    accountHolderHelp:
      "It must match the name on the account exactly, so that participants know they are paying the right party.",
    chooseQrisFile: "Choose file",
    qrisOnFile: "QRIS saved. Choose another file to replace it.",
    noQrisYet: "No QRIS yet.",
    viewQrisName: "View QRIS",
    viewQris: "View",
    qrisHelp: (sizeLimit) =>
      `${ENGLISH_QRIS_FORMATS}, max. ${sizeLimit}. Upload the whole image, because a cropped QRIS cannot be scanned.`,
    noteLabel: "Note for participants",
    notePlaceholder: "Write your full name and the competition name in the transfer note.",
    refusals: {
      rate_limited: "Too many upload requests. Try again in a few minutes.",
      forbidden: "Only an owner of the institution can set the payment details.",
      payment_instructions_qris_format_unsupported: `This format is not supported. Use one of these formats: ${ENGLISH_QRIS_FORMATS}.`,
      payment_instructions_qris_size_invalid: "Reload the page, then upload the file again.",
      payment_instructions_upload_unavailable:
        "File uploads are not available right now. Try again later.",
      payment_instructions_qris_missing: "There is no saved QRIS yet.",
      payment_instructions_view_unavailable:
        "The QRIS cannot be opened right now. Try again later.",
      payment_instructions_incomplete:
        "Fill in the bank name, account number and account holder name, or upload a QRIS.",
      payment_instructions_qris_key_invalid:
        "The QRIS file is not valid. Upload the QRIS again, then save.",
      payment_instructions_blocked_trust_removed:
        "Staff removed the trusted status of your account, so you cannot change the payment details. Ask another owner of this institution to change them, or contact Lombakita staff through the Contact page.",
    },
    fallbacks: {
      grant: "Could not upload the QRIS. Try again.",
      save: "Could not save the payment details. Try again.",
      view: "Could not open the QRIS. Try again.",
    },
    qrisNotOpened: "Could not open the QRIS because of a connection problem.",
    qrisEmpty: CANDIDATE_PAYMENT_WORDS.en.emptyFile,
    qrisTooLarge: (size, sizeLimit) =>
      `The file is too large (${size}). The maximum is ${sizeLimit}.`,
    qrisNotStored: "Could not upload the QRIS to storage.",
    qrisUploaded: "QRIS uploaded. Save to apply it.",
    qrisNotUploaded: "Could not upload the QRIS because of a connection problem.",
    saved: "Payment details saved.",
    notSaved: "Could not save the payment details because of a connection problem.",
    readiness: {
      blockedLead: "Paid registration cannot be turned on yet.",
      publishedStaysLive: "Published competitions stay live and are not taken down.",
      blockers: {
        institution_unverified: {
          what: "This institution is not verified yet.",
          action: "Request verification",
        },
        payment_instructions_missing: {
          what: "The payment details are not filled in yet.",
          action: "Fill in the payment details",
        },
        fee_rule_not_in_force: {
          what: "The Lombakita service fee rate is not set up yet.",
          action: "Contact Lombakita staff.",
        },
        fee_rule_consent_missing: {
          what: "A paid competition is waiting for the approval of a new service fee.",
          action: "Open the competition list",
        },
      },
      staffPaymentDetails: `An owner of the institution fills in the payment details in ${INSTITUTION_FRAME_WORDS.en.sections.settings.label}.`,
    },
  },
};
