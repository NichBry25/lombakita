import type { IconName } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import {
  INSTITUTION_FRAME_WORDS,
  type InstitutionSectionPath,
} from "@/lib/language/words/institution-frame-words";

export type InstitutionSection = {
  href: string;
  label: string;
  description: string;
  descriptionWhenVerified?: string;
  icon: IconName;
};

type SectionDefinition = {
  path: InstitutionSectionPath;
  icon: IconName;
  ownerOnly?: boolean;
};

const SECTION_DEFINITIONS: readonly SectionDefinition[] = [
  { path: "competitions", icon: "trophy" },
  { path: "team", icon: "users" },
  { path: "settings", icon: "settings", ownerOnly: true },
  { path: "verification", icon: "check" },
  { path: "fees", icon: "file" },
  { path: "audit-log", icon: "clock" },
];

/** The workspace sections this viewer may open, in the order the hub page and the bar list them. */
export function institutionSectionsOf(
  slug: string,
  viewerIsOwner: boolean,
  language: AppLanguage,
): InstitutionSection[] {
  const sectionWords = wordsIn(INSTITUTION_FRAME_WORDS, language).sections;
  const visible = SECTION_DEFINITIONS.filter((section) => viewerIsOwner || !section.ownerOnly);
  return visible.map((section) => ({
    href: `/institution/${slug}/${section.path}`,
    ...sectionWords[section.path],
    icon: section.icon,
  }));
}

export function sectionDescriptionOf(section: InstitutionSection, isVerified: boolean): string {
  return isVerified && section.descriptionWhenVerified
    ? section.descriptionWhenVerified
    : section.description;
}
