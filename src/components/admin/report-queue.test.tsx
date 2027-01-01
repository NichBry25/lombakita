// @vitest-environment jsdom

// The staff Laporan queue, rendered inside the real UIPrimitivesProvider so the pop-ups and the
// toasts are the real ones. fetch is the only stub: the queue route and the four decision routes
// answer in the shapes their route tests pin.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { STAFF_TAKEDOWN_LINKS_HELP } from "@/lib/reposts/repost-source-fields";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import {
  ReportQueue,
  type ReportQueueFrozen,
  type ReportQueueGroup,
  type ReportQueueItems,
  type ReportQueueReport,
} from "./report-queue";

const routerRefresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

const QUEUE_URL = "/api/platform-ops/reports";
const COMPETITIONS_URL = "/api/platform-ops/competitions";
const GUIDELINE_TEXT =
  "Penyelenggara tidak meminta kata sandi, kode OTP, PIN, atau data rekening selain untuk pembayaran yang tertulis di halaman lomba.";
const NOTE_TYPED = "  Rekening tertulis di halaman lomba, sesuai pedoman.  ";
const NOTE_TRIMMED = "Rekening tertulis di halaman lomba, sesuai pedoman.";

const NO_REPORTS_MESSAGE = "Tidak ada laporan yang menunggu.";
const NO_FROZEN_MESSAGE = "Tidak ada lomba yang sedang dibekukan.";
const TRANSFER_IN_FLIGHT_LINE = "Ada bukti transfer yang menunggu atau sudah diverifikasi.";
const NAME_CHECK_PENDING_BADGE = "Nama belum diperiksa";
const VIEWER_CONFLICTED_LINE =
  "Anda tidak bisa menangani laporan ini karena Anda terkait dengan institusi ini. Panggil staf lain.";
const WORKSPACE_SUSPENDED_LINE =
  "Institusi ini ditangguhkan. Pulihkan di Moderasi, atau batalkan lomba ini karena penipuan.";
const FRAUD_RETRY_MESSAGE =
  "Institusi ini sedang membuat atau mengubah lomba. Coba lagi. Jika tetap gagal, tangguhkan dulu institusi ini di Moderasi.";
const NOTE_TO_ORGANIZER_HELP =
  "Catatan ini dikirim ke penyelenggara. Jangan tulis nama atau isi laporan pelapor.";
const GUIDELINE_MISSING_MESSAGE = "Pilih pedoman yang dilanggar.";
const NOTE_MISSING_MESSAGE = "Isi catatan, maksimal 1000 karakter.";
const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean laporan.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Gagal memuat antrean karena gangguan koneksi.";

const COMPETITION_STATE_LINES = {
  frozen: "Lomba ini sudah dibekukan.",
  cancelled: "Lomba ini sudah dibatalkan.",
  unavailable: "Lomba ini tidak lagi terbit.",
} as const;

const CLOSE_SENTENCE =
  "Laporan yang Anda lihat ditutup tanpa tindakan. Laporan baru tetap terbuka.";
const FREEZE_SENTENCE =
  "Lomba keluar dari daftar dan pencarian. Pendaftaran baru dan bukti transfer baru ditolak. Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer. Peserta dan penyelenggara diberi tahu.";
const LIFT_SENTENCE =
  "Lomba kembali tampil, kecuali batas pendaftaran terlewat selama pemeriksaan. Peserta dan penyelenggara diberi tahu.";
const FRAUD_SENTENCE =
  "Semua pendaftaran dibatalkan, semua tim dibubarkan dan institusi penyelenggara ditangguhkan. Bukti transfer tidak diubah. Lomba lain yang masih berjalan dari institusi ini ikut dibekukan. Tindakan ini tidak dapat diurungkan.";

const CLOSED_MESSAGE = "Laporan ditutup.";
const FROZEN_MESSAGE = "Lomba dibekukan.";
const LIFTED_MESSAGE = "Pembekuan dicabut. Lomba tampil lagi di daftar.";
const LIFTED_WAITING_MESSAGE =
  "Pembekuan dicabut. Lomba menunggu penyelenggara memperbarui jadwal.";
const FRAUD_CANCELLED_MESSAGE = "Lomba dibatalkan karena penipuan. Institusinya ditangguhkan.";

const DECISION_FALLBACK = {
  close: "Laporan gagal ditutup. Coba lagi.",
  freeze: "Lomba gagal dibekukan. Coba lagi.",
  lift: "Pembekuan gagal dicabut. Coba lagi.",
  fraud: "Lomba gagal dibatalkan. Coba lagi.",
} as const;

type ActionName = keyof typeof DECISION_FALLBACK;

const ACTIONS: Record<
  ActionName,
  {
    cardButton: string;
    dialogTitle: string;
    primary: string;
    route: string;
    competitionId: string;
    needsGuideline: boolean;
    usesGroup: boolean;
  }
> = {
  close: {
    cardButton: "Tutup laporan",
    dialogTitle: "Tutup laporan ini?",
    primary: "Tutup laporan",
    route: "reports/close",
    competitionId: "comp_a",
    needsGuideline: false,
    usesGroup: true,
  },
  freeze: {
    cardButton: "Bekukan",
    dialogTitle: "Bekukan lomba ini?",
    primary: "Bekukan",
    route: "freeze",
    competitionId: "comp_a",
    needsGuideline: true,
    usesGroup: true,
  },
  lift: {
    cardButton: "Cabut pembekuan",
    dialogTitle: "Cabut pembekuan?",
    primary: "Cabut pembekuan",
    route: "unfreeze",
    competitionId: "comp_b",
    needsGuideline: false,
    usesGroup: false,
  },
  fraud: {
    cardButton: "Batalkan karena penipuan",
    dialogTitle: "Batalkan lomba karena penipuan?",
    primary: "Batalkan karena penipuan",
    route: "fraud-cancel",
    competitionId: "comp_b",
    needsGuideline: true,
    usesGroup: false,
  },
};

