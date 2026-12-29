import type { WordsByLanguage } from "../words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";

export type ServiceFeeWords = {
  // The parts that follow the percentage and the flat amount in the line of a rate.
  rateLine: {
    minimum: (amount: string) => string;
    maximum: (amount: string) => string;
  };
  statement: {
    title: string;
    description: string;
    dateColumn: string;
    competitionColumn: string;
    registrationFeeColumn: string;
    rateAtTheTimeColumn: string;
    serviceFeeColumn: string;
    correction: string;
    nameColumn: string;
    approvedRateColumn: string;
    approvedForFeeColumn: string;
    appliesFromColumn: string;
    approvedAtColumn: string;
    notWithheldLead: string;
    recordOnly: string;
    summaryHeading: string;
    totalRecorded: string;
    notBilledYet: string;
    linesHeading: string;
    linesPagingName: string;
    noLinesTitle: string;
    noLinesDescription: string;
    rateApprovalsHeading: string;
    rateApprovalsPagingName: string;
    noRateApprovalsTitle: string;
    noRateApprovalsDescription: string;
    rateApprovalsNote: string;
    feeApprovalsHeading: string;
    feeApprovalsPagingName: string;
    noFeeApprovalsTitle: string;
    noFeeApprovalsDescription: string;
    feeApprovalsNote: string;
  };
  banner: {
    approved: string;
    notApproved: string;
    networkFailed: string;
    changesFrom: (startDate: string) => string;
    pausedSince: (startDate: string) => string;
    scope: (institutionName: string) => string;
    newTerms: (terms: string) => string;
    currentTerms: (terms: string) => string;
    previousTerms: (terms: string) => string;
    approveBefore: (startDate: string) => string;
    receivedUnchanged: string;
    approveButton: string;
    refusals: { fee_rule_consent_stale: string };
  };
  publish: {
    loadingName: string;
    // The load failure of the fee part. The Indonesian side is the sentence the editor writes.
    loadFailed: (indonesianSentence: string) => string;
    noRate: string;
    consentRequired: string;
    breakdownName: string;
    periodColumn: string;
    untilColumn: string;
    paidColumn: string;
    feeColumn: string;
    receivedColumn: string;
    periodName: (periodNumber: number) => string;
    untilRegistrationCloses: string;
    until: (endDate: string) => string;
    cabangName: (cabangTitle: string) => string;
    moneyGoesToInstitution: string;
    // The start of the change stands between these two, in an element of its own.
    changesFromLead: string;
    changesToTerms: (terms: string) => string;
    approveTick: string;
  };
};

