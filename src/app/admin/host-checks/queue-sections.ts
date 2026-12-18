// The staff queue's tabs and the sections of each, one address per section:
// /admin/host-checks/<tab>/<section>. The first section of a tab is where the tab opens.

export const HOST_CHECKS_PATH = "/admin/host-checks";

export type QueueSection = { id: string; label: string };
export type QueueTab = {
  id: string;
  label: string;
  sections: readonly [QueueSection, ...QueueSection[]];
};

export const QUEUE_TABS: readonly QueueTab[] = [
  {
    id: "pemeriksaan",
    label: "Pemeriksaan penyelenggara",
    sections: [
      { id: "antrean", label: "Antrean pemeriksaan" },
      { id: "pantauan-domain", label: "Pantauan domain" },
    ],
  },
  {
    id: "centang",
    label: "Centang",
    sections: [
      { id: "permintaan", label: "Permintaan centang" },
      { id: "pemeriksaan-nama", label: "Pemeriksaan nama" },
      { id: "bukti-nama", label: "Bukti nama berjalan" },
    ],
  },
  {
    id: "laporan",
    label: "Laporan",
    sections: [
      { id: "baru", label: "Laporan baru" },
      { id: "dibekukan", label: "Sedang dibekukan" },
    ],
  },
  {
    id: "penurunan",
    label: "Penurunan",
    sections: [
      { id: "permintaan", label: "Permintaan penurunan" },
      { id: "diturunkan", label: "Repost yang diturunkan" },
    ],
  },
  {
    id: "klaim",
    label: "Klaim",
    sections: [
      { id: "menunggu", label: "Klaim yang menunggu" },
      { id: "disengketakan", label: "Klaim yang disengketakan" },
    ],
  },
];

export const queueTabOf = (tabId: string | undefined): QueueTab | undefined =>
  QUEUE_TABS.find((tab) => tab.id === tabId);

export const sectionHrefOf = (tab: QueueTab, section: QueueSection = tab.sections[0]): string =>
  `${HOST_CHECKS_PATH}/${tab.id}/${section.id}`;