const R1: ReportQueueReport = {
  id: "rep_1",
  reason: "penipuan",
  note: "Panitia minta transfer ke rekening pribadi lewat WhatsApp",
  reporterEmail: "rina@example.test",
  status: "open",
  createdAt: "2027-01-04T03:00:00.000Z",
};
const R2: ReportQueueReport = {
  id: "rep_2",
  reason: "lainnya",
  note: "Hadiah tidak jelas",
  reporterEmail: "andi@example.test",
  status: "open",
  createdAt: "2027-01-04T05:00:00.000Z",
};
const R3: ReportQueueReport = {
  id: "rep_3",
  reason: "informasi_palsu",
  note: null,
  reporterEmail: "dimas@example.test",
  status: "open",
  createdAt: "2027-01-05T01:00:00.000Z",
};
const R4: ReportQueueReport = {
  id: "rep_4",
  reason: "penipuan",
  note: null,
  reporterEmail: "tono@example.test",
  status: "actioned",
  createdAt: "2027-01-04T23:00:00.000Z",
};

const GROUP: ReportQueueGroup = {
  competitionId: "comp_a",
  title: "Lomba Esai Nasional 2027",
  competitionSlug: "lomba-esai-nasional-2027",
  channel: "hosted",
  claimedAt: null,
  institutionId: "inst_1",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  competitionState: "live",
  isPubliclyVisible: false,
  oldestOpenAt: "2027-01-04T03:00:00.000Z",
  overdue: false,
  viewerConflicted: false,
  contacts: [],
  reports: [R1, R2],
};

const FROZEN: ReportQueueFrozen = {
  competitionId: "comp_b",
  title: "Lomba Puisi 2027",
  institutionId: "inst_1",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  frozenAt: "2027-01-05T03:00:00.000Z",
  decisionDueAt: "2027-01-12T03:00:00.000Z",
  overdue: false,
  frozenReason: "Diminta transfer di luar rekening yang tertulis.",
  transferInFlight: false,
  nameCheckPending: false,
  workspaceSuspended: false,
  frozenWithFraudOf: null,
  frozenWithSuspension: false,
  frozenAutomatically: false,
  viewerConflicted: false,
  contacts: [],
  reports: [R3, R4],
};

const EMPTY_QUEUE: ReportQueueItems = { groups: [], frozen: [] };

type SentRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

const sent: SentRequest[] = [];
let queue: ReportQueueItems = EMPTY_QUEUE;
let queueResponses: Array<() => Response | Promise<Response>> = [];
let decisionResponse: () => Response | Promise<Response> = () => jsonResponse({});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const rawBody = typeof init?.body === "string" ? init.body : null;
  sent.push({
    url,
    method: init?.method ?? "GET",
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: rawBody === null ? null : JSON.parse(rawBody),
  });
  if (url === QUEUE_URL) {
    const next = queueResponses.shift();
    return next ? next() : jsonResponse({ reportQueue: queue });
  }
  return decisionResponse();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sent.length = 0;
  queue = EMPTY_QUEUE;
  queueResponses = [];
  decisionResponse = () => jsonResponse({});
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const renderQueue = () =>
  render(
    <UIPrimitivesProvider>
      <ReportQueue />
    </UIPrimitivesProvider>,
  );

const showQueue = async (items: ReportQueueItems) => {
  queue = items;
  renderQueue();
  await screen.findByRole("heading", { name: "Laporan baru" });
};

const routeOf = (competitionId: string, route: string): string =>
  `${COMPETITIONS_URL}/${competitionId}/${route}`;

const postsTo = (url: string): SentRequest[] =>
  sent.filter((request) => request.url === url && request.method === "POST");

const posts = (): SentRequest[] => sent.filter((request) => request.method === "POST");

const queueReads = (): SentRequest[] => sent.filter((request) => request.url === QUEUE_URL);

const toastOf = (text: string): Element | null =>
  screen.getByText(text).closest("[data-toast-type]");

const successToasts = (): Element[] =>
  Array.from(document.querySelectorAll('[data-toast-type="success"]'));

const GUIDELINE_TRIGGER_NAME = "Pedoman (wajib)";
const NOTE_LABEL = /^Catatan(?: \* \(wajib\)| \(wajib\))?$/;

const pickGuideline = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME }));
  fireEvent.click(within(dialog).getByRole("option", { name: GUIDELINE_TEXT }));
};

const typeNote = (dialog: HTMLElement, note: string) => {
  fireEvent.change(within(dialog).getByLabelText(NOTE_LABEL), { target: { value: note } });
};

const openDialog = (action: ActionName): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: ACTIONS[action].cardButton }));
  return screen.getByRole("dialog");
};

const pressPrimary = (dialog: HTMLElement, action: ActionName) => {
  fireEvent.click(within(dialog).getByRole("button", { name: ACTIONS[action].primary }));
};

const fillAndSend = (dialog: HTMLElement, action: ActionName) => {
  if (ACTIONS[action].needsGuideline) pickGuideline(dialog);
  typeNote(dialog, NOTE_TYPED);
  pressPrimary(dialog, action);
};

const fixtureFor = (action: ActionName): ReportQueueItems =>
  ACTIONS[action].usesGroup ? { groups: [GROUP], frozen: [] } : { groups: [], frozen: [FROZEN] };

const REPOST_GROUP: ReportQueueGroup = {
  ...GROUP,
  competitionId: "repost_a",
  title: "Repost Uji Satu",
  channel: "staff_repost",
  claimedAt: null,
};

// The card draws its status twice, one copy for each width. These tests read the footer copy.
const inFooter = (matcher: string | RegExp): HTMLElement => {
  const copy = screen.getAllByText(matcher).find((element) => element.closest("footer") !== null);
  if (copy === undefined) throw new Error(`No footer copy of ${String(matcher)}`);
  return copy;
};

const cardOf = (title: string): HTMLElement => {
  const card = screen.getByRole("heading", { name: title }).closest("li");
  if (card === null) throw new Error(`No card for ${title}`);
  return card;
};

const CONTACT_BUDI = {
  id: "contact_1",
  name: "Budi Santoso",
  phone: "6281234567890",
  roleLabel: "Ketua panitia",
};
const CONTACT_SARI = {
  id: "contact_2",
  name: "Sari Dewi",
  phone: "6281298765432",
  roleLabel: "Sekretaris",
};
const CONTACT_REMOVE_FALLBACK = "Kontak gagal dihapus. Coba lagi.";

