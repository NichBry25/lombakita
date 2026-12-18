// From whom a team competition asks a document, in the words every surface shows.
export const DOCUMENT_SCOPE_LABELS = {
  each_member: "Setiap anggota tim",
  once_per_team: "Satu kali per tim",
} as const;

export type DocumentScope = keyof typeof DOCUMENT_SCOPE_LABELS;

export const DOCUMENT_SCOPE_OPTIONS: Array<{ value: DocumentScope; label: string }> = [
  { value: "each_member", label: DOCUMENT_SCOPE_LABELS.each_member },
  { value: "once_per_team", label: DOCUMENT_SCOPE_LABELS.once_per_team },
];
