import type { RepostOptionLabels } from "@/components/reposts/repost-form-options";
import type { ContactRowLabels } from "@/components/competitions/contact-rows-editor";
import {
  SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE,
  STAFF_TAKEDOWN_LINKS_HELP,
} from "@/lib/reposts/repost-source-fields";
import type { WordsByLanguage } from "../words";

type RepostFormWords = {
  optionLabels: RepostOptionLabels;
  page: {
    newTitle: string;
    untitledTitle: string;
    ownListName: string;
    backToList: string;
    backToAddCompetition: string;
    seeCompetitionList: string;
    claimedNotice: string;
    takenDownNotice: string;
  };
  form: {
    postAsOwnAccount: string;
    nothingToSave: string;
    titleNeeded: string;
    titleNeededToSave: string;
    liveNotice: string;
    seeListing: string;
    saveButton: string;
    publishButton: string;
    takeDownButton: string;
    deleteDraftButton: string;
    saveFailed: string;
    publishFailed: string;
    takedownFailed: string;
    deleteFailed: string;
    saved: string;
    savedAsDraft: string;
    published: string;
    takenDown: string;
    draftDeleted: string;
    readingApplied: string;
    publishing: string;
    savingDraft: string;
    leaving: string;
    languageChangeBody: string;
  };
  takedownDialog: {
    title: string;
    posterBody: string;
    offPublicPages: string;
    linksHelp: string;
    reasonLabel: string;
    reasonRequired: string;
    cancel: string;
    confirm: string;
  };
  deleteDialog: {
    title: string;
    body: string;
    cancel: string;
    confirm: string;
  };
  fields: {
    lockedByClaim: string;
    aboutHeading: string;
    sourceAccountHelp: string;
    noPublicLinkHelp: string;
    sourcePostPrivateHelp: string;
    organizerHeading: string;
    sourcePostHeading: string;
    captionLabel: string;
    captionHint: string;
    postAsLabel: string;
    organizerNeededHelp: string;
    typedWebsiteClaim: string;
    contactsHint: (limit: number) => string;
    contactLimit: (limit: number) => string;
    contactLabels: ContactRowLabels;
    ownCheckMark: string;
    ownCheckSentence: string;
  };
  branches: {
    hint: (limit: number) => string;
    onlyName: string;
    onlyScheduleRow: string;
    closePassed: string;
    onlyClosePassed: string;
    moveLeftName: string;
    moveRightName: string;
    removeDialog: {
      title: (branchNumber: number) => string;
      liveBody: string;
      draftBody: string;
      cancel: string;
      confirm: string;
    };
    linkOrInstructionsHint: string;
    instructionsHint: string;
    placeRow: string;
    venueLabel: string;
    priceNamePlaceholder: string;
    // The last day is null for dates of a single day.
    eventDates: (firstDay: string, lastDay: string | null) => string;
    deleteEventDates: string;
    deleteEventDatesName: string;
    topicsEmpty: string;
    prizeLimit: (limit: number) => string;
    prizeName: (position: number) => string;
    prizeText: (position: number) => string;
  };
  stages: {
    heading: string;
    hint: string;
    add: string;
    startLabel: string;
    endLabel: string;
    nameLabel: string;
    removeName: (number: number) => string;
  };
  guidebooks: {
    heading: string;
    hint: string;
    limit: (limit: number) => string;
    nameLabel: string;
    namePlaceholder: string;
    linkLabel: string;
    addLink: string;
    uploadFile: string;
    rules: string;
    // The names of the staff dialogs, where one entry holds no number.
    viewName: string;
    deleteName: string;
    numberedViewName: (number: number) => string;
    removeName: (number: number) => string;
    uploadedLead: string;
    uploadFailed: string;
    notKept: (fileName: string, limit: number) => string;
  };
};

