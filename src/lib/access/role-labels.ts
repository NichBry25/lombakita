import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ROLE_LABEL_WORDS } from "@/lib/language/words/role-label-words";
import { formatDisplayToken } from "@/lib/text/capitalize";

const resolveLabel = (labels: Record<string, string>, value: string): string =>
  labels[value] ?? formatDisplayToken(value);

export const getAppRoleLabel = (role: string, language: AppLanguage): string =>
  resolveLabel(wordsIn(ROLE_LABEL_WORDS, language).app, role);

export const getInstitutionRoleLabel = (role: string, language: AppLanguage): string =>
  resolveLabel(wordsIn(ROLE_LABEL_WORDS, language).institution, role);

export const getTeamRoleLabel = (role: string, language: AppLanguage): string =>
  resolveLabel(wordsIn(ROLE_LABEL_WORDS, language).team, role);
