import type { IconName } from "@/components/ui";

export type InstitutionSection = {
  href: string;
  label: string;
  description: string;
  descriptionWhenVerified?: string;
  icon: IconName;
};

type SectionDefinition = Omit<InstitutionSection, "href"> & {
  path: string;
  ownerOnly?: boolean;
};

const SECTION_DEFINITIONS: readonly SectionDefinition[] = [
  {
    path: "competitions",
    label: "Lomba",
    description: "Buat, terbitkan, dan tinjau partisipasi lomba.",
    icon: "trophy",
  },
  {
    path: "team",
    label: "Anggota",
    description: "Kelola anggota, peran, dan undangan pengelola.",
    icon: "users",
  },
  {
    path: "settings",
    label: "Pengaturan",
    description: "Perbarui identitas institusi dan profil penyelenggara.",
    icon: "settings",
    ownerOnly: true,
  },
  {
    path: "verification",
    label: "Centang terverifikasi",
    description: "Dapatkan centang lewat email organisasi, media sosial, atau dokumen.",
    descriptionWhenVerified:
      "Institusi ini sudah terverifikasi. Lihat jalur centang dan riwayatnya.",
    icon: "check",
  },
  {
    path: "fees",
    label: "Biaya layanan tercatat",
    description: "Lihat biaya layanan Lombakita yang tercatat atas lembaga Anda.",
    icon: "file",
  },
  {
    path: "audit-log",
    label: "Log audit",
    description: "Telusuri perubahan penting dalam urutan waktu.",
    icon: "clock",
  },
];

/** The workspace sections this viewer may open, in the order the hub page and the bar list them. */
export function institutionSectionsOf(slug: string, viewerIsOwner: boolean): InstitutionSection[] {
  const visible = SECTION_DEFINITIONS.filter((section) => viewerIsOwner || !section.ownerOnly);
  return visible.map((section) => ({
    href: `/institution/${slug}/${section.path}`,
    label: section.label,
    description: section.description,
    descriptionWhenVerified: section.descriptionWhenVerified,
    icon: section.icon,
  }));
}

export function sectionDescriptionOf(section: InstitutionSection, isVerified: boolean): string {
  return isVerified && section.descriptionWhenVerified
    ? section.descriptionWhenVerified
    : section.description;
}