export const REPOST_FORM_WORDS: WordsByLanguage<RepostFormWords> = {
  id: {
    optionLabels: {
      otherPlatform: "Lainnya",
      free: "Gratis",
      paid: "Berbayar",
      feeNotStated: "Tidak disebutkan",
      perPerson: "Per orang",
      perTeam: "Per tim",
    },
    page: {
      newTitle: "Repost baru",
      untitledTitle: "Repost tanpa judul",
      ownListName: "Repost saya",
      backToList: "Kembali ke daftar repost",
      backToAddCompetition: "Kembali ke Tambah lomba",
      seeCompetitionList: "Lihat daftar lomba",
      claimedNotice: "Repost ini sudah diklaim penyelenggara dan tidak bisa diubah dari sini.",
      takenDownNotice: "Repost ini sudah diturunkan dan tidak bisa diubah.",
    },
    form: {
      postAsOwnAccount: "Akun saya (nama tidak ditampilkan)",
      nothingToSave: "Belum ada isian yang bisa disimpan.",
      titleNeeded: "Judul wajib diisi.",
      titleNeededToSave:
        "Judul wajib diisi untuk menyimpan. Isian di halaman ini akan hilang jika Anda keluar.",
      liveNotice: "Repost ini tayang. Perubahan langsung terlihat di halaman publik.",
      seeListing: "Lihat listing",
      saveButton: "Simpan",
      publishButton: "Tayangkan",
      takeDownButton: "Turunkan",
      deleteDraftButton: "Hapus Draf",
      saveFailed: "Gagal menyimpan repost. Coba lagi.",
      publishFailed: "Gagal menayangkan repost. Coba lagi.",
      takedownFailed: "Gagal menurunkan repost. Coba lagi.",
      deleteFailed: "Gagal menghapus draf. Coba lagi.",
      saved: "Repost tersimpan.",
      savedAsDraft: "Repost tersimpan sebagai draf.",
      published: "Repost tayang.",
      takenDown: "Repost diturunkan.",
      draftDeleted: "Draf dihapus.",
      readingApplied: "Isian dari postingan dipakai. Periksa lalu simpan.",
      publishing: "Menayangkan repost",
      savingDraft: "Menyimpan draf",
      leaving: "Keluar",
      languageChangeBody:
        "Halaman ini akan dimuat ulang. Isian yang belum disimpan, keterangan postingan dan hasil Isian AI yang belum dipakai akan hilang.",
    },
    takedownDialog: {
      title: "Turunkan repost ini?",
      posterBody: "Info lomba ini hilang dari Lombakita dan tidak bisa ditayangkan lagi.",
      offPublicPages: "Repost turun dari halaman publik.",
      linksHelp: STAFF_TAKEDOWN_LINKS_HELP,
      reasonLabel: "Alasan",
      reasonRequired: "Isi alasan penurunan.",
      cancel: "Batal",
      confirm: "Turunkan repost",
    },
    deleteDialog: {
      title: "Hapus draf ini?",
      body: "Draf ini dihapus dan tautannya bebas dipakai lagi.",
      cancel: "Batal",
      confirm: "Hapus Draf",
    },
    fields: {
      lockedByClaim: SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE,
      aboutHeading: "Tentang lomba",
      sourceAccountHelp: "Untuk WhatsApp, isi nama grup atau saluran, bukan nomor pribadi.",
      noPublicLinkHelp: "Siaran WhatsApp tidak punya tautan publik.",
      sourcePostPrivateHelp: "Tidak ditampilkan di halaman lomba.",
      organizerHeading: "Penyelenggara",
      sourcePostHeading: "Postingan sumber",
      captionLabel: "Keterangan postingan",
      captionHint: "Tempel keterangan dari postingan di sini. Teks ini tidak disimpan di listing.",
      postAsLabel: "Posting sebagai",
      organizerNeededHelp: "Isi nama atau akun penyelenggara sebelum menayangkan.",
      typedWebsiteClaim: "Pemilik email di alamat ini bisa langsung mengklaim repost ini.",
      contactsHint: (limit) => `Orang yang bisa dihubungi, sebanyak-banyaknya ${limit}.`,
      contactLimit: (limit) => `Paling banyak ${limit} kontak`,
      contactLabels: {
        name: (position) => `Nama kontak ${position}`,
        phone: (position) => `Telepon kontak ${position}`,
        role: (position) => `Peran kontak ${position}`,
      },
      ownCheckMark: "Cek sendiri",
      ownCheckSentence:
        "Pembaca tidak bisa memastikan isian bertanda Cek sendiri. Bandingkan dengan postingannya.",
    },
    branches: {
      hint: (limit) =>
        `Satu cabang untuk setiap lomba yang disebut di post, sebanyak-banyaknya ${limit}.`,
      onlyName: "Nama lomba",
      onlyScheduleRow: "Jadwal",
      closePassed:
        "Tanggal penutupan cabang ini sudah lewat. Periksa apakah post ini masih berlaku.",
      onlyClosePassed:
        "Tanggal penutupan pendaftaran sudah lewat. Periksa apakah post ini masih berlaku.",
      moveLeftName: "Geser cabang ke kiri",
      moveRightName: "Geser cabang ke kanan",
      removeDialog: {
        title: (branchNumber) => `Hapus cabang ${branchNumber}?`,
        liveBody: "Cabang ini hilang dari halaman publik setelah Anda menekan Simpan.",
        draftBody: "Semua isian cabang ini ikut terhapus.",
        cancel: "Batal",
        confirm: "Hapus cabang",
      },
      linkOrInstructionsHint:
        "Sebelum tayang, setiap cabang perlu tautan pendaftaran atau cara/ketentuan mendaftar.",
      instructionsHint:
        'Tulis syarat sebelum mendaftar dan cara lain untuk mendaftar. Contoh: follow akun penyelenggara, lalu beri komentar "Ikut" di postingan ini.',
      placeRow: "Tempat",
      venueLabel: "Tempat",
      priceNamePlaceholder: "Reguler",
      eventDates: (firstDay, lastDay) =>
        `Pelaksanaan: ${lastDay === null ? firstDay : `${firstDay} sampai ${lastDay}`}`,
      deleteEventDates: "Hapus",
      deleteEventDatesName: "Hapus tanggal pelaksanaan",
      topicsEmpty: "Topik masih kosong dan akan tercatat sebagai Tidak disebut.",
      prizeLimit: (limit) => `Paling banyak ${limit} baris hadiah`,
      prizeName: (position) => `Nama hadiah ${position}`,
      prizeText: (position) => `Hadiah ${position}`,
    },
    stages: {
      heading: "Jadwal lain",
      hint: "Untuk tanggal lain di postingan, misalnya technical meeting atau final.",
      add: "Jadwal",
      nameLabel: "Nama jadwal",
      startLabel: "Tanggal mulai",
      endLabel: "Tanggal selesai",
      removeName: (number) => `Hapus jadwal ${number}`,
    },
    guidebooks: {
      heading: "Dokumen lomba",
      hint: "Berlaku untuk seluruh lomba, misalnya buku panduan, poster A3 atau twibbon. Beri nama setiap dokumen jika ada lebih dari satu, misalnya nama cabangnya.",
      limit: (limit) => `Paling banyak ${limit} dokumen lomba`,
      nameLabel: "Nama",
      namePlaceholder: "Dokumen lomba",
      linkLabel: "Tautan",
      addLink: "Tautan",
      uploadFile: "Berkas",
      rules: "PDF atau DOCX, maksimal 10 MB.",
      viewName: "Lihat berkas dokumen lomba",
      deleteName: "Hapus berkas dokumen lomba",
      numberedViewName: (number) => `Lihat berkas dokumen lomba ${number}`,
      removeName: (number) => `Hapus dokumen lomba ${number}`,
      uploadedLead: "Diunggah",
      uploadFailed: "Dokumen lomba gagal diunggah. Coba lagi.",
      notKept: (fileName, limit) =>
        `Berkas ${fileName} tidak tersimpan karena sudah ada ${limit} dokumen lomba. Hapus salah satu, lalu unggah lagi.`,
    },
  },
  en: {
    optionLabels: {
      otherPlatform: "Other",
      free: "Free",
      paid: "Paid",
      feeNotStated: "Not stated",
      perPerson: "Per person",
      perTeam: "Per team",
    },
    page: {
      newTitle: "New repost",
      untitledTitle: "Untitled repost",
      ownListName: "My reposts",
      backToList: "Back to the repost list",
      backToAddCompetition: "Back to Add a competition",
      seeCompetitionList: "See the competition list",
      claimedNotice:
        "This repost has been claimed by the organizer and cannot be changed from here.",
      takenDownNotice: "This repost has been taken down and cannot be changed.",
    },
    form: {
      postAsOwnAccount: "My account (name not shown)",
      nothingToSave: "There is nothing filled in to save yet.",
      titleNeeded: "The title is required.",
      titleNeededToSave:
        "A title is required to save. What you filled in on this page will be lost if you leave.",
      liveNotice: "This repost is live. Changes show on the public page right away.",
      seeListing: "See listing",
      saveButton: "Save",
      publishButton: "Publish",
      takeDownButton: "Take down",
      deleteDraftButton: "Delete draft",
      saveFailed: "Could not save the repost. Try again.",
      publishFailed: "Could not publish the repost. Try again.",
      takedownFailed: "Could not take down the repost. Try again.",
      deleteFailed: "Could not delete the draft. Try again.",
      saved: "Repost saved.",
      savedAsDraft: "Repost saved as a draft.",
      published: "Repost is live.",
      takenDown: "Repost taken down.",
      draftDeleted: "Draft deleted.",
      readingApplied: "The entries from the post are filled in. Check them, then save.",
      publishing: "Publishing the repost",
      savingDraft: "Saving the draft",
      leaving: "Leaving",
      languageChangeBody:
        "This page will load again. Entries you have not saved, the post caption and an AI Fill result you have not used will be lost.",
    },
    takedownDialog: {
      title: "Take down this repost?",
      posterBody: "This competition info disappears from Lombakita and cannot be published again.",
      offPublicPages: "The repost is taken off the public pages.",
      linksHelp:
        "The links of this repost can be used again right away, unless the repost has been claimed or a takedown request is still waiting.",
      reasonLabel: "Reason",
      reasonRequired: "Enter the reason for the takedown.",
      cancel: "Go back",
      confirm: "Take down repost",
    },
    deleteDialog: {
      title: "Delete this draft?",
      body: "This draft is deleted and its links can be used again.",
      cancel: "Go back",
      confirm: "Delete draft",
    },
    fields: {
      lockedByClaim: "These fields are locked while there is a claim on this competition info.",
      aboutHeading: "About the competition",
      sourceAccountHelp:
        "For WhatsApp, enter the name of the group or channel, not a personal number.",
      noPublicLinkHelp: "A WhatsApp broadcast has no public link.",
      sourcePostPrivateHelp: "Not shown on the competition page.",
      organizerHeading: "Organizer",
      sourcePostHeading: "Source post",
      captionLabel: "Post caption",
      captionHint: "Paste the caption of the post here. This text is not saved in the listing.",
      postAsLabel: "Post as",
      organizerNeededHelp: "Fill in the organizer name or account before you publish.",
      typedWebsiteClaim: "Someone with an email at this address can claim this repost at once.",
      contactsHint: (limit) =>
        limit === 1
          ? "One person who can be contacted."
          : `People who can be contacted, up to ${limit}.`,
      contactLimit: (limit) => (limit === 1 ? "Up to 1 contact" : `Up to ${limit} contacts`),
      contactLabels: {
        name: (position) => `Contact name ${position}`,
        phone: (position) => `Contact phone ${position}`,
        role: (position) => `Contact role ${position}`,
      },
      ownCheckMark: "Check yourself",
      ownCheckSentence:
        "The reader cannot be sure of the fields marked Check yourself. Compare them with the post.",
    },
    branches: {
      hint: (limit) =>
        limit === 1
          ? "One branch for the competition that the post names."
          : `One branch for each competition that the post names, up to ${limit}.`,
      onlyName: "Competition name",
      onlyScheduleRow: "Schedule",
      closePassed:
        "The closing date of this branch has passed. Check whether this post still applies.",
      onlyClosePassed:
        "The registration closing date has passed. Check whether this post still applies.",
      moveLeftName: "Move branch left",
      moveRightName: "Move branch right",
      removeDialog: {
        title: (branchNumber) => `Delete branch ${branchNumber}?`,
        liveBody: "This branch disappears from the public page after you press Save.",
        draftBody: "Everything filled in for this branch is deleted as well.",
        cancel: "Go back",
        confirm: "Delete branch",
      },
      linkOrInstructionsHint:
        "Before it goes live, each branch needs a registration link or registration steps and terms.",
      instructionsHint:
        'Write the conditions before registering and any other way to register. Example: follow the organizer\'s account, then comment "Ikut" on this post.',
      placeRow: "Place",
      venueLabel: "Venue",
      priceNamePlaceholder: "Regular",
      eventDates: (firstDay, lastDay) =>
        `Event: ${lastDay === null ? firstDay : `${firstDay} to ${lastDay}`}`,
      deleteEventDates: "Delete",
      deleteEventDatesName: "Delete event dates",
      topicsEmpty: "Topics are still empty and will be saved as Not stated.",
      prizeLimit: (limit) => `Up to ${limit} prize rows`,
      prizeName: (position) => `Prize name ${position}`,
      prizeText: (position) => `Prize ${position}`,
    },
    stages: {
      heading: "Other dates",
      hint: "For other dates in the post, such as a technical meeting or the final.",
      add: "Date",
      nameLabel: "Date name",
      startLabel: "Start date",
      endLabel: "End date",
      removeName: (number) => `Delete date ${number}`,
    },
    guidebooks: {
      heading: "Competition documents",
      hint: "These hold for the whole competition, for example a guidebook, an A3 poster or a twibbon. Name each document when there is more than one, for example after its branch.",
      limit: (limit) => `Up to ${limit} competition documents`,
      nameLabel: "Name",
      namePlaceholder: "Competition document",
      linkLabel: "Link",
      addLink: "Link",
      uploadFile: "File",
      rules: "PDF or DOCX. Max. 10 MB.",
      viewName: "View competition document file",
      deleteName: "Delete competition document file",
      numberedViewName: (number) => `View competition document file ${number}`,
      removeName: (number) => `Delete competition document ${number}`,
      uploadedLead: "Uploaded",
      uploadFailed: "Could not upload the competition document. Try again.",
      notKept: (fileName, limit) =>
        `The file ${fileName} was not kept because there are already ${limit} competition documents. Delete one, then upload it again.`,
    },
  },
};
