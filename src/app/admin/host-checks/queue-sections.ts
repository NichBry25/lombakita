// The staff queue's tabs and the sections of each, one address per section:
// /admin/host-checks/<tab>/<section>. The first section of a tab is where the tab opens.

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";

export const HOST_CHECKS_PATH = "/admin/host-checks";
export const FROZEN_LIST_PATH = `${HOST_CHECKS_PATH}/laporan/dibekukan`;

export type QueueSection = { id: string; label: string };
export type QueueTab = {
  id: string;
  label: string;
  sections: readonly [QueueSection, ...QueueSection[]];
};

export const queueTabsIn = (language: AppLanguage): readonly QueueTab[] => {
  const { checks, checkmark, reports, takedowns, claims } = wordsIn(STAFF_FRAME_WORDS, language)
    .queue.tabs;
  return [
    {
      id: "pemeriksaan",
      label: checks.name,
      sections: [
        { id: "antrean", label: checks.checkQueue },
        { id: "pantauan-domain", label: checks.domainWatch },
      ],
    },
    {
      id: "centang",
      label: checkmark.name,
      sections: [
        { id: "permintaan", label: checkmark.requests },
        { id: "pemeriksaan-nama", label: checkmark.nameChecks },
        { id: "bukti-nama", label: checkmark.runningProofs },
      ],
    },
    {
      id: "laporan",
      label: reports.name,
      sections: [
        { id: "baru", label: reports.newReports },
        { id: "dibekukan", label: reports.frozen },
      ],
    },
    {
      id: "penurunan",
      label: takedowns.name,
      sections: [
        { id: "permintaan", label: takedowns.requests },
        { id: "diturunkan", label: takedowns.takenDown },
      ],
    },
    {
      id: "klaim",
      label: claims.name,
      sections: [
        { id: "menunggu", label: claims.pending },
        { id: "disengketakan", label: claims.disputed },
      ],
    },
  ];
};

export const QUEUE_TABS: readonly QueueTab[] = queueTabsIn("id");

export const queueTabOf = (tabId: string | undefined): QueueTab | undefined =>
  QUEUE_TABS.find((tab) => tab.id === tabId);

export const sectionHrefOf = (tab: QueueTab, section: QueueSection = tab.sections[0]): string =>
  `${HOST_CHECKS_PATH}/${tab.id}/${section.id}`;