export const SERVICE_FEE_WORDS: WordsByLanguage<ServiceFeeWords> = {
  id: {
    rateLine: {
      minimum: (amount) => `, minimal ${amount}`,
      maximum: (amount) => `, maksimal ${amount}`,
    },
    statement: {
      title: INSTITUTION_FRAME_WORDS.id.sections.fees.label,
      description: "Rincian biaya layanan Lombakita yang tercatat atas lembaga Anda.",
      dateColumn: "Tanggal",
      competitionColumn: "Lomba",
      registrationFeeColumn: COMPETITION_PAGE_WORDS.id.registrationFee,
      rateAtTheTimeColumn: "Tarif saat itu",
      serviceFeeColumn: "Biaya layanan",
      correction: "Koreksi",
      nameColumn: "Nama",
      approvedRateColumn: "Tarif disetujui",
      approvedForFeeColumn: "Untuk biaya",
      appliesFromColumn: "Berlaku mulai",
      approvedAtColumn: "Disetujui",
      notWithheldLead: "Biaya layanan tidak dipotong dari transfer peserta.",
      recordOnly:
        "Angka di bawah adalah catatan tagihan, bukan saldo yang kami simpan, dan belum ada penagihan yang berjalan.",
      summaryHeading: "Ringkasan",
      totalRecorded: "Total tercatat",
      notBilledYet: "Belum ditagihkan",
      linesHeading: "Rincian",
      linesPagingName: "Halaman rincian biaya layanan",
      noLinesTitle: "Belum ada biaya layanan",
      noLinesDescription: "Tercatat saat Anda memverifikasi pembayaran peserta pertama.",
      rateApprovalsHeading: "Persetujuan tarif",
      rateApprovalsPagingName: "Halaman persetujuan tarif",
      noRateApprovalsTitle: "Belum ada persetujuan tarif",
      noRateApprovalsDescription:
        "Tercatat saat Anda mengaktifkan pendaftaran berbayar pada sebuah lomba.",
      rateApprovalsNote:
        "Tarif yang Anda setujui sebelum mengaktifkan pendaftaran berbayar, tersimpan apa adanya.",
      feeApprovalsHeading: "Persetujuan biaya layanan",
      feeApprovalsPagingName: "Halaman persetujuan biaya layanan",
      noFeeApprovalsTitle: "Belum ada persetujuan biaya layanan",
      noFeeApprovalsDescription: "Tercatat saat Anda menyetujui perubahan biaya layanan Lombakita.",
      feeApprovalsNote:
        "Biaya layanan baru yang Anda setujui untuk semua lomba lembaga Anda, tersimpan apa adanya.",
    },
    banner: {
      approved: "Biaya baru disetujui.",
      notApproved: "Persetujuan gagal disimpan. Coba lagi.",
      networkFailed: "Terjadi kesalahan jaringan.",
      changesFrom: (startDate) => `Biaya layanan Lombakita berubah mulai ${startDate}`,
      pausedSince: (startDate) =>
        `Pendaftaran berbayar dijeda sejak ${startDate} sampai biaya baru disetujui.`,
      scope: (institutionName) => `Persetujuan berlaku untuk semua lomba ${institutionName}.`,
      newTerms: (terms) => `Biaya baru ${terms}.`,
      currentTerms: (terms) => `Biaya saat ini ${terms}.`,
      previousTerms: (terms) => `Biaya sebelumnya ${terms}.`,
      approveBefore: (startDate) =>
        `Setujui sebelum ${startDate} agar pendaftaran berbayar tetap dibuka.`,
      receivedUnchanged:
        "Pembayaran yang sudah masuk tidak berubah. Tim yang belum mengirim pendaftaran juga menunggu persetujuan ini.",
      approveButton: "Setujui biaya baru",
      refusals: {
        fee_rule_consent_stale:
          "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.",
      },
    },
    publish: {
      loadingName: "Memuat rincian biaya layanan",
      loadFailed: (indonesianSentence) => indonesianSentence,
      noRate:
        "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
      consentRequired:
        "Setujui rincian biaya layanan Lombakita sebelum menerbitkan lomba berbayar.",
      breakdownName: "Rincian per pendaftaran",
      periodColumn: "Gelombang",
      untilColumn: "Berlaku",
      paidColumn: "Dibayar peserta",
      feeColumn: "Biaya layanan Lombakita",
      receivedColumn: "Sisa setelah biaya layanan",
      periodName: (periodNumber) => `Gelombang ${periodNumber}`,
      untilRegistrationCloses: "sampai pendaftaran ditutup",
      until: (endDate) => `sampai ${endDate}`,
      cabangName: (cabangTitle) => `Cabang ${cabangTitle}`,
      moneyGoesToInstitution:
        "Dana peserta masuk langsung ke rekening lembaga Anda. Biaya layanan dicatat sebagai tagihan Lombakita kepada lembaga, bukan dipotong dari transfer peserta.",
      changesFromLead: "Biaya layanan Lombakita berubah mulai",
      changesToTerms: (terms) =>
        `menjadi ${terms}. Setelah lomba terbit, setujui biaya baru di halaman lomba agar pendaftaran berbayar tetap dibuka setelah waktu itu.`,
      approveTick: "Saya menyetujui rincian biaya layanan di atas.",
    },
  },
  en: {
    rateLine: {
      minimum: (amount) => `, minimum ${amount}`,
      maximum: (amount) => `, maximum ${amount}`,
    },
    statement: {
      title: INSTITUTION_FRAME_WORDS.en.sections.fees.label,
      description: "Details of the Lombakita service fees recorded for your institution.",
      dateColumn: "Date",
      competitionColumn: "Competition",
      registrationFeeColumn: COMPETITION_PAGE_WORDS.en.registrationFee,
      rateAtTheTimeColumn: "Rate at the time",
      serviceFeeColumn: "Service fee",
      correction: "Correction",
      nameColumn: "Name",
      approvedRateColumn: "Approved rate",
      approvedForFeeColumn: "For a fee of",
      appliesFromColumn: "Applies from",
      approvedAtColumn: "Approved on",
      notWithheldLead: "The service fee is not taken out of the participants' transfers.",
      recordOnly:
        "The numbers below are a record of what is owed, not a balance that we hold, and nothing is being collected yet.",
      summaryHeading: "Summary",
      totalRecorded: "Total recorded",
      notBilledYet: "Not billed yet",
      linesHeading: "Details",
      linesPagingName: "Service fee detail pages",
      noLinesTitle: "No service fees yet",
      noLinesDescription: "They are recorded when you verify the first payment of a participant.",
      rateApprovalsHeading: "Rate approvals",
      rateApprovalsPagingName: "Rate approval pages",
      noRateApprovalsTitle: "No rate approvals yet",
      noRateApprovalsDescription:
        "They are recorded when you turn on paid registration for a competition.",
      rateApprovalsNote:
        "The rates you approved before you turned on paid registration, kept exactly as they were.",
      feeApprovalsHeading: "Service fee approvals",
      feeApprovalsPagingName: "Service fee approval pages",
      noFeeApprovalsTitle: "No service fee approvals yet",
      noFeeApprovalsDescription:
        "They are recorded when you approve a change to the Lombakita service fee.",
      feeApprovalsNote:
        "The new service fees you approved for all competitions of your institution, kept exactly as they were.",
    },
    banner: {
      approved: "New fee approved.",
      notApproved: "Could not save the approval. Try again.",
      networkFailed: "Something went wrong with the network.",
      changesFrom: (startDate) => `The Lombakita service fee changes on ${startDate}`,
      pausedSince: (startDate) =>
        `Paid registration has been paused since ${startDate}. It stays paused until the new fee is approved.`,
      scope: (institutionName) => `The approval covers all competitions of ${institutionName}.`,
      newTerms: (terms) => `New fee: ${terms}.`,
      currentTerms: (terms) => `Current fee: ${terms}.`,
      previousTerms: (terms) => `Previous fee: ${terms}.`,
      approveBefore: (startDate) =>
        `Approve it before ${startDate} to keep paid registration open.`,
      receivedUnchanged:
        "Payments already received do not change. Teams that have not sent their registration also wait for this approval.",
      approveButton: "Approve the new fee",
      refusals: {
        fee_rule_consent_stale:
          "The service fee has just changed. Reload the page, then check again.",
      },
    },
    publish: {
      loadingName: "Loading the service fee details",
      loadFailed: () => "Could not load the registration fee. Reload the page, then try again.",
      noRate:
        "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
      consentRequired:
        "Approve the Lombakita service fee details before you publish a paid competition.",
      breakdownName: "Details per registration",
      periodColumn: "Fee period",
      untilColumn: "Applies",
      paidColumn: "Paid by the participant",
      feeColumn: "Lombakita service fee",
      receivedColumn: "Left after the service fee",
      periodName: (periodNumber) => `Fee period ${periodNumber}`,
      untilRegistrationCloses: "until registration closes",
      until: (endDate) => `until ${endDate}`,
      cabangName: (cabangTitle) => `Branch ${cabangTitle}`,
      moneyGoesToInstitution:
        "Participants' money goes straight into your institution's account. The service fee is recorded as an amount the institution owes Lombakita and is not taken out of the participants' transfers.",
      changesFromLead: "The Lombakita service fee changes on",
      changesToTerms: (terms) =>
        `to ${terms}. After the competition is published, approve the new fee on the competition page to keep paid registration open after that time.`,
      approveTick: "I approve the service fee details above.",
    },
  },
};
