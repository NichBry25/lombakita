import type { CandidateOccupation } from "@/server/db/schema";
import type { AppLanguage } from "../app-languages";
import { wordsIn, type WordsByLanguage } from "../words";

type CandidateOnboardingWords = {
  occupationNames: Record<CandidateOccupation, string>;
  intro: string;
  fullNameLabel: string;
  fullNamePlaceholder: string;
  phoneNumberLabel: string;
  phoneNumberPlaceholder: string;
  occupationLabel: string;
  occupationPlaceholder: string;
  dateOfBirthLabel: string;
  finishButton: string;
  accountSetupMessage: string;
  fieldRefusals: {
    fullName: string;
    phoneNumber: string;
    occupation: string;
    dateOfBirth: string;
  };
};

export const CANDIDATE_ONBOARDING_WORDS: WordsByLanguage<CandidateOnboardingWords> = {
  id: {
    occupationNames: {
      school_student: "Pelajar (SMA/SMK/sederajat)",
      college_student: "Mahasiswa",
      new_graduate: "Lulusan baru",
      professional: "Profesional / bekerja",
      other: "Lainnya",
    },
    intro: "Lengkapi data kandidat Anda. Data ini bisa diubah nanti di dasbor Anda.",
    fullNameLabel: "Nama lengkap",
    fullNamePlaceholder: "Nama lengkap sesuai identitas",
    phoneNumberLabel: "Nomor telepon",
    phoneNumberPlaceholder: "Contoh: 0812xxxxxxx",
    occupationLabel: "Status saat ini",
    occupationPlaceholder: "Pilih status Anda",
    dateOfBirthLabel: "Tanggal lahir",
    finishButton: "Selesai",
    accountSetupMessage: "Menyiapkan akun Anda…",
    fieldRefusals: {
      fullName: "Isi nama lengkap (minimal 2 karakter).",
      phoneNumber: "Isi nomor telepon yang valid (minimal 8 digit).",
      occupation: "Pilih status Anda saat ini.",
      dateOfBirth: "Isi tanggal lahir Anda.",
    },
  },
  en: {
    occupationNames: {
      school_student: "School student (high school or equivalent)",
      college_student: "University student",
      new_graduate: "New graduate",
      professional: "Professional / employed",
      other: "Other",
    },
    intro: "Complete your candidate details. You can change them later in your dashboard.",
    fullNameLabel: "Full name",
    fullNamePlaceholder: "Full name as on your ID",
    phoneNumberLabel: "Phone number",
    phoneNumberPlaceholder: "Example: 0812xxxxxxx",
    occupationLabel: "Current status",
    occupationPlaceholder: "Choose your status",
    dateOfBirthLabel: "Date of birth",
    finishButton: "Finish",
    accountSetupMessage: "Getting your account ready…",
    fieldRefusals: {
      fullName: "Enter your full name (at least 2 characters).",
      phoneNumber: "Enter a valid phone number (at least 8 digits).",
      occupation: "Choose your current status.",
      dateOfBirth: "Enter your date of birth.",
    },
  },
};

// Keyed as refusalCopyKey writes a refusal about one field.
export const candidateFieldRefusalCopy = (
  language: AppLanguage,
): Partial<Record<string, string>> => {
  const { fieldRefusals } = wordsIn(CANDIDATE_ONBOARDING_WORDS, language);
  return {
    "candidate_profile_invalid_value.fullName": fieldRefusals.fullName,
    "candidate_profile_invalid_value.phoneNumber": fieldRefusals.phoneNumber,
    "candidate_profile_invalid_value.occupation": fieldRefusals.occupation,
    "candidate_profile_invalid_value.dateOfBirth": fieldRefusals.dateOfBirth,
  };
};