describe("the contact persons of a reported hosted competition", () => {
  it("shows each contact under the report with a Hapus kontak button", async () => {
    await showQueue({
      groups: [{ ...GROUP, contacts: [CONTACT_BUDI, CONTACT_SARI] }],
      frozen: [],
    });

    const card = cardOf("Lomba Esai Nasional 2027");
    expect(within(card).getByText("Budi Santoso · Ketua panitia · +6281234567890")).toBeTruthy();
    expect(within(card).getByText("Sari Dewi · Sekretaris · +6281298765432")).toBeTruthy();
    expect(within(card).getAllByRole("button", { name: "Hapus kontak" })).toHaveLength(2);
  });

  it("removes the row from the list once the route answers", async () => {
    await showQueue({
      groups: [{ ...GROUP, contacts: [CONTACT_BUDI, CONTACT_SARI] }],
      frozen: [],
    });
    const card = cardOf("Lomba Esai Nasional 2027");

    fireEvent.click(within(card).getAllByRole("button", { name: "Hapus kontak" })[0]!);

    await waitFor(() => {
      expect(within(card).queryByText("Budi Santoso · Ketua panitia · +6281234567890")).toBeNull();
    });
    expect(within(card).getByText("Sari Dewi · Sekretaris · +6281298765432")).toBeTruthy();
    expect(postsTo(`${COMPETITIONS_URL}/comp_a/contacts/contact_1/remove`)).toHaveLength(1);
  });

  it("keeps the row and says why when the route refuses", async () => {
    decisionResponse = () => jsonResponse({ error: { code: "unexpected" } }, 500);
    await showQueue({ groups: [{ ...GROUP, contacts: [CONTACT_BUDI] }], frozen: [] });
    const card = cardOf("Lomba Esai Nasional 2027");

    fireEvent.click(within(card).getByRole("button", { name: "Hapus kontak" }));

    expect(await screen.findByText(CONTACT_REMOVE_FALLBACK)).toBeTruthy();
    expect(within(card).getByText("Budi Santoso · Ketua panitia · +6281234567890")).toBeTruthy();
  });

  it("shows the contacts of a frozen competition too", async () => {
    await showQueue({ groups: [], frozen: [{ ...FROZEN, contacts: [CONTACT_SARI] }] });

    const card = cardOf("Lomba Puisi 2027");
    expect(within(card).getByText("Sari Dewi · Sekretaris · +6281298765432")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Hapus kontak" })).toBeTruthy();
  });
});

describe("a report group of a repost", () => {
  it("offers Tutup laporan, Ubah and Turunkan repost and no freeze", async () => {
    await showQueue({ groups: [REPOST_GROUP], frozen: [] });

    const card = cardOf("Repost Uji Satu");
    expect(within(card).getByRole("button", { name: "Tutup laporan" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Turunkan repost" })).toBeTruthy();
    expect(
      within(card).getByRole("link", { name: "Ubah Repost Uji Satu" }).getAttribute("href"),
    ).toBe("/admin/reposts/repost_a");
    expect(within(card).queryByRole("button", { name: "Bekukan" })).toBeNull();
  });

  it("edits the repost from a pen icon button named after the repost", async () => {
    await showQueue({ groups: [REPOST_GROUP], frozen: [] });

    const pen = within(cardOf("Repost Uji Satu")).getByRole("link", {
      name: "Ubah Repost Uji Satu",
    });

    expect(pen.classList.contains("ui-icon-button")).toBe(true);
    expect(pen.textContent).toBe("");
  });

  it("shows Ubah only for an unclaimed staff repost", async () => {
    await showQueue({
      groups: [
        REPOST_GROUP,
        {
          ...REPOST_GROUP,
          competitionId: "repost_b",
          title: "Repost Uji Dua",
          channel: "manual_repost",
        },
        {
          ...REPOST_GROUP,
          competitionId: "repost_c",
          title: "Repost Uji Tiga",
          claimedAt: "2027-01-03T03:00:00.000Z",
        },
        { ...GROUP, competitionId: "comp_hosted", title: "Lomba Hosted Uji" },
      ],
      frozen: [],
    });

    expect(
      within(cardOf("Repost Uji Satu")).queryByRole("link", { name: "Ubah Repost Uji Satu" }),
    ).not.toBeNull();
    expect(
      within(cardOf("Repost Uji Dua")).queryByRole("link", { name: "Ubah Repost Uji Dua" }),
    ).toBeNull();
    expect(
      within(cardOf("Repost Uji Tiga")).queryByRole("link", { name: "Ubah Repost Uji Tiga" }),
    ).toBeNull();
    expect(
      within(cardOf("Lomba Hosted Uji")).queryByRole("link", { name: "Ubah Lomba Hosted Uji" }),
    ).toBeNull();
  });

  it("links a staff repost title to its admin page", async () => {
    await showQueue({ groups: [REPOST_GROUP], frozen: [] });

    const title = within(cardOf("Repost Uji Satu")).getByRole("heading", {
      name: "Repost Uji Satu",
    });
    expect(within(title).getByRole("link").getAttribute("href")).toBe("/admin/reposts/repost_a");
  });

  it("links a visible user repost to its public address", async () => {
    const repost = {
      ...REPOST_GROUP,
      channel: "manual_repost" as const,
      isPubliclyVisible: true,
      competitionSlug: "repost-uji-satu",
    };
    await showQueue({ groups: [repost], frozen: [] });

    const title = within(cardOf("Repost Uji Satu")).getByRole("heading", {
      name: "Repost Uji Satu",
    });
    expect(within(title).getByRole("link").getAttribute("href")).toBe(
      "/competitions/komunitas-pena/repost-uji-satu",
    );
  });

  it("leaves the title of a user repost that is not publicly visible as plain text", async () => {
    const repost = { ...REPOST_GROUP, channel: "manual_repost" as const, isPubliclyVisible: false };
    await showQueue({ groups: [repost], frozen: [] });

    const title = within(cardOf("Repost Uji Satu")).getByRole("heading", {
      name: "Repost Uji Satu",
    });
    expect(within(title).queryByRole("link")).toBeNull();
  });

  it("leaves a hosted group exactly as it was", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const card = cardOf("Lomba Esai Nasional 2027");
    expect(within(card).getByRole("button", { name: "Bekukan" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Turunkan repost" })).toBeNull();
  });

  it("posts only the note to the moderation takedown route and shows the links help", async () => {
    await showQueue({ groups: [REPOST_GROUP], frozen: [] });

    fireEvent.click(screen.getByRole("button", { name: "Turunkan repost" }));
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    expect(within(dialog).queryByRole("checkbox", { name: "Bebaskan tautan" })).toBeNull();
    expect(within(dialog).getByText(STAFF_TAKEDOWN_LINKS_HELP)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turunkan repost" }));

    await waitFor(() => {
      expect(postsTo("/api/platform-ops/reposts/repost_a/moderation-takedown")).toHaveLength(1);
    });
    expect(posts()[0]?.body).toEqual({ note: NOTE_TRIMMED });
  });
});

describe("the title of a report group", () => {
  const titleOf = (title: string): HTMLElement =>
    within(cardOf(title)).getByRole("heading", { name: title });

  it("links a visible hosted lomba to its public address", async () => {
    await showQueue({ groups: [{ ...GROUP, isPubliclyVisible: true }], frozen: [] });

    expect(within(titleOf("Lomba Esai Nasional 2027")).getByRole("link").getAttribute("href")).toBe(
      "/competitions/komunitas-pena/lomba-esai-nasional-2027",
    );
  });

  it("leaves the title of a hosted lomba that is not publicly visible as plain text", async () => {
    await showQueue({ groups: [{ ...GROUP, isPubliclyVisible: false }], frozen: [] });

    expect(within(titleOf("Lomba Esai Nasional 2027")).queryByRole("link")).toBeNull();
  });
});

describe("what the queue shows", () => {
  it("says nothing waits when the queue is empty", async () => {
    await showQueue(EMPTY_QUEUE);

    expect(sent.map((request) => `${request.method} ${request.url}`)).toEqual([`GET ${QUEUE_URL}`]);
    expect(screen.getByRole("heading", { name: "Laporan baru" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sedang dibekukan" })).toBeTruthy();
    expect(screen.getByText(NO_REPORTS_MESSAGE)).toBeTruthy();
    expect(screen.getByText(NO_FROZEN_MESSAGE)).toBeTruthy();
  });

  it("shows a report group with its count, reasons, notes and reporter emails", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    expect(screen.getByRole("heading", { name: "Lomba Esai Nasional 2027" })).toBeTruthy();
    expect(cardOf("Lomba Esai Nasional 2027").querySelector(".queue-card-meta")?.textContent).toBe(
      "Komunitas Pena \u00B7 2 laporan",
    );
    expect(screen.getByText("Penipuan")).toBeTruthy();
    expect(screen.getByText("Lainnya")).toBeTruthy();
    expect(
      screen.getByText("Panitia minta transfer ke rekening pribadi lewat WhatsApp"),
    ).toBeTruthy();
    expect(screen.getByText("Hadiah tidak jelas")).toBeTruthy();
    expect(screen.getByText("rina@example.test")).toBeTruthy();
    expect(screen.getByText("andi@example.test")).toBeTruthy();
    expect(screen.getByText(/^Menunggu /)).toBeTruthy();
    expect(screen.queryByText(/^Terlambat /)).toBeNull();
    expect(screen.getByRole("button", { name: "Tutup laporan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bekukan" })).toBeTruthy();
  });

  it("flags a group whose oldest open report is 7 days old", async () => {
    await showQueue({ groups: [{ ...GROUP, overdue: true }], frozen: [] });

    expect(screen.getByText(/^Terlambat /).getAttribute("data-status")).toBe("overdue");
    expect(screen.queryByText(/^Menunggu /)).toBeNull();
  });

  it("shows a group the viewer is tied to with no reporter, no note and no action", async () => {
    await showQueue({
      groups: [
        {
          ...GROUP,
          viewerConflicted: true,
          reports: [
            { ...R1, reporterEmail: null, note: null },
            { ...R2, reporterEmail: null, note: null },
          ],
        },
      ],
      frozen: [],
    });

    expect(screen.getByText(VIEWER_CONFLICTED_LINE)).toBeTruthy();
    expect(cardOf("Lomba Esai Nasional 2027").querySelector(".queue-card-meta")?.textContent).toBe(
      "Komunitas Pena \u00B7 2 laporan",
    );
    expect(screen.getByText("Penipuan")).toBeTruthy();
    expect(screen.getByText("Lainnya")).toBeTruthy();
    expect(screen.queryByText("Pelapor", { selector: "dt" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tutup laporan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bekukan" })).toBeNull();
  });

  it("offers only Tutup laporan on a group of a competition that is not live", async () => {
    for (const state of ["frozen", "cancelled", "unavailable"] as const) {
      cleanup();
      await showQueue({ groups: [{ ...GROUP, competitionState: state }], frozen: [] });

      expect(screen.getByText(COMPETITION_STATE_LINES[state])).toBeTruthy();
      expect(screen.getByRole("button", { name: "Tutup laporan" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Bekukan" })).toBeNull();
    }
  });

  it("shows a frozen competition with its dates, staff note and both decisions", async () => {
    await showQueue({ groups: [], frozen: [FROZEN] });

    expect(screen.getByRole("heading", { name: "Lomba Puisi 2027" })).toBeTruthy();
    expect(screen.getByText("Dibekukan")).toBeTruthy();
    expect(screen.getByText("batas keputusan")).toBeTruthy();
    expect(
      screen.getByText("Catatan staf", { selector: "dt" }).nextElementSibling?.textContent,
    ).toBe("Diminta transfer di luar rekening yang tertulis.");
    const dateTimes = Array.from(document.querySelectorAll("time")).map((element) =>
      element.getAttribute("datetime"),
    );
    expect(dateTimes).toContain("2027-01-05T03:00:00.000Z");
    expect(dateTimes).toContain("2027-01-12T03:00:00.000Z");
    expect(screen.getByText("2 laporan")).toBeTruthy();
    expect(screen.getByText("Pelapor: dimas@example.test")).toBeTruthy();
    expect(screen.queryByText(NAME_CHECK_PENDING_BADGE)).toBeNull();
    expect(screen.queryByText(TRANSFER_IN_FLIGHT_LINE)).toBeNull();
    expect(screen.queryByText(WORKSPACE_SUSPENDED_LINE)).toBeNull();
    expect(screen.getByRole("button", { name: "Cabut pembekuan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Batalkan karena penipuan" })).toBeTruthy();

    cleanup();
    await showQueue({
      groups: [],
      frozen: [{ ...FROZEN, overdue: true, nameCheckPending: true, transferInFlight: true }],
    });

    expect(document.querySelector('.status-badge[data-status="overdue"]')).not.toBeNull();
    expect(inFooter(NAME_CHECK_PENDING_BADGE).getAttribute("data-status")).toBe("closing");
    expect(screen.getByText(TRANSFER_IN_FLIGHT_LINE)).toBeTruthy();
  });

  it("names the competition whose fraud cancellation froze this one", async () => {
    await showQueue({
      groups: [],
      frozen: [
        {
          ...FROZEN,
          reports: [],
          frozenWithFraudOf: { competitionId: "comp_a", title: "Lomba Esai Nasional 2027" },
        },
      ],
    });

    expect(
      screen.getByText("Ikut dibekukan karena penipuan pada \u201CLomba Esai Nasional 2027\u201D."),
    ).toBeTruthy();
    expect(screen.queryByText(/ laporan$/)).toBeNull();
    expect(screen.getByRole("button", { name: "Cabut pembekuan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Batalkan karena penipuan" })).toBeTruthy();
  });

  it("offers no lift while the workspace is suspended and says why", async () => {
    await showQueue({ groups: [], frozen: [{ ...FROZEN, workspaceSuspended: true }] });

    expect(screen.getByText(WORKSPACE_SUSPENDED_LINE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cabut pembekuan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Batalkan karena penipuan" })).toBeTruthy();
  });

  it("shows a frozen competition the viewer is tied to with no action", async () => {
    await showQueue({
      groups: [],
      frozen: [
        {
          ...FROZEN,
          viewerConflicted: true,
          reports: [
            { ...R3, reporterEmail: null },
            { ...R4, reporterEmail: null },
          ],
        },
      ],
    });

    expect(screen.getByText(VIEWER_CONFLICTED_LINE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cabut pembekuan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Batalkan karena penipuan" })).toBeNull();
  });
});

describe("the cards", () => {
  const NOW = new Date("2026-12-07T10:00:00.000Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  const useFixedNow = () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  };

  it("writes the meta line of a frozen competition", async () => {
    await showQueue({
      groups: [],
      frozen: [
        { ...FROZEN, title: "Lomba Biasa", reports: [] },
        {
          ...FROZEN,
          competitionId: "comp_c",
          title: "Lomba Ikutan",
          reports: [],
          frozenWithFraudOf: { competitionId: "comp_a", title: "Lomba Asal" },
          frozenAutomatically: true,
        },
        {
          ...FROZEN,
          competitionId: "comp_d",
          title: "Lomba Tertahan",
          reports: [],
          frozenWithSuspension: true,
          frozenAutomatically: true,
        },
      ],
    });

    const plainMeta = cardOf("Lomba Biasa").querySelector(".queue-card-meta");
    const followMeta = cardOf("Lomba Ikutan").querySelector(".queue-card-meta");
    expect(plainMeta?.textContent).toBe("Komunitas Pena");
    expect(followMeta?.textContent).toBe("Komunitas Pena \u00B7 Dibekukan otomatis");
    const suspendedMeta = cardOf("Lomba Tertahan").querySelector(".queue-card-meta");
    expect(suspendedMeta?.textContent).toBe("Komunitas Pena \u00B7 Dibekukan otomatis");
  });

  it("says a freeze of a suspension was automatic and names no other competition", async () => {
    await showQueue({
      groups: [],
      frozen: [
        {
          ...FROZEN,
          title: "Lomba Ditangguhkan",
          reports: [],
          frozenWithSuspension: true,
          frozenAutomatically: true,
        },
      ],
    });

    const card = cardOf("Lomba Ditangguhkan");
    expect(card.querySelector(".queue-card-meta")?.textContent).toBe(
      "Komunitas Pena \u00B7 Dibekukan otomatis",
    );
    expect(card.textContent).not.toContain("Ikut dibekukan karena penipuan");
  });

  it("shows a freeze of a suspension with the days it has waited and no decision date", async () => {
    useFixedNow();
    await showQueue({
      groups: [],
      frozen: [
        {
          ...FROZEN,
          title: "Lomba Ditangguhkan",
          reports: [],
          frozenAt: "2026-11-29T10:00:00.000Z",
          decisionDueAt: null,
          frozenWithSuspension: true,
        },
      ],
    });

    const card = cardOf("Lomba Ditangguhkan");
    expect(inFooter("Menunggu 8 hari").getAttribute("data-status")).toBe("awaiting");
    expect(card.querySelector("footer p")?.textContent).toBe("Dibekukan 29 Nov 2026");
    expect(card.textContent).not.toContain("batas keputusan");
    expect(card.querySelector(".deadline-bar-track")).toBeNull();
    expect(card.querySelector(".queue-card-header-aside")).toBeNull();
  });

  it("shows the deadline in the pill", async () => {
    useFixedNow();
    await showQueue({
      groups: [],
      frozen: [
        {
          ...FROZEN,
          title: "Lomba Lewat",
          decisionDueAt: "2026-12-06T10:00:00.000Z",
          overdue: true,
        },
        {
          ...FROZEN,
          competitionId: "comp_c",
          title: "Lomba Sisa",
          decisionDueAt: "2026-12-12T10:00:00.000Z",
          overdue: false,
        },
      ],
    });

    expect(inFooter("Lewat 1 hari").getAttribute("data-status")).toBe("overdue");
    expect(inFooter("Sisa 5 hari").getAttribute("data-status")).toBe("awaiting");
  });

  it("shows the staff note as a pair and never as a pill", async () => {
    await showQueue({ groups: [], frozen: [{ ...FROZEN, reports: [] }] });

    const label = screen.getByText("Catatan staf", { selector: "dt" });
    expect(label.nextElementSibling?.textContent).toBe(
      "Diminta transfer di luar rekening yang tertulis.",
    );
    expect(label.closest("dl")?.classList.contains("queue-card-facts")).toBe(true);
    expect(screen.queryByText("Penipuan", { selector: ".status-badge" })).toBeNull();
  });

  it("orders the buttons of a frozen competition", async () => {
    await showQueue({ groups: [], frozen: [FROZEN] });

    const card = cardOf("Lomba Puisi 2027");
    const lift = within(card).getByRole("button", { name: "Cabut pembekuan" });
    const cancel = within(card).getByRole("button", { name: "Batalkan karena penipuan" });
    expect(cancel.compareDocumentPosition(lift) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lift.getAttribute("data-variant")).toBe("outline");
    expect(cancel.getAttribute("data-variant")).toBe("outline");
  });

  it("shows the waiting days of a new report group in the pill", async () => {
    useFixedNow();
    await showQueue({
      groups: [{ ...GROUP, oldestOpenAt: "2026-11-29T10:00:00.000Z", overdue: false }],
      frozen: [],
    });

    expect(screen.getByText("Menunggu 8 hari")).toBeTruthy();
  });

  it("orders the buttons of a hosted live report group", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const card = cardOf("Lomba Esai Nasional 2027");
    const freeze = within(card).getByRole("button", { name: "Bekukan" });
    const close = within(card).getByRole("button", { name: "Tutup laporan" });
    expect(close.compareDocumentPosition(freeze) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("orders the buttons of a new hosted report as Tutup laporan then Bekukan", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const footer = cardOf("Lomba Esai Nasional 2027").querySelector("footer") as HTMLElement;
    const names = within(footer)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual(["Tutup laporan", "Bekukan"]);
  });

  it("orders the buttons of a frozen card as Batalkan karena penipuan then Cabut pembekuan", async () => {
    await showQueue({ groups: [], frozen: [FROZEN] });

    const footer = cardOf("Lomba Puisi 2027").querySelector("footer") as HTMLElement;
    const names = within(footer)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual(["Batalkan karena penipuan", "Cabut pembekuan"]);
  });

  it("puts the dates in the header and the bar in the main content of a frozen card", async () => {
    await showQueue({ groups: [], frozen: [FROZEN] });

    const card = cardOf("Lomba Puisi 2027");
    const header = card.querySelector("header") as HTMLElement;
    expect(within(header).getByText("Dibekukan")).toBeTruthy();
    expect(header.querySelector("[data-progress]")).toBeNull();
    const bar = card.querySelector("[data-progress]") as HTMLElement;
    expect(bar.closest(".queue-card-main")).not.toBeNull();
  });
});

describe("the wide card", () => {
  it("puts the report list in the header of a new report card", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const card = cardOf("Lomba Esai Nasional 2027");
    const header = card.querySelector("header") as HTMLElement;
    expect(within(header).getByText("Penipuan")).toBeTruthy();
    expect(within(header).getByText("Lainnya")).toBeTruthy();
    expect(card.querySelector(".queue-card-main")).toBeNull();
  });

  it("writes the report count in the meta line of a new report card", async () => {
    await showQueue({ groups: [{ ...GROUP, reports: [R1] }], frozen: [] });

    const meta = cardOf("Lomba Esai Nasional 2027").querySelector(".queue-card-meta");
    expect(meta?.textContent).toBe("Komunitas Pena \u00B7 1 laporan");
  });

  it("shows a report as pairs in the header", async () => {
    await showQueue({ groups: [{ ...GROUP, reports: [R1] }], frozen: [] });

    const card = cardOf("Lomba Esai Nasional 2027");
    const header = card.querySelector("header") as HTMLElement;
    const valueOf = (label: string) =>
      within(header).getByText(label, { selector: "dt" }).nextElementSibling;
    expect(valueOf("Alasan")?.textContent).toBe("Penipuan");
    expect(valueOf("Tanggal")?.querySelector("time")?.getAttribute("datetime")).toBe(R1.createdAt);
    expect(valueOf("Pelapor")?.textContent).toBe("rina@example.test");
    expect(valueOf("Catatan")?.textContent).toBe(R1.note);
    expect(card.querySelector("main")).toBeNull();
  });

  it("stacks one row of pairs per report", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const header = cardOf("Lomba Esai Nasional 2027").querySelector("header") as HTMLElement;
    const rows = header.querySelectorAll(".queue-card-pairs");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Penipuan")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("Lainnya")).toBeTruthy();
  });

  it("uses small buttons on a new report card", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });

    const footer = cardOf("Lomba Esai Nasional 2027").querySelector("footer") as HTMLElement;
    const buttons = within(footer).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("data-size"))).toEqual(["sm", "sm"]);
  });

  it("puts the destructive button flush right when it is alone", async () => {
    await showQueue({ groups: [], frozen: [{ ...FROZEN, workspaceSuspended: true }] });

    const footer = cardOf("Lomba Puisi 2027").querySelector("footer") as HTMLElement;
    const actions = footer.querySelector(".queue-card-actions") as HTMLElement;
    const buttons = within(actions).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.parentElement).toBe(actions);
    expect(actions.querySelector(".queue-card-destructive")).toBeNull();
  });
});

describe("what staff decide", () => {
  it("closes the reports staff saw with a note", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });
    decisionResponse = () => {
      queue = EMPTY_QUEUE;
      return jsonResponse({ closedReportIds: ["rep_1", "rep_2"] });
    };

    const dialog = openDialog("close");

    expect(within(dialog).getByText(CLOSE_SENTENCE)).toBeTruthy();
    expect(within(dialog).queryByText(NOTE_TO_ORGANIZER_HELP)).toBeNull();
    expect(within(dialog).queryByRole("combobox")).toBeNull();

    pressPrimary(dialog, "close");

    const noteField = within(dialog).getByLabelText(NOTE_LABEL);
    expect(await within(dialog).findByText(NOTE_MISSING_MESSAGE)).toBeTruthy();
    expect(posts()).toEqual([]);
    expect(noteField.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => {
      expect(document.activeElement).toBe(noteField);
    });

    typeNote(dialog, NOTE_TYPED);
    pressPrimary(dialog, "close");

    await waitFor(() => {
      expect(screen.getByText(CLOSED_MESSAGE)).toBeTruthy();
    });
    const closePosts = postsTo(routeOf("comp_a", "reports/close"));
    expect(closePosts).toHaveLength(1);
    expect(posts()).toHaveLength(1);
    expect(closePosts[0]?.headers[SESSION_USER_HEADER]).toBeUndefined();
    expect(closePosts[0]?.body).toEqual({ reportIds: ["rep_1", "rep_2"], note: NOTE_TRIMMED });
    expect(toastOf(CLOSED_MESSAGE)?.getAttribute("data-toast-type")).toBe("success");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(queueReads()).toHaveLength(2);
    });
  });

  it("freezes a competition for the reports staff saw with a guideline and a note", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });
    decisionResponse = () =>
      jsonResponse({
        competitionId: "comp_a",
        frozenAt: "2027-01-05T03:00:00.000Z",
        actionedReportIds: ["rep_1", "rep_2"],
      });

    const dialog = openDialog("freeze");

    expect(within(dialog).getByText(FREEZE_SENTENCE)).toBeTruthy();
    expect(within(dialog).getByText(NOTE_TO_ORGANIZER_HELP)).toBeTruthy();

    pressPrimary(dialog, "freeze");

    const trigger = within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME });
    expect(await within(dialog).findByText(GUIDELINE_MISSING_MESSAGE)).toBeTruthy();
    expect(within(dialog).getByText(NOTE_MISSING_MESSAGE)).toBeTruthy();
    expect(posts()).toEqual([]);
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.getAttribute("aria-describedby")).toBe("report-decision-guideline-error");
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });

    fillAndSend(dialog, "freeze");

    await waitFor(() => {
      expect(screen.getByText(FROZEN_MESSAGE)).toBeTruthy();
    });
    const freezePosts = postsTo(routeOf("comp_a", "freeze"));
    expect(freezePosts).toHaveLength(1);
    expect(freezePosts[0]?.headers[SESSION_USER_HEADER]).toBeUndefined();
    expect(freezePosts[0]?.body).toEqual({
      reportIds: ["rep_1", "rep_2"],
      guidelineItem: "tanpa-kata-sandi",
      note: NOTE_TRIMMED,
    });
  });

  it("lifts a freeze and says whether the competition waits for its organizer", async () => {
    for (const dateCheckRequired of [false, true]) {
      cleanup();
      sent.length = 0;
      await showQueue({ groups: [], frozen: [FROZEN] });
      decisionResponse = () => jsonResponse({ competitionId: "comp_b", dateCheckRequired });

      const dialog = openDialog("lift");

      expect(within(dialog).getByText(LIFT_SENTENCE)).toBeTruthy();
      expect(within(dialog).getByText(NOTE_TO_ORGANIZER_HELP)).toBeTruthy();
      expect(within(dialog).queryByRole("combobox")).toBeNull();

      typeNote(dialog, NOTE_TYPED);
      pressPrimary(dialog, "lift");

      const expectedToast = dateCheckRequired ? LIFTED_WAITING_MESSAGE : LIFTED_MESSAGE;
      await waitFor(() => {
        expect(screen.getByText(expectedToast)).toBeTruthy();
      });
      const liftPosts = postsTo(routeOf("comp_b", "unfreeze"));
      expect(liftPosts).toHaveLength(1);
      expect(liftPosts[0]?.body).toEqual({ note: NOTE_TRIMMED });
    }
  });

  it("cancels a frozen competition for fraud with the open reports staff saw", async () => {
    const answer = {
      competitionId: "comp_b",
      cancelledAt: "2027-01-08T03:00:00.000Z",
      frozenCompetitionIds: [],
    };
    await showQueue({ groups: [], frozen: [{ ...FROZEN, transferInFlight: true }] });
    decisionResponse = () => jsonResponse(answer);

    const firstDialog = openDialog("fraud");

    expect(within(firstDialog).getByText(FRAUD_SENTENCE)).toBeTruthy();
    expect(within(firstDialog).getByText(NOTE_TO_ORGANIZER_HELP)).toBeTruthy();
    expect(within(firstDialog).getByText(TRANSFER_IN_FLIGHT_LINE)).toBeTruthy();

    fillAndSend(firstDialog, "fraud");

    await waitFor(() => {
      expect(screen.getByText(FRAUD_CANCELLED_MESSAGE)).toBeTruthy();
    });
    const firstPosts = postsTo(routeOf("comp_b", "fraud-cancel"));
    expect(firstPosts).toHaveLength(1);
    expect(firstPosts[0]?.body).toEqual({
      reportIds: ["rep_3"],
      guidelineItem: "tanpa-kata-sandi",
      note: NOTE_TRIMMED,
    });

    cleanup();
    sent.length = 0;
    await showQueue({ groups: [], frozen: [{ ...FROZEN, reports: [], transferInFlight: false }] });
    decisionResponse = () => jsonResponse(answer);

    const secondDialog = openDialog("fraud");

    expect(within(secondDialog).getByText(FRAUD_SENTENCE)).toBeTruthy();
    expect(within(secondDialog).getByText(NOTE_TO_ORGANIZER_HELP)).toBeTruthy();
    expect(within(secondDialog).queryByText(TRANSFER_IN_FLIGHT_LINE)).toBeNull();

    fillAndSend(secondDialog, "fraud");

    await waitFor(() => {
      expect(postsTo(routeOf("comp_b", "fraud-cancel"))).toHaveLength(1);
    });
    expect(postsTo(routeOf("comp_b", "fraud-cancel"))[0]?.body).toEqual({
      reportIds: [],
      guidelineItem: "tanpa-kata-sandi",
      note: NOTE_TRIMMED,
    });
  });
});

