import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";

type RepostClaimWords = {
  actionQuestion: string;
  actions: { move: string; take_down: string };
  createInstitutionFirst: string;
  targetLabel: string;
  chooseTargetFirst: string;
  putAddressInBio: string;
  proofLabel: string;
  methods: { organization_email: string; instagram_bio: string; staff_check: string };
  missing: { action: string; target: string; method: string };
  sendButton: string;
  sendFailed: string;
  networkError: string;
  outcomes: { moved: string; taken_down: string; pending: string; disputed: string };
  openCompetition: string;
  languageChangeBody: string;
  sendingLanguageTitle: string;
  sendingLanguageBody: string;
  documents: {
    heading: string;
    count: (count: number, maxDocuments: number) => string;
    // The spoken name of the picker begins with the text of its button.
    pickerName: string;
    pickerButton: string;
    formatsHelp: (limit: string) => string;
    wrongType: string;
    tooLarge: (limit: string) => string;
    uploadFailed: string;
    attached: string;
  };
};

export const REPOST_CLAIM_WORDS: WordsByLanguage<RepostClaimWords> = {
  id: {
    actionQuestion: "Apa yang ingin Anda lakukan?",
    actions: { move: "Pindahkan ke institusi saya", take_down: "Turunkan sekarang" },
    createInstitutionFirst: "Buat institusi dulu, lalu kembali ke halaman ini.",
    targetLabel: "Institusi tujuan",
    chooseTargetFirst: "Pilih institusi tujuan dulu untuk melihat alamatnya.",
    putAddressInBio: "Taruh alamat ini di bio akun sumber:",
    proofLabel: "Bukti",
    methods: {
      organization_email: ORGANIZATION_EMAIL_WORDS.id.fieldLabel,
      instagram_bio: "Bio Instagram",
      staff_check: "Pemeriksaan tim Lombakita dengan dokumen",
    },
    missing: {
      action: "Pilih apa yang ingin Anda lakukan.",
      target: "Pilih institusi tujuan.",
      method: "Pilih bukti.",
    },
    sendButton: "Kirim klaim",
    sendFailed: "Klaim gagal dikirim. Coba lagi.",
    networkError: NETWORK_ERROR_MESSAGE,
    outcomes: {
      moved: "Lomba ini sudah dipindahkan ke institusi Anda.",
      taken_down: "Lomba ini sudah diturunkan.",
      pending: "Klaim Anda menunggu pemeriksaan tim Lombakita.",
      disputed: "Repost ini sudah diklaim. Tim Lombakita akan memeriksa klaim Anda.",
    },
    openCompetition: "Buka lomba",
    languageChangeBody:
      "Setelah bahasa diganti, konfirmasi ini tidak dapat dibuka lagi. Klaim Anda sudah tersimpan.",
    sendingLanguageTitle: "Klaim Anda sedang dikirim",
    sendingLanguageBody: "Tunggu sampai klaim terkirim, lalu ganti bahasa.",
    documents: {
      heading: "Dokumen",
      count: (count, maxDocuments) => `${count} dari ${maxDocuments} dokumen`,
      pickerName: "Unggah dokumen",
      pickerButton: "Unggah",
      formatsHelp: (limit) => `PDF, JPEG, atau PNG, maksimal ${limit} per dokumen.`,
      wrongType: "Dokumen harus berupa PDF, JPEG, atau PNG.",
      tooLarge: (limit) => `Ukuran dokumen melebihi ${limit}.`,
      uploadFailed: "Dokumen gagal diunggah. Coba lagi.",
      attached: "Dokumen terlampir.",
    },
  },
  en: {
    actionQuestion: "What would you like to do?",
    actions: { move: "Move it to my institution", take_down: "Take it down" },
    createInstitutionFirst: "Create an institution first, then come back to this page.",
    targetLabel: "Destination institution",
    chooseTargetFirst: "Choose the destination institution first to see its address.",
    putAddressInBio: "Put this address in the bio of the source account:",
    proofLabel: "Type of proof",
    methods: {
      organization_email: ORGANIZATION_EMAIL_WORDS.en.fieldLabel,
      instagram_bio: "Instagram bio",
      staff_check: "Check by Lombakita staff, with documents",
    },
    missing: {
      action: "Choose what you would like to do.",
      target: "Choose the destination institution.",
      method: "Choose a type of proof.",
    },
    sendButton: "Send claim",
    sendFailed: "Could not send the claim. Try again.",
    networkError: "Could not send the request because of a connection problem.",
    outcomes: {
      moved: "This competition has been moved to your institution.",
      taken_down: "This competition has been taken down.",
      pending: "Your claim is waiting for a check by Lombakita staff.",
      disputed: "This repost has already been claimed. Lombakita staff will check your claim.",
    },
    openCompetition: "Open competition",
    languageChangeBody:
      "After the change, this confirmation cannot be opened again. Your claim is already saved.",
    sendingLanguageTitle: "Your claim is being sent",
    sendingLanguageBody: "Wait until the claim has been sent, then change the language.",
    documents: {
      heading: "Documents",
      count: (count, maxDocuments) =>
        `${count} of ${maxDocuments} ${maxDocuments === 1 ? "document" : "documents"}`,
      pickerName: "Choose file to upload a document",
      pickerButton: "Choose file",
      formatsHelp: (limit) =>
        `In one of these formats: PDF, JPEG or PNG. Max. ${limit} per document.`,
      wrongType: "The document must be in one of these formats: PDF, JPEG or PNG.",
      tooLarge: (limit) => `The document is larger than ${limit}.`,
      uploadFailed: "Could not upload the document. Try again.",
      attached: "Document attached.",
    },
  },
};
