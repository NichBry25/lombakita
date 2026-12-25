import { INSTITUTION_TYPE_LABELS } from "@/lib/institutions/type-labels";
import type { InstitutionType } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";

type OrganizerPublicWords = {
  institutionTypes: Record<InstitutionType, string>;
  verifiedBadge: string;
  aboutHeading: (institutionName: string) => string;
  competitionsHeading: string;
  noCompetitionsTitle: string;
  noCompetitionsDescription: string;
  // The listing's own "nothing matches" title and clear action are in competition-list-words.
  noMatchDescription: string;
  pagingName: string;
  contactHeading: string;
  contactSeenByPlatformTeam: string;
  contactSeenByMembers: string;
  contactHiddenFromPublic: string;
};

export const ORGANIZER_PUBLIC_WORDS: WordsByLanguage<OrganizerPublicWords> = {
  id: {
    institutionTypes: INSTITUTION_TYPE_LABELS,
    verifiedBadge: "Institusi Terverifikasi",
    aboutHeading: (institutionName) => `Profil ${institutionName}`,
    competitionsHeading: "Lomba",
    noCompetitionsTitle: "Belum ada lomba yang terbit",
    noCompetitionsDescription:
      "Lomba dari penyelenggara ini akan tampil di sini setelah dipublikasikan.",
    noMatchDescription: "Coba kata kunci yang lebih luas atau kembalikan filter.",
    pagingName: "Halaman lomba penyelenggara",
    contactHeading: "Hubungi penyelenggara",
    contactSeenByPlatformTeam:
      "Kontak ini terlihat oleh Anda sebagai tim Lombakita. Publik akan melihatnya setelah institusi terverifikasi.",
    contactSeenByMembers:
      "Kontak ini hanya terlihat oleh anggota institusi. Publik akan melihatnya setelah institusi terverifikasi.",
    contactHiddenFromPublic: "Kontak disembunyikan dari publik sampai institusi terverifikasi.",
  },
  en: {
    institutionTypes: {
      personal: "Personal",
      company: "Company",
      foundation: "Foundation",
      university: "University",
      campus_organization: "Campus organization",
    },
    verifiedBadge: "Verified Institution",
    aboutHeading: (institutionName) => `About ${institutionName}`,
    competitionsHeading: "Competitions",
    noCompetitionsTitle: "No published competitions yet",
    noCompetitionsDescription:
      "Competitions from this organizer will appear here once they are published.",
    noMatchDescription: "Try a broader keyword or reset the filters.",
    pagingName: "Pages of the organizer's competitions",
    contactHeading: "Contact the organizer",
    contactSeenByPlatformTeam:
      "You can see these contact details as part of the Lombakita team. The public will see them once the institution is verified.",
    contactSeenByMembers:
      "Only members of the institution can see these contact details. The public will see them once the institution is verified.",
    contactHiddenFromPublic:
      "The contact details are hidden from the public until the institution is verified.",
  },
};