type RefusalRow = {
  action: ActionName;
  code: string;
  status: number;
  copy: string;
};

const REFUSALS: RefusalRow[] = [
  {
    action: "close",
    code: "report_nothing_open",
    status: 409,
    copy: "Laporan ini sudah ditangani. Muat ulang halaman untuk melihat antrean terbaru.",
  },
  { action: "close", code: "operator_actor_conflicted", status: 403, copy: VIEWER_CONFLICTED_LINE },
  {
    action: "freeze",
    code: "competition_already_frozen",
    status: 409,
    copy: "Lomba ini sudah dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
  },
  {
    action: "freeze",
    code: "competition_not_freezable",
    status: 409,
    copy: "Lomba ini tidak lagi terbit atau sudah dibatalkan, jadi tidak dapat dibekukan.",
  },
  {
    action: "freeze",
    code: "report_guideline_unknown",
    status: 400,
    copy: "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
  },
  {
    action: "lift",
    code: "freeze_lift_workspace_suspended",
    status: 409,
    copy: WORKSPACE_SUSPENDED_LINE,
  },
  {
    action: "lift",
    code: "competition_not_frozen",
    status: 409,
    copy: "Lomba ini tidak lagi dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
  },
  { action: "fraud", code: "fraud_cancel_retry", status: 409, copy: FRAUD_RETRY_MESSAGE },
  {
    action: "fraud",
    code: "competition_already_cancelled",
    status: 409,
    copy: "Lomba ini sudah dibatalkan. Muat ulang halaman untuk melihat antrean terbaru.",
  },
  {
    action: "close",
    code: "report_decision_note_required",
    status: 400,
    copy: NOTE_MISSING_MESSAGE,
  },
  {
    action: "freeze",
    code: "report_guideline_required",
    status: 400,
    copy: GUIDELINE_MISSING_MESSAGE,
  },
  {
    action: "close",
    code: "report_competition_not_found",
    status: 404,
    copy: "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  },
  {
    action: "lift",
    code: "competition_not_found",
    status: 404,
    copy: "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  },
  {
    action: "freeze",
    code: "operator_actor_not_found",
    status: 403,
    copy: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  },
  {
    action: "lift",
    code: "operator_actor_not_platform_ops",
    status: 403,
    copy: "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  },
  {
    action: "fraud",
    code: "operator_actor_suspended",
    status: 403,
    copy: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  },
  { action: "close", code: "unexpected_code", status: 500, copy: DECISION_FALLBACK.close },
  { action: "freeze", code: "unexpected_code", status: 500, copy: DECISION_FALLBACK.freeze },
  { action: "lift", code: "unexpected_code", status: 500, copy: DECISION_FALLBACK.lift },
  { action: "fraud", code: "unexpected_code", status: 500, copy: DECISION_FALLBACK.fraud },
];

describe("what staff read when a decision is refused", () => {
  it("shows each refusal inside the dialog and keeps it open", async () => {
    for (const { action, code, status, copy } of REFUSALS) {
      cleanup();
      sent.length = 0;
      await showQueue(fixtureFor(action));
      decisionResponse = () =>
        jsonResponse({ error: { code, message: "raw server text" } }, status);
      const dialog = openDialog(action);

      fillAndSend(dialog, action);

      await waitFor(() => {
        expect(within(dialog).getByRole("alert").textContent).toContain(copy);
      });
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.queryByText("raw server text")).toBeNull();
      expect(successToasts()).toEqual([]);
      expect(queueReads()).toHaveLength(1);
    }

    cleanup();
    sent.length = 0;
    await showQueue(fixtureFor("fraud"));
    decisionResponse = () => {
      throw new TypeError("network down");
    };
    const dialog = openDialog("fraud");

    fillAndSend(dialog, "fraud");

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(NETWORK_ERROR_MESSAGE);
    });
    expect(successToasts()).toEqual([]);
    expect(queueReads()).toHaveLength(1);
  });
});

