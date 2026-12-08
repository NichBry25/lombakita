// Wording of the organizer's activity notice (Bahasa Indonesia). Pure module — no DB or
// server-only imports — so the worker and unit tests can import it directly.

import type { OrganizerActivityKind } from "@/server/async/contracts";

const NOUN_BY_ACTIVITY_KIND: Record<OrganizerActivityKind, string> = {
  registration: "pendaftar baru",
  document: "dokumen baru",
  submission: "karya baru",
};

export const organizerActivityTitle = (
  label: string,
  activityKind: OrganizerActivityKind,
  count: number,
): string => {
  return `${label}: ${count} ${NOUN_BY_ACTIVITY_KIND[activityKind]}`;
};

export const organizerActivityBody = (competitionTitle: string): string => {
  return `"${competitionTitle}". Buka halaman peserta untuk melihatnya.`;
};
