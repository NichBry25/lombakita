import type { WordsByLanguage } from "../words";

type ProfileWords = {
  editLinkName: string;
  candidateVerifiedBadge: string;
  trustedRecruiterBadge: string;
  resumeLinkName: string;
  resumeLinkText: string;
  experienceHeading: string;
  educationHeading: string;
  certificationsHeading: string;
  skillsHeading: string;
  socialLinksHeading: string;
  // What the owner's empty hint calls each collection, inside the sentence.
  collectionNames: {
    experience: string;
    education: string;
    certifications: string;
    skills: string;
    socialLinks: string;
  };
  emptyHint: (collectionName: string) => string;
  currentExperienceEnd: string;
  issueDateLead: string;
  expiryDateLead: string;
  linkedToName: (skillName: string) => string;
  foldedSkillsSummary: (skillCount: number) => string;
  credentialIdLine: (credentialId: string) => string;
  credentialLink: string;
  certificationFileLink: string;
};

export const PROFILE_WORDS: WordsByLanguage<ProfileWords> = {
  id: {
    editLinkName: "Edit profil",
    candidateVerifiedBadge: "Kandidat Terverifikasi",
    trustedRecruiterBadge: "Penyelenggara terverifikasi",
    resumeLinkName: "Unduh resume",
    resumeLinkText: "Unduh",
    experienceHeading: "Pengalaman",
    educationHeading: "Riwayat pendidikan",
    certificationsHeading: "Sertifikasi & lisensi",
    skillsHeading: "Keahlian",
    socialLinksHeading: "Tautan sosial",
    collectionNames: {
      experience: "pengalaman",
      education: "riwayat pendidikan",
      certifications: "sertifikasi",
      skills: "keahlian",
      socialLinks: "tautan sosial",
    },
    emptyHint: (collectionName) => `Belum ada ${collectionName}. Tambahkan lewat Edit profil.`,
    currentExperienceEnd: "Sekarang",
    issueDateLead: "Terbit",
    expiryDateLead: "Berlaku s/d",
    linkedToName: (skillName) => `Terkait dengan ${skillName}`,
    foldedSkillsSummary: (skillCount) => `Tampilkan semua (${skillCount})`,
    credentialIdLine: (credentialId) => `ID kredensial: ${credentialId}`,
    credentialLink: "Lihat kredensial",
    certificationFileLink: "Unduh berkas",
  },
  en: {
    editLinkName: "Edit profile",
    candidateVerifiedBadge: "Verified Candidate",
    trustedRecruiterBadge: "Verified organizer",
    resumeLinkName: "Download resume",
    resumeLinkText: "Download",
    experienceHeading: "Experience",
    educationHeading: "Education",
    certificationsHeading: "Certifications & licenses",
    skillsHeading: "Skills",
    socialLinksHeading: "Social links",
    collectionNames: {
      experience: "experience",
      education: "education history",
      certifications: "certifications",
      skills: "skills",
      socialLinks: "social links",
    },
    emptyHint: (collectionName) => `No ${collectionName} yet. Add it through Edit profile.`,
    currentExperienceEnd: "Present",
    issueDateLead: "Issued",
    expiryDateLead: "Valid until",
    linkedToName: (skillName) => `Related to ${skillName}`,
    foldedSkillsSummary: (skillCount) => `Show all (${skillCount})`,
    credentialIdLine: (credentialId) => `Credential ID: ${credentialId}`,
    credentialLink: "View credential",
    certificationFileLink: "Download file",
  },
};
