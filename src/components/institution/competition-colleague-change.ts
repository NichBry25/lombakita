import type { AppLanguage } from "@/lib/language/app-languages";
import { formatWib, formatWibDateStamp } from "@/lib/dates/date-format";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import type { CompetitionPart } from "@/server/db/schema";

/** What the server says about a save it refused because a colleague changed the same part. */
export type ColleagueChange = {
  // Absent when the colleague's account is deactivated or missing.
  editorName?: string;
  editedAt: string;
  part: CompetitionPart;
};

/**
 * The colleague's change a refusal names, or null for every other refusal. It reads a clone, so the
 * caller can still read the body.
 */
export const readColleagueChange = async (response: Response): Promise<ColleagueChange | null> => {
  try {
    const body = (await response.clone().json()) as {
      error?: { code?: string; details?: ColleagueChange };
    };
    if (body.error?.code !== "competition_changed_by_other") return null;
    return body.error.details ?? null;
  } catch {
    return null;
  }
};

/**
 * The name the message gives a part. The cabang and prizes parts report their own label, which
 * names the cabang when there are several.
 */
export const changedPartNameOf = (
  part: CompetitionPart,
  reportedLabel: string,
  language: AppLanguage,
): string => {
  const { sections, changedByOther } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  const namesByPart: Record<CompetitionPart, string> = {
    main_fields: changedByOther.mainFields,
    eligibility: sections.eligibility,
    payment_window: sections.fee,
    contacts: sections.contacts,
    stages: sections.timeline,
    required_documents: sections.participantDocuments,
    cabang: reportedLabel,
    prizes: reportedLabel,
  };
  return namesByPart[part];
};

export const colleagueNameOf = (change: ColleagueChange, language: AppLanguage): string =>
  change.editorName ?? wordsIn(COMPETITION_EDITOR_WORDS, language).changedByOther.unnamed;

// In WIB, with the date only for another day than today.
const changeMomentOf = (editedAt: string, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_EDITOR_WORDS, language).changedByOther;
  // Both languages write the time with a dot, as the Indonesian format does.
  const time = formatWib(editedAt, "clockTime", "id");
  const changedDay = formatWibDateStamp(new Date(editedAt));
  const today = formatWibDateStamp(new Date());
  if (changedDay === today) return words.atTime(time);
  const date = formatWib(editedAt, "longDate", language);
  return words.onDateAtTime(date, time);
};

export const colleagueChangeTextOf = (
  change: ColleagueChange,
  partName: string,
  language: AppLanguage,
): { title: string; body: string } => {
  const words = wordsIn(COMPETITION_EDITOR_WORDS, language).changedByOther;
  const name = colleagueNameOf(change, language);
  const moment = changeMomentOf(change.editedAt, language);
  return { title: words.title(name), body: words.body(name, partName, moment) };
};