describe("the pages the browser keeps after a decision", () => {
  it("are read again after a lift the server took", async () => {
    await showQueue(fixtureFor("lift"));

    fillAndSend(openDialog("lift"), "lift");

    await waitFor(() => expect(queueReads()).toHaveLength(2));
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("are left alone after a refused lift", async () => {
    await showQueue(fixtureFor("lift"));
    decisionResponse = () => jsonResponse({ error: { code: "competition_not_frozen" } }, 409);
    const dialog = openDialog("lift");

    fillAndSend(dialog, "lift");

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Lomba ini tidak lagi dibekukan.",
      );
    });
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});

describe("the press and the load", () => {
  it("shows the press as waiting until the server answers", async () => {
    await showQueue({ groups: [GROUP], frozen: [] });
    let resolveDecision: (response: Response) => void = () => {};
    decisionResponse = () =>
      new Promise<Response>((resolve) => {
        resolveDecision = resolve;
      });

    const dialog = openDialog("close");
    typeNote(dialog, NOTE_TYPED);
    pressPrimary(dialog, "close");

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Tutup laporan" }).getAttribute("aria-busy"),
      ).toBe("true");
    });

    await act(async () => {
      resolveDecision(jsonResponse({ closedReportIds: ["rep_1", "rep_2"] }));
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("offers a reload when the queue cannot be read", async () => {
    queueResponses = [() => jsonResponse({}, 500)];
    renderQueue();

    expect(await screen.findByText("Antrean belum dapat dimuat")).toBeTruthy();
    expect(toastOf(QUEUE_LOAD_FALLBACK)?.getAttribute("data-toast-type")).toBe("error");

    fireEvent.click(screen.getByRole("button", { name: "Muat ulang" }));

    expect(await screen.findByText(NO_REPORTS_MESSAGE)).toBeTruthy();

    cleanup();
    queueResponses = [
      () => {
        throw new TypeError("network down");
      },
    ];
    renderQueue();

    expect(await screen.findByText("Antrean belum dapat dimuat")).toBeTruthy();
    expect(toastOf(QUEUE_LOAD_NETWORK_MESSAGE)?.getAttribute("data-toast-type")).toBe("error");
  });
});

describe("one list of the report queue on its own page", () => {
  it("reads only its list by page, shows only that list, and reads the next page from the pager", async () => {
    decisionResponse = () => jsonResponse({ reportQueue: EMPTY_QUEUE, total: 21 });
    render(
      <UIPrimitivesProvider>
        <ReportQueue section="frozen" />
      </UIPrimitivesProvider>,
    );
    await screen.findByRole("heading", { level: 2, name: "Sedang dibekukan" });
    const shownLists = ["Laporan baru", "Sedang dibekukan"].filter(
      (name) => screen.queryByRole("heading", { level: 2, name }) !== null,
    );

    const pager = screen.getByRole("navigation", { name: "Halaman antrean laporan" });
    fireEvent.click(within(pager).getByRole("button", { name: "Selanjutnya" }));

    await waitFor(() =>
      expect(sent.map((request) => request.url)).toContain(`${QUEUE_URL}?section=frozen&page=2`),
    );
    expect({ shownLists, firstRead: sent[0]?.url }).toEqual({
      shownLists: ["Sedang dibekukan"],
      firstRead: `${QUEUE_URL}?section=frozen&page=1`,
    });
  });

  it("reads the frozen list of one institution, says so and links back to the whole list", async () => {
    decisionResponse = () => jsonResponse({ reportQueue: EMPTY_QUEUE, total: 0 });
    render(
      <UIPrimitivesProvider>
        <ReportQueue section="frozen" institutionSlug="komunitas-pena" />
      </UIPrimitivesProvider>,
    );
    await screen.findByRole("heading", { level: 2, name: "Sedang dibekukan" });

    const line = screen.getByRole("status");
    const showAll = within(line).getByRole("link", { name: "Tampilkan semua" });
    expect({
      firstRead: sent[0]?.url,
      line: line.textContent,
      showAllHref: showAll.getAttribute("href"),
      emptySentence: screen.getByText(NO_FROZEN_MESSAGE).textContent,
    }).toEqual({
      firstRead: `${QUEUE_URL}?section=frozen&page=1&institution=komunitas-pena`,
      line: "Lomba yang dibekukan dari komunitas-penaTampilkan semua",
      showAllHref: "/admin/host-checks/laporan/dibekukan",
      emptySentence: NO_FROZEN_MESSAGE,
    });
  });
});
