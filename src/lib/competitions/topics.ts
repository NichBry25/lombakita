// Single source of truth for competition topic display labels and selection order.
// Imported by both the server-only validation core and client authoring/filter UI, so this
// module must stay free of any server-only imports. The `import type` below is erased at
// compile time and never bundles the DB schema into a client build.
//
// The label records in competition-label-words are keyed by CompetitionTopic, so adding a value to
// the competition_topic pgEnum (schema.ts) without a label in each language is a compile error, and
// labels can never silently drift from the enum.
import type { CompetitionTopic } from "@/server/db/schema";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";
import { formatDisplayToken } from "@/lib/text/capitalize";

export type { CompetitionTopic };

export const MAX_COMPETITION_TOPICS = 5;

export const COMPETITION_TOPIC_LABELS: Record<CompetitionTopic, string> =
  COMPETITION_LABEL_WORDS.id.topic;

// Display and selection order for filters and author forms.
export const COMPETITION_TOPIC_VALUES: readonly CompetitionTopic[] = [
  "hackathon",
  "scientific_writing",
  "essay",
  "debate",
  "olympiad",
  "business",
  "engineering",
  "finance",
  "law",
  "design",
  "data_science",
  "programming",
  "marketing",
  "digital_art",
  "infographics",
  "poster",
  "performing_arts",
  "esports",
  "quiz",
  "product_management",
  "entrepreneurship",
  "research",
  "health",
  "photography",
  "film",
  "video",
  "presentation",
  "religious",
  "language_speech",
  "fine_arts",
  "creative_writing",
  "other",
];

export type CompetitionTopicOption = { value: CompetitionTopic; label: string };

export const competitionTopicOptionsIn = (language: AppLanguage): CompetitionTopicOption[] => {
  const labels = wordsIn(COMPETITION_LABEL_WORDS, language).topic;
  return COMPETITION_TOPIC_VALUES.map((value) => ({ value, label: labels[value] }));
};

export const COMPETITION_TOPIC_OPTIONS: readonly CompetitionTopicOption[] =
  competitionTopicOptionsIn("id");

export const isCompetitionTopic = (value: unknown): value is CompetitionTopic =>
  typeof value === "string" && (COMPETITION_TOPIC_VALUES as readonly string[]).includes(value);

// Resolve a stored topic token to its label, falling back to a readable form of the raw value
// for any unrecognized string.
export const getCompetitionTopicLabel = (
  value: string | null | undefined,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => {
  if (!value) return "";
  const labels = wordsIn(COMPETITION_LABEL_WORDS, language).topic;
  return labels[value as CompetitionTopic] ?? formatDisplayToken(value);
};
