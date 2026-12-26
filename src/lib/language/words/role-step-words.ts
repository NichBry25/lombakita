import type { VerifiableRole } from "@/server/auth/role-verification";
import type { WordsByLanguage } from "../words";

type RoleStepWords = {
  googleSignUpHeading: string;
  // The two halves of a sentence that shows the person's email address in its own element.
  googleSignedInNotice: { beforeEmail: string; afterEmail: string };
  googleSessionExpired: string;
  candidateDetailsIncomplete: string;
  googleAccountConflict: string;
  googleSignUpFailed: string;
  googleSignUpFailedOffline: string;

  roleHeadings: Record<VerifiableRole, string>;
  roleCheckHeading: string;
  // The words around the three code elements that name the address parameter and its two values.
  unknownRole: { beforeParameter: string; beforeChoices: string; betweenChoices: string };

  roleAlreadyVerified: string;
  accountNotFound: string;
  roleNotAllowed: string;
  verificationFailedOffline: string;
  trustedAccountNotice: string;
  registeredContactNote: string;
  registeredNameLabel: string;
  registeredPhoneLabel: string;
  staffCheckHelp: string;
  beforeTrustGuideLink: string;
  trustGuideLinkName: string;
  startOrganizingButton: string;
};

export const ROLE_STEP_WORDS: WordsByLanguage<RoleStepWords> = {
  id: {
    googleSignUpHeading: "Selesaikan pendaftaran dengan Google",
    googleSignedInNotice: {
      beforeEmail: "Anda masuk sebagai ",
      afterEmail: ". Akun baru dibuat setelah data Anda lengkap.",
    },
    googleSessionExpired:
      "Sesi Google sudah kedaluwarsa atau tidak valid. Silakan masuk dengan Google lagi.",
    candidateDetailsIncomplete:
      "Data kandidat belum lengkap atau tidak valid. Periksa kembali isian Anda.",
    googleAccountConflict:
      "Akun untuk email ini sudah ada. Coba masuk dengan metode yang sudah terdaftar.",
    googleSignUpFailed: "Pendaftaran dengan Google gagal. Silakan coba lagi.",
    googleSignUpFailedOffline:
      "Pendaftaran dengan Google gagal karena gangguan koneksi atau server. Coba lagi.",

    roleHeadings: {
      candidate: "Daftar sebagai kandidat",
      recruiter: "Mulai menyelenggarakan lomba",
    },
    roleCheckHeading: "Verifikasi peran",
    unknownRole: {
      beforeParameter: "Parameter ",
      beforeChoices: " tidak valid. Gunakan ",
      betweenChoices: " atau ",
    },

    roleAlreadyVerified: "Akun Anda sudah terverifikasi untuk peran ini.",
    accountNotFound: "Akun tidak ditemukan. Masuk lagi lalu coba lagi.",
    roleNotAllowed: "Akun ini tidak dapat menambah peran kandidat atau penyelenggara.",
    verificationFailedOffline:
      "Verifikasi gagal karena gangguan koneksi. Periksa jaringan Anda lalu coba lagi.",
    trustedAccountNotice: "Akun Anda tepercaya. Lomba yang Anda terbitkan langsung tayang.",
    registeredContactNote: "Nama dan nomor ponsel diambil dari data pendaftaran Anda.",
    registeredNameLabel: "Nama",
    registeredPhoneLabel: "Nomor ponsel",
    staffCheckHelp:
      "Pakai email dengan domain organisasi agar lomba Anda langsung tayang tanpa menunggu pemeriksaan staf. Jika tidak menggunakan email organisasi yang terkonfirmasi, lomba pertama Anda akan diperiksa staf terlebih dahulu sebelum tayang. ",
    beforeTrustGuideLink: "Baca ",
    trustGuideLinkName: "cara kerja status tepercaya",
    startOrganizingButton: "Mulai menyelenggarakan",
  },
  en: {
    googleSignUpHeading: "Finish signing up with Google",
    googleSignedInNotice: {
      beforeEmail: "You are signing in as ",
      afterEmail: ". Your account will be created only after your details are complete.",
    },
    googleSessionExpired:
      "The Google session has expired or is not valid. Sign in with Google again.",
    candidateDetailsIncomplete:
      "The candidate details are incomplete or not valid. Check your entries again.",
    googleAccountConflict:
      "An account for this email already exists. Try signing in with the method it was registered with.",
    googleSignUpFailed: "Sign-up with Google failed. Try again.",
    googleSignUpFailedOffline:
      "Sign-up with Google failed because of a connection or server problem. Try again.",

    roleHeadings: {
      candidate: "Sign up as a candidate",
      recruiter: "Start organizing competitions",
    },
    roleCheckHeading: "Role verification",
    unknownRole: {
      beforeParameter: "The parameter ",
      beforeChoices: " is not valid. Use ",
      betweenChoices: " or ",
    },

    roleAlreadyVerified: "Your account is already verified for this role.",
    accountNotFound: "The account was not found. Sign in again, then try again.",
    roleNotAllowed: "This account cannot add a candidate or organizer role.",
    verificationFailedOffline:
      "Verification failed because of a connection problem. Check your network, then try again.",
    trustedAccountNotice:
      "Your account is trusted. The competitions you publish go live right away.",
    registeredContactNote: "Your name and phone number come from your sign-up details.",
    registeredNameLabel: "Name",
    registeredPhoneLabel: "Phone number",
    staffCheckHelp:
      "Use an email with an organization domain so that your competitions go live right away, without waiting for a staff check. If you do not have a confirmed organization email, staff will check your first competition before it goes live. ",
    beforeTrustGuideLink: "Read ",
    trustGuideLinkName: "how trusted status works",
    startOrganizingButton: "Start organizing",
  },
};
