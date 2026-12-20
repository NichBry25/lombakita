// Single source of truth for competition topic display labels and selection order.
// Imported by both the server-only validation core and client authoring/filter UI, so this
// module must stay free of any server-only imports. The `import type` below is erased at
// compile time and never bundles the DB schema into a client build.
//
// The label record is keyed by CompetitionTopic, so adding a value to the competition_topic
// pgEnum (schema.ts) without giving it a label here is a compile error, and labels can never
// silently drift from the enum.
import type { CompetitionTopic } from "@/server/db/schema";
import { formatDisplayToken } from "@/lib/text/capitalize";

export type { CompetitionTopic };

export const MAX_COMPETITION_TOPICS = 5;

export const COMPETITION_TOPIC_LABELS: Record<CompetitionTopic, string> = {
  hackathon: "Hackathon",
  scientific_writing: "Karya tulis ilmiah (KTI)",
  essay: "Esai",
  debate: "Debat",
  olympiad: "Olimpiade",
  business: "Bisnis",
  engineering: "Teknik",
  finance: "Keuangan",
  law: "Hukum",
  design: "UI/UX & desain",
  data_science: "Data science & AI",
  programming: "Pemrograman",
  marketing: "Pemasaran",
  digital_art: "Seni digital",
  infographics: "Infografis",
  poster: "Poster",
  performing_arts: "Seni pertunjukan",
  esports: "Olahraga & e-sports",
  quiz: "Cerdas cermat & kuis",
  product_management: "Manajemen produk",
  entrepreneurship: "Kewirausahaan",
  research: "Riset",
  health: "Kesehatan",
  photography: "Fotografi",
  film: "Film",
  video: "Video",
  presentation: "Presentasi",
  religious: "Keagamaan",
  language_speech: "Bahasa & pidato",
  fine_arts: "Seni rupa",
  creative_writing: "Penulisan kreatif",
  other: "Lainnya",
};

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

export const COMPETITION_TOPIC_OPTIONS: readonly CompetitionTopicOption[] =
  COMPETITION_TOPIC_VALUES.map((value) => ({
    value,
    label: COMPETITION_TOPIC_LABELS[value],
  }));

export const isCompetitionTopic = (value: unknown): value is CompetitionTopic =>
  typeof value === "string" && (COMPETITION_TOPIC_VALUES as readonly string[]).includes(value);

// Resolve a stored topic token to its label, falling back to a readable form of the raw value
// for any unrecognized string.
export const getCompetitionTopicLabel = (value: string | null | undefined): string => {
  if (!value) return "";
  return COMPETITION_TOPIC_LABELS[value as CompetitionTopic] ?? formatDisplayToken(value);
};
