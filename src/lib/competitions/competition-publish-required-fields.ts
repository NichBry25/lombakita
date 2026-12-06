export type CompetitionPublishFormValues = {
  title: string;
  description: string;
  location: string;
  registrationStartAt: string;
  eventStartAt: string;
  eventEndAt: string;
};

const REQUIRED_PUBLISH_FIELDS: ReadonlyArray<{
  field: keyof CompetitionPublishFormValues;
  label: string;
}> = [
  { field: "title", label: "Judul" },
  { field: "description", label: "Deskripsi" },
  { field: "location", label: "Lokasi" },
  { field: "registrationStartAt", label: "Pendaftaran mulai" },
  { field: "eventStartAt", label: "Acara mulai" },
  { field: "eventEndAt", label: "Acara berakhir" },
];

export const getMissingCompetitionPublishFields = (
  values: CompetitionPublishFormValues,
): string[] =>
  REQUIRED_PUBLISH_FIELDS.filter(({ field }) => values[field].trim() === "").map(
    ({ label }) => label,
  );
