import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { INBOX_WORDS } from "./inbox-words";

export type InstitutionSectionPath =
  | "competitions"
  | "team"
  | "settings"
  | "verification"
  | "fees"
  | "audit-log";

type SectionWords = { label: string; description: string };

type SectionsWords = Record<Exclude<InstitutionSectionPath, "verification">, SectionWords> & {
  verification: SectionWords & { descriptionWhenVerified: string };
};

type CreateRefusalCode =
  | "recruiter_role_not_verified"
  | "recruiter_tier_insufficient"
  | "recruiter_institution_limit_reached"
  | "institution_invalid_value"
  | "institution_display_name_reserved"
  | "institution_slug_reserved"
  | "institution_create_blocked_trust_removed"
  | "account_deactivated";

type InstitutionFrameWords = {
  sections: SectionsWords;
  sectionsName: string;
  sectionBarName: string;
  dashboardName: string;
  publicViewLink: string;
  create: {
    // The heading of the page and its button read the same words.
    title: string;
    description: string;
    nameLabel: string;
    namePlaceholder: string;
    typeLabel: string;
    typePlaceholder: string;
    typeHelp: string;
    typeHelpLinkName: string;
    typeMissing: string;
    slugLabel: string;
    nameTooShort: string;
    usernameClash: string;
    refusals: Record<CreateRefusalCode, string>;
    failed: string;
    notSent: string;
    creating: string;
    created: string;
    backName: string;
  };
};

export const INSTITUTION_FRAME_WORDS: WordsByLanguage<InstitutionFrameWords> = {
  id: {
    sections: {
      competitions: {
        label: "Lomba",
        description: "Buat, terbitkan, dan tinjau partisipasi lomba.",
      },
      team: {
        label: "Anggota",
        description: "Kelola anggota, peran, dan undangan pengelola.",
      },
      settings: {
        label: "Pengaturan",
        description: "Perbarui identitas institusi dan profil penyelenggara.",
      },
      verification: {
        label: "Centang terverifikasi",
        description: "Dapatkan centang lewat email organisasi, media sosial, atau dokumen.",
        descriptionWhenVerified:
          "Institusi ini sudah terverifikasi. Lihat jalur centang dan riwayatnya.",
      },
      fees: {
        label: "Biaya layanan tercatat",
        description: "Lihat biaya layanan Lombakita yang tercatat atas lembaga Anda.",
      },
      "audit-log": {
        label: "Log audit",
        description: "Telusuri perubahan penting dalam urutan waktu.",
      },
    },
    sectionsName: "Fitur institusi",
    sectionBarName: "Navigasi institusi",
    dashboardName: "Dasbor penyelenggara",
    publicViewLink: "Lihat halaman publik",
    create: {
      title: "Buat institusi",
      description: "Isi identitas institusi. Slug bisa dikosongkan, nanti kami buatkan otomatis.",
      nameLabel: "Nama institusi",
      namePlaceholder: "Contoh: Universitas Nusantara",
      typeLabel: "Jenis institusi",
      typePlaceholder: "Pilih jenis institusi",
      typeHelp:
        "Pilih Pribadi jika Anda menyelenggarakan atas nama sendiri. Nama dan alamat institusi bisa diubah nanti di pengaturan.",
      typeHelpLinkName: "Tentang institusi",
      typeMissing: "Pilih jenis institusi.",
      slugLabel: "Slug",
      nameTooShort: "Nama institusi minimal terdiri dari 2 karakter.",
      usernameClash:
        "Alamat institusi ini sama dengan username sebuah akun. Ubah nama institusi atau isi slug lain.",
      refusals: {
        recruiter_role_not_verified:
          "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat institusi.",
        recruiter_tier_insufficient:
          "Akun Anda belum menjadi penyelenggara terverifikasi. Selesaikan verifikasi penyelenggara untuk dapat membuat institusi.",
        recruiter_institution_limit_reached: "Satu akun hanya dapat memiliki 3 institusi.",
        institution_invalid_value: "Periksa nama institusi dan slug lalu coba lagi.",
        institution_display_name_reserved:
          "Nama institusi ini tidak dapat digunakan. Pilih nama lain.",
        institution_slug_reserved: "Slug ini tidak dapat digunakan. Pilih slug lain.",
        institution_create_blocked_trust_removed:
          "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat membuat institusi baru. Institusi yang sudah Anda kelola tetap ada. Hubungi staf Lombakita lewat halaman Kontak jika ada pertanyaan.",
        account_deactivated: INBOX_WORDS.id.refusals.account_deactivated,
      },
      failed: "Permintaan institusi gagal diproses.",
      notSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
      creating: "Membuat institusi…",
      created: "Institusi berhasil dibuat.",
      backName: "Kembali ke Dasbor penyelenggara",
    },
  },
  en: {
    sections: {
      competitions: {
        label: "Competitions",
        description: "Create and publish competitions and review their participants.",
      },
      team: {
        label: "Members",
        description: "Manage members, roles and invitations for managers.",
      },
      settings: {
        label: "Settings",
        description: "Update the institution identity and the organizer profile.",
      },
      verification: {
        label: "Verified checkmark",
        description: "Get the checkmark through an organization email, social media or documents.",
        descriptionWhenVerified:
          "This institution is already verified. See the checkmark route and its history.",
      },
      fees: {
        label: "Recorded service fees",
        description: "See the Lombakita service fees recorded for your institution.",
      },
      "audit-log": {
        label: "Audit log",
        description: "Browse important changes in order of time.",
      },
    },
    sectionsName: "Institution features",
    sectionBarName: "Institution navigation",
    dashboardName: "Organizer Dashboard",
    publicViewLink: "View public page",
    create: {
      title: "Create institution",
      description:
        "Fill in the identity of the institution. You can leave the slug empty and we will create it automatically.",
      nameLabel: "Institution name",
      namePlaceholder: "Example: Universitas Nusantara",
      typeLabel: "Institution type",
      typePlaceholder: "Choose institution type",
      typeHelp:
        "Choose Personal if you organize in your own name. You can change the institution name and address later in the settings.",
      typeHelpLinkName: "About institutions",
      typeMissing: "Choose an institution type.",
      slugLabel: "Slug",
      nameTooShort: "The institution name needs at least 2 characters.",
      usernameClash:
        "This institution address is the same as the username of an account. Change the institution name or enter another slug.",
      refusals: {
        recruiter_role_not_verified:
          "Verify your organizer account first to create an institution.",
        recruiter_tier_insufficient:
          "Your account is not a verified organizer yet. Complete organizer verification to create an institution.",
        recruiter_institution_limit_reached: "One account can have only 3 institutions.",
        institution_invalid_value: "Check the institution name and the slug, then try again.",
        institution_display_name_reserved:
          "This institution name cannot be used. Choose another name.",
        institution_slug_reserved: "This slug cannot be used. Choose another slug.",
        institution_create_blocked_trust_removed:
          "Staff removed the trusted status of your account, so you cannot create a new institution. The institutions you already manage remain. Contact Lombakita staff through the Contact page if you have questions.",
        account_deactivated: INBOX_WORDS.en.refusals.account_deactivated,
      },
      failed: "Could not process the institution request.",
      notSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
      creating: "Creating the institution…",
      created: "Institution created.",
      backName: "Back to Organizer Dashboard",
    },
  },
};
