"use client";
import { createContext, useContext, useEffect } from "react";

export const COMPETITION_EDITOR_PART_ORDER = [
  "cabang",
  "topics",
  "eligibility",
  "documents",
  "rounds",
  "prizes",
  "fee",
  "contact",
] as const;
export type CompetitionEditorPartBaseKey = (typeof COMPETITION_EDITOR_PART_ORDER)[number];
export type CompetitionEditorPartKey = CompetitionEditorPartBaseKey | `prizes:${string}`;

// The words a failure message names a part with, the same as the part's heading.
export const COMPETITION_EDITOR_PART_LABELS: Record<CompetitionEditorPartBaseKey, string> = {
  cabang: "Cabang lomba",
  topics: "Topik",
  eligibility: "Kelayakan",
  documents: "Dokumen",
  rounds: "Tahapan & linimasa",
  prizes: "Hadiah",
  fee: "Biaya pendaftaran",
  contact: "Kontak panitia",
};

export const describePartLoadFailure = (key: CompetitionEditorPartBaseKey): string =>
  `${COMPETITION_EDITOR_PART_LABELS[key]} gagal dimuat. Muat ulang halaman lalu coba lagi.`;

export type CompetitionPartSaveResult = { ok: true } | { ok: false; errorMessage: string };

export type CompetitionEditorPart = {
  isDirty: boolean;
  // The words a failure names the part with, when they differ from the label of its key.
  label?: string;
  // True while what is on screen cannot be saved; the shell keeps Simpan off and the field's own message says why.
  blocksSave?: boolean;
  // Sends what is on screen. Never throws and shows no toast, because the shell reports the outcome.
  save: () => Promise<CompetitionPartSaveResult>;
};

export type ReportCompetitionEditorPart = (
  key: CompetitionEditorPartKey,
  part: CompetitionEditorPart | null,
) => void;

export const CompetitionEditorPartsContext = createContext<ReportCompetitionEditorPart | null>(
  null,
);

// The competition's title as the shell's form holds it. A competition with one cabang saves that
// cabang under this title, because the cabang's own name is not shown.
export const CompetitionTitleContext = createContext("");

const useReportCompetitionEditorPart = (): ReportCompetitionEditorPart => {
  const reportPart = useContext(CompetitionEditorPartsContext);
  if (reportPart === null) {
    throw new Error("useCompetitionEditorPart must be used within InstitutionCompetitionEditShell");
  }
  return reportPart;
};

export const useCompetitionEditorPart = (
  key: CompetitionEditorPartKey,
  isDirty: boolean,
  save: () => Promise<CompetitionPartSaveResult>,
  label?: string,
  blocksSave = false,
) => {
  const reportPart = useReportCompetitionEditorPart();
  useEffect(() => {
    reportPart(key, { isDirty, save, label, blocksSave });
    return () => reportPart(key, null);
  }, [reportPart, key, isDirty, save, label, blocksSave]);
};

// The cabang list saves before the prizes of any cabang, because a prize names its cabang.
export const orderedPartKeys = (
  parts: Partial<Record<CompetitionEditorPartKey, CompetitionEditorPart>>,
): CompetitionEditorPartKey[] => {
  const prizeKeys = Object.keys(parts).filter((key) =>
    key.startsWith("prizes:"),
  ) as CompetitionEditorPartKey[];
  return COMPETITION_EDITOR_PART_ORDER.flatMap((key): CompetitionEditorPartKey[] =>
    key === "prizes" ? prizeKeys : [key],
  );
};
