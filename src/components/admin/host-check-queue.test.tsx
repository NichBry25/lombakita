// @vitest-environment jsdom

// The staff host check queue, rendered inside the real UIPrimitivesProvider so the pop-ups and the
// toasts are the real ones. fetch is the only stub: the queue route and the decision route answer
// in the shapes their route tests pin.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { HostCheckQueue, type HostCheckQueueItem } from "./host-check-queue";

const QUEUE_URL = "/api/platform-ops/host-checks?page=1";
const CHECK_URL = "/api/platform-ops/host-checks/check_1";
const KONTAK_TEXT = "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.";

const itemFixture = (overrides: Partial<HostCheckQueueItem> = {}): HostCheckQueueItem => ({
  id: "check_1",
  submittedAt: "2026-11-20T03:00:00.000Z",
  overdue: false,
  host: {
    userId: "user_host",
    fullName: "Rina Pratama",
    mobileNumber: "0812345678",
    email: "rina@acme.example",
    trustRemovedAt: null,
    trustRemovalReason: null,
  },
  draft: {
    competitionId: "comp_1",
    title: "Lomba Esai Nasional",
    slug: "lomba-esai-nasional",
    description: "Deskripsi lomba untuk pengujian.",
    cabang: [
      {
        title: "Esai Umum",
        mode: "individual",
        topics: ["essay", "law"],
        description: null,
        feeWaves: [],
      },
    ],
    images: [],
    contacts: [
      { id: "contact_1", name: "Budi Santoso", phone: "6281234567890", roleLabel: "Ketua panitia" },
      { id: "contact_2", name: "Sari Dewi", phone: "6281298765432", roleLabel: "Sekretaris" },
    ],
    prizes: [],
    requiredDocuments: [],
    stages: [],
    location: "online",
    locationCity: null,
    eligibilityNote: null,
    guidebookUrl: null,
    registrationStartAt: "2026-12-01T03:00:00.000Z",
    registrationEndAt: "2026-12-10T03:00:00.000Z",
    eventStartAt: "2026-12-12T03:00:00.000Z",
    eventEndAt: "2026-12-13T03:00:00.000Z",
    resultAnnouncementAt: "2026-12-20T03:00:00.000Z",
    institutionName: "Universitas Contoh",
  },
  earlierTurnDowns: [],
  removedHostMatch: null,
  ...overrides,
});

type SentRequest = { url: string; method: string; body: unknown };

const sent: SentRequest[] = [];
let queueItems: HostCheckQueueItem[] = [];
let queueResponses: Array<() => Response | Promise<Response>> = [];
let decisionResponse: () => Response = () => jsonResponse({});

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
    body: rawBody === null ? null : JSON.parse(rawBody),
  });
  if (url === QUEUE_URL) {
    const next = queueResponses.shift();
    return next ? next() : jsonResponse({ hostChecks: queueItems });
  }
  return decisionResponse();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  queueItems = [];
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
      <HostCheckQueue />
    </UIPrimitivesProvider>,
  );

const showQueue = async (items: HostCheckQueueItem[]) => {
  queueItems = items;
  renderQueue();
  await screen.findByRole("heading", { name: items[0]?.draft.title ?? "" });
};

const factOf = (label: string): string | null | undefined =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

const cabangGroupOf = (): HTMLElement =>
  screen.getByText("Cabang lomba", { selector: "dt" }).closest("div") as HTMLElement;

const cabangLinesOf = (): string[] =>
  within(cabangGroupOf())
    .queryAllByRole("listitem")
    .map((line) => line.textContent ?? "");

// The card draws its status twice, one copy for each width. These tests read the footer copy.
const inFooter = (matcher: string | RegExp): HTMLElement => {
  const copy = screen.getAllByText(matcher).find((element) => element.closest("footer") !== null);
  if (copy === undefined) throw new Error(`No footer copy of ${String(matcher)}`);
  return copy;
};

const metaLineOf = (title: string): string | null | undefined =>
  screen.getByRole("heading", { level: 2, name: title }).nextElementSibling?.textContent;

const scheduleItemOf = (label: string): HTMLElement =>
  screen.getByText(label).closest("li") as HTMLElement;

const toastOf = (text: string): Element | null =>
  screen.getByText(text).closest("[data-toast-type]");

const postsTo = (url: string): SentRequest[] =>
  sent.filter((request) => request.url === url && request.method === "POST");

const queueReads = (): SentRequest[] => sent.filter((request) => request.url === QUEUE_URL);

const answered = (status: "approved" | "rejected", published: boolean) => () =>
  jsonResponse({ hostCheck: { id: "check_1", userId: "user_host", status, published } });

const openTurnDownDialog = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
  return screen.getByRole("dialog");
};

const pickGuideline = (dialog: HTMLElement) => {
  fireEvent.click(
    within(dialog).getByRole("combobox", { name: "Pedoman yang tidak dipenuhi (wajib)" }),
  );
  fireEvent.click(within(dialog).getByRole("option", { name: KONTAK_TEXT }));
};

const typeNote = (dialog: HTMLElement, note: string) => {
  fireEvent.change(
    within(dialog).getByLabelText(/^Catatan untuk penyelenggara(?: \* \(wajib\)| \(opsional\))?$/),
    { target: { value: note } },
  );
};

describe("what the queue shows", () => {
  it("shows each open check with the person, the draft and a Menunggu badge", async () => {
    await showQueue([itemFixture()]);

    expect(metaLineOf("Lomba Esai Nasional")).toBe(
      "Universitas Contoh · Esai, Hukum · Individu · Gratis",
    );
    expect(inFooter(/^Menunggu /).getAttribute("data-status")).toBe("awaiting");
    expect(factOf("Nama")).toBe("Rina Pratama");
    expect(factOf("Nomor ponsel")).toBe("0812345678");
    expect(factOf("Email akun")).toBe("rina@acme.example");
    expect(screen.queryByRole("heading", { name: "Penyelenggara" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Jadwal" })).toBeNull();
    expect(screen.queryByText("Cabang lomba")).toBeNull();
    expect(factOf("Lokasi")).toBe("Online");
    expect(factOf("Kontak panitia")).toBe(
      "Budi Santoso · Ketua panitia · +6281234567890Sari Dewi · Sekretaris · +6281298765432",
    );
    expect(screen.getByText("Deskripsi lomba untuk pengujian.")).toBeTruthy();
    expect(screen.queryByText("Penolakan sebelumnya")).toBeNull();
  });

  it("puts the description in the header of the card", async () => {
    await showQueue([itemFixture()]);

    const header = screen
      .getByRole("heading", { level: 2, name: "Lomba Esai Nasional" })
      .closest("header");
    expect(
      within(header as HTMLElement).getByText("Deskripsi lomba untuk pengujian."),
    ).toBeTruthy();
  });

  it("uses small buttons in the footer", async () => {
    await showQueue([itemFixture()]);

    const footer = inFooter(/^Menunggu /).closest("footer") as HTMLElement;
    const buttons = within(footer).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("data-size"))).toEqual(["sm", "sm"]);
  });

  it("lists the five facts in one group in the order Nama, Nomor ponsel, Email akun, Kontak panitia, Lokasi", async () => {
    await showQueue([itemFixture()]);

    const group = screen.getByText("Nama", { selector: "dt" }).closest("dl");
    const labels = Array.from(group?.querySelectorAll("dt") ?? []).map((term) => term.textContent);
    expect(labels).toEqual(["Nama", "Nomor ponsel", "Email akun", "Kontak panitia", "Lokasi"]);
  });

  it("puts the pill and the sent date in the footer and the buttons in the order Tolak then Setujui dan tayangkan", async () => {
    await showQueue([itemFixture()]);

    const footer = inFooter(/^Menunggu /).closest("footer") as HTMLElement;
    expect(within(footer).getByText("Dikirim").querySelector("time")).not.toBeNull();
    const buttons = within(footer).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Tolak", "Setujui dan tayangkan"]);
  });

  it("marks a check sent more than 7 days ago Terlambat", async () => {
    await showQueue([itemFixture({ overdue: true })]);

    expect(inFooter(/^Terlambat /).getAttribute("data-status")).toBe("overdue");
    expect(screen.queryByText(/^Menunggu /)).toBeNull();
  });

  it("shows a dash for an empty fact and keeps the words for a screen reader", async () => {
    await showQueue([itemFixture({ draft: { ...itemFixture().draft, location: null } })]);

    const value = screen.getByText("Lokasi", { selector: "dt" }).nextElementSibling;
    expect(value?.querySelector("[aria-hidden='true']")?.textContent).toBe("-");
    expect(value?.querySelector(".sr-only")?.textContent).toBe("Belum diisi");
  });

  it("shows no approval sentence on the card", async () => {
    await showQueue([itemFixture()]);

    expect(screen.queryByText(/Jika disetujui, akun ini menjadi tepercaya/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));
    expect(
      screen.getByText("Akun ini menjadi tepercaya dan draf Lomba Esai Nasional langsung tayang."),
    ).toBeTruthy();
  });

  it("shows a dash for a field the host left empty and shows the fee of a paid draft", async () => {
    await showQueue([
      itemFixture({
        draft: {
          ...itemFixture().draft,
          cabang: [
            { title: "", mode: null, topics: [], description: null, feeWaves: [] },
            {
              title: "Fisika",
              mode: "team",
              topics: ["essay"],
              description: null,
              feeWaves: [{ amount: 50000, endsOn: null }],
            },
          ],
          resultAnnouncementAt: null,
          contacts: [],
        },
      }),
    ]);

    expect(scheduleItemOf("Pengumuman hasil").textContent).toContain("Belum diisi");
    expect(factOf("Kontak panitia")).toBe("-Belum diisi");
    expect(cabangLinesOf()).toEqual([
      "- · - · - · Gratis",
      `Fisika · Tim · Esai · ${formatRupiah(50000, "IDR")}`,
    ]);
  });

  it("shows every value that goes public, with both prices and the address as a link", async () => {
    const base = itemFixture().draft;
    await showQueue([
      itemFixture({
        draft: {
          ...base,
          location: "offline",
          locationCity: "Bandung",
          eligibilityNote: "Warga Indonesia.\nUsia bebas.",
          guidebookUrl: "https://files.example.test/panduan.pdf",
          cabang: [
            {
              ...base.cabang[0]!,
              description: "Babak umum.",
              feeWaves: [
                { amount: 50000, endsOn: "2027-03-01" },
                { amount: 75000, endsOn: null },
              ],
            },
          ],
          stages: [
            {
              title: "Penyisihan",
              description: "Kirim esai.",
              startsAt: "2026-12-11T03:00:00.000Z",
              endsAt: null,
              platformLabel: "Daring",
            },
          ],
        },
      }),
    ]);

    expect(factOf("Lokasi")).toBe("Offline · Bandung");
    expect(factOf("Kelayakan")).toBe("Warga Indonesia.\nUsia bebas.");
    const cabang = cabangGroupOf().textContent;
    expect(cabang).toContain("Individu · Esai, Hukum");
    expect(cabang).toContain(`${formatRupiah(50000, "IDR")} · sampai 1 Maret 2027`);
    expect(cabang).toContain(`${formatRupiah(75000, "IDR")} · sampai pendaftaran ditutup`);
    expect(cabang).toContain("Babak umum.");
    expect(metaLineOf("Lomba Esai Nasional")).toBe(
      `Universitas Contoh · Esai, Hukum · Individu · ${formatRupiah(50000, "IDR")}`,
    );
    const link = screen.getByRole("link", { name: "https://files.example.test/panduan.pdf" });
    expect(link.getAttribute("href")).toBe("https://files.example.test/panduan.pdf");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(factOf("Tahapan & linimasa")).toContain("Penyisihan · Daring · ");
    expect(factOf("Tahapan & linimasa")).toContain("Kirim esai.");
    expect(factOf("Tahapan & linimasa")).not.toContain(" sampai ");
  });

  it("shows the slug of the draft as text under its label", async () => {
    await showQueue([itemFixture()]);

    expect(factOf("Slug")).toBe("lomba-esai-nasional");
    expect(screen.queryByRole("link", { name: "lomba-esai-nasional" })).toBeNull();
  });

  it("shows the empty value in the three new rows of a draft without them", async () => {
    await showQueue([itemFixture()]);

    expect([factOf("Kelayakan"), factOf("Buku panduan"), factOf("Tahapan & linimasa")]).toEqual([
      "-Belum diisi",
      "-Belum diisi",
      "-Belum diisi",
    ]);
  });

  it("shows an address that starts with javascript: as text and not as a link", async () => {
    const draft = { ...itemFixture().draft, guidebookUrl: "javascript:alert(1)" };
    await showQueue([itemFixture({ draft })]);

    expect(factOf("Buku panduan")).toBe("javascript:alert(1)");
    expect(screen.queryByRole("link", { name: "javascript:alert(1)" })).toBeNull();
  });

  it("lists a single cabang with a description without its title", async () => {
    const base = itemFixture().draft;
    const cabang = [{ ...base.cabang[0]!, description: "Babak umum." }];
    await showQueue([itemFixture({ draft: { ...base, cabang } })]);

    expect(cabangLinesOf()).toEqual(["Individu · Esai, Hukum · GratisBabak umum."]);
    expect(cabangGroupOf().textContent).not.toContain("Esai Umum");
  });

  it("writes a hyphen in the meta line for a draft with no cabang", async () => {
    await showQueue([itemFixture({ draft: { ...itemFixture().draft, cabang: [] } })]);

    expect(metaLineOf("Lomba Esai Nasional")).toBe("Universitas Contoh · -");
    expect(screen.queryByText("Cabang lomba")).toBeNull();
  });

  it("writes the meta line of a draft with one cabang", async () => {
    await showQueue([
      itemFixture({
        draft: {
          ...itemFixture().draft,
          cabang: [
            {
              title: "Lomba Esai Nasional",
              mode: "individual",
              topics: ["essay", "law"],
              description: null,
              feeWaves: [],
            },
          ],
        },
      }),
    ]);

    expect(metaLineOf("Lomba Esai Nasional")).toBe(
      "Universitas Contoh · Esai, Hukum · Individu · Gratis",
    );
    expect(screen.getAllByText("Lomba Esai Nasional")).toHaveLength(1);
  });

  it("writes N cabang in the meta line of a draft with several cabang and lists them", async () => {
    await showQueue([
      itemFixture({
        draft: {
          ...itemFixture().draft,
          cabang: [
            {
              title: "Esai Umum",
              mode: "individual",
              topics: ["essay"],
              description: null,
              feeWaves: [],
            },
            { title: "Esai Tim", mode: "team", topics: ["law"], description: null, feeWaves: [] },
          ],
        },
      }),
    ]);

    expect(metaLineOf("Lomba Esai Nasional")).toBe("Universitas Contoh · 2 cabang");
    expect(cabangLinesOf()).toEqual([
      "Esai Umum · Individu · Esai · Gratis",
      "Esai Tim · Tim · Hukum · Gratis",
    ]);
  });

  it("shows the posters of the draft as thumbnails named by the title and the number", async () => {
    await showQueue([
      itemFixture({
        draft: {
          ...itemFixture().draft,
          images: [
            { id: "image_1", position: 0, previewUrl: "https://r2.test/one.png" },
            { id: "image_2", position: 1, previewUrl: "https://r2.test/two.png" },
          ],
        },
      }),
    ]);

    expect(screen.getByAltText("Poster Lomba Esai Nasional 1").getAttribute("src")).toBe(
      "https://r2.test/one.png",
    );
    expect(screen.getByAltText("Poster Lomba Esai Nasional 2").getAttribute("src")).toBe(
      "https://r2.test/two.png",
    );
  });

  it("shows the prizes and the documents asked from entrants, with the cabang and the team scope", async () => {
    await showQueue([
      itemFixture({
        draft: {
          ...itemFixture().draft,
          cabang: [
            {
              title: "Esai Umum",
              mode: "team",
              topics: ["essay"],
              description: null,
              feeWaves: [],
            },
            {
              title: "Esai Pelajar",
              mode: "individual",
              topics: ["essay"],
              description: null,
              feeWaves: [],
            },
          ],
          prizes: [
            {
              cabangTitle: "Esai Umum",
              rankLabel: "Juara 1",
              title: "Uang pembinaan",
              cashAmount: 5000000,
              isCertificate: true,
              description: null,
            },
            {
              cabangTitle: "Esai Pelajar",
              rankLabel: null,
              title: "Sertifikat peserta",
              cashAmount: null,
              isCertificate: true,
              description: "Untuk semua peserta",
            },
          ],
          requiredDocuments: [
            { title: "Kartu pelajar", note: null, scope: "each_member" },
            { title: "Surat tugas", note: "Ditandatangani kepala sekolah", scope: "once_per_team" },
          ],
        },
      }),
    ]);

    const linesOf = (label: string) =>
      [
        ...(screen
          .getByText(label, { selector: "dt" })
          .nextElementSibling?.querySelectorAll("li") ?? []),
      ].map((line) => line.textContent);

    expect({ prizes: linesOf("Hadiah"), documents: linesOf("Dokumen peserta") }).toEqual({
      prizes: [
        `Esai Umum · Juara 1 · Uang pembinaan · ${formatRupiah(5000000, "IDR")} dan Sertifikat`,
        "Esai Pelajar · Sertifikat peserta · Sertifikat · Untuk semua peserta",
      ],
      documents: [
        "Kartu pelajar · Setiap anggota tim",
        "Surat tugas · Satu kali per tim · Ditandatangani kepala sekolah",
      ],
    });
  });

  it("shows a dash for a draft with no prizes and no documents", async () => {
    await showQueue([itemFixture()]);

    expect({ prizes: factOf("Hadiah"), documents: factOf("Dokumen peserta") }).toEqual({
      prizes: "-Belum diisi",
      documents: "-Belum diisi",
    });
  });

  it("shows a dash for a draft with no poster", async () => {
    await showQueue([itemFixture()]);

    expect(factOf("Poster")).toBe("-Belum diisi");
  });

  it("lists the earlier turn-downs with the date, the guideline text and the note", async () => {
    await showQueue([
      itemFixture({
        earlierTurnDowns: [
          {
            reviewedAt: "2026-11-10T03:00:00.000Z",
            guidelineItem: "kontak-nyata",
            note: "Nomor kontak tidak aktif.",
          },
        ],
      }),
    ]);

    expect(screen.getByRole("heading", { name: "Penolakan sebelumnya" })).toBeTruthy();
    const line = screen.getByText(/Penyelenggara mencantumkan kontak/).closest("li");
    expect(line?.textContent).toMatch(/^Ditolak /);
    expect(line?.textContent).toContain(`: ${KONTAK_TEXT} Nomor kontak tidak aktif.`);
    expect(line?.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-10T03:00:00.000Z");
  });

  it("warns that staff removed the host's trust, gives the reason, and says an approval restores it", async () => {
    await showQueue([
      itemFixture({
        host: {
          ...itemFixture().host,
          trustRemovedAt: "2026-11-15T03:00:00.000Z",
          trustRemovalReason: "Kontak palsu.",
        },
      }),
    ]);

    const note = screen.getByText(/Status tepercaya akun ini dicabut staf pada/);
    expect(note.textContent).toContain(
      "Menyetujui pemeriksaan ini membuat akun ini tepercaya lagi.",
    );
    expect(note.closest(".feedback")?.getAttribute("data-tone")).toBe("warning");
    expect(screen.getByText("Alasan pencabutan: Kontak palsu.").closest(".feedback")).toBe(
      note.closest(".feedback"),
    );
  });

  it("shows that a check's account shares its phone with an account whose trust staff removed, with the removal date", async () => {
    await showQueue([
      itemFixture({
        removedHostMatch: { matchedBy: ["phone"], removedAt: "2026-11-15T03:00:00.000Z" },
      }),
    ]);

    expect(screen.queryByText("Cocok dengan akun yang dicabut")).toBeNull();
    const sentence = screen.getByText(
      /^Nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada/,
    );
    expect(sentence.textContent?.endsWith(".")).toBe(true);
    expect(sentence.querySelector("time")?.getAttribute("datetime")).toBe(
      "2026-11-15T03:00:00.000Z",
    );
    expect(sentence.closest(".feedback")?.getAttribute("data-tone")).toBe("warning");
    expect(screen.queryByText(/^Email akun ini sama/)).toBeNull();
    expect(screen.queryByText(/^Email dan nomor ponsel/)).toBeNull();
  });

  it("names the email alone, or the email and the phone, that a check's account shares with an account whose trust staff removed", async () => {
    const removedAt = "2026-11-15T03:00:00.000Z";
    await showQueue([
      itemFixture({ removedHostMatch: { matchedBy: ["email"], removedAt } }),
      itemFixture({
        id: "check_2",
        draft: { ...itemFixture().draft, competitionId: "comp_2", title: "Lomba Debat Nasional" },
        removedHostMatch: { matchedBy: ["phone", "email"], removedAt },
      }),
    ]);

    expect(
      screen.getAllByText(/^Email akun ini sama dengan akun yang status tepercayanya dicabut pada/),
    ).toHaveLength(1);
    expect(
      screen.getAllByText(
        /^Email dan nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada/,
      ),
    ).toHaveLength(1);
    expect(screen.queryByText(/^Nomor ponsel akun ini sama/)).toBeNull();
  });

  it("shows no match on a check whose account matches no removed account", async () => {
    await showQueue([itemFixture()]);

    expect(screen.queryByText("Cocok dengan akun yang dicabut")).toBeNull();
    expect(screen.queryByText(/status tepercayanya dicabut pada/)).toBeNull();
  });

  it("shows the waiting days in the status pill", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:00:00.000Z"));
    try {
      await showQueue([
        itemFixture({ submittedAt: "2026-11-29T03:11:00.000Z" }),
        itemFixture({
          id: "check_2",
          overdue: true,
          submittedAt: "2026-11-26T03:11:00.000Z",
          draft: { ...itemFixture().draft, competitionId: "comp_2", title: "Lomba Debat Nasional" },
        }),
      ]);

      expect(inFooter("Menunggu 8 hari").getAttribute("data-status")).toBe("awaiting");
      expect(inFooter("Terlambat 11 hari").getAttribute("data-status")).toBe("overdue");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the queue is clear when no check waits", async () => {
    renderQueue();

    expect(await screen.findByText("Antrean sudah bersih")).toBeTruthy();
    expect(screen.getByText("Tidak ada lomba yang menunggu pemeriksaan.")).toBeTruthy();
  });

  it("says the queue could not load, and loads it again on Muat ulang", async () => {
    queueItems = [itemFixture()];
    queueResponses = [() => jsonResponse({ error: { code: "forbidden", message: "no" } }, 403)];
    renderQueue();

    expect(await screen.findByText("Antrean belum dapat dimuat")).toBeTruthy();
    expect(toastOf("Gagal memuat antrean pemeriksaan.")?.getAttribute("data-toast-type")).toBe(
      "error",
    );

    fireEvent.click(screen.getByRole("button", { name: "Muat ulang" }));

    expect(await screen.findByRole("heading", { name: "Lomba Esai Nasional" })).toBeTruthy();
    expect(queueReads()).toHaveLength(2);
  });
});

describe("approving a host check", () => {
  it("names the consequence, sends the approval and reports a published draft", async () => {
    await showQueue([itemFixture()]);
    decisionResponse = answered("approved", true);

    fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));

    expect(
      screen.getByText("Akun ini menjadi tepercaya dan draf Lomba Esai Nasional langsung tayang."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    const message = "Disetujui. Akun ini kini tepercaya dan lombanya sudah tayang.";
    await waitFor(() => {
      expect(screen.getByText(message)).toBeTruthy();
    });
    expect(toastOf(message)?.getAttribute("data-toast-type")).toBe("success");
    expect(postsTo(CHECK_URL).map((request) => request.body)).toEqual([{ decision: "approve" }]);
    await waitFor(() => {
      expect(queueReads()).toHaveLength(2);
    });
  });

  it("reports an approval whose draft could not go live", async () => {
    await showQueue([itemFixture()]);
    decisionResponse = answered("approved", false);

    fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));
    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Disetujui. Akun ini kini tepercaya, tetapi lombanya belum dapat tayang. Penyelenggara diminta menerbitkannya sendiri.",
        ),
      ).toBeTruthy();
    });
  });

  it("reports an approval of a check whose draft was deleted as a closed check", async () => {
    await showQueue([itemFixture()]);
    decisionResponse = answered("rejected", false);

    fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));
    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Draf ini sudah tidak tersedia, jadi pemeriksaan ditutup tanpa persetujuan.",
        ),
      ).toBeTruthy();
    });
  });
});

describe("turning a host check down", () => {
  it("sends the guideline item and the trimmed note", async () => {
    await showQueue([itemFixture()]);
    decisionResponse = answered("rejected", false);

    const dialog = openTurnDownDialog();
    pickGuideline(dialog);
    typeNote(dialog, "  Nomor kontak tidak aktif.  ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await waitFor(() => {
      expect(screen.getByText("Pemeriksaan ditolak dan keluar dari antrean.")).toBeTruthy();
    });
    expect(postsTo(CHECK_URL).map((request) => request.body)).toEqual([
      { decision: "turn_down", guidelineItem: "kontak-nyata", note: "Nomor kontak tidak aktif." },
    ]);
  });

  it("sends nothing and names the field when no guideline item is picked", async () => {
    await showQueue([itemFixture()]);

    const dialog = openTurnDownDialog();
    typeNote(dialog, "Nomor kontak tidak aktif.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    expect(await within(dialog).findByText("Pilih pedoman yang tidak dipenuhi.")).toBeTruthy();
    expect(postsTo(CHECK_URL)).toEqual([]);
  });

  it("sends nothing and names the field when the note is blank", async () => {
    await showQueue([itemFixture()]);

    const dialog = openTurnDownDialog();
    pickGuideline(dialog);
    typeNote(dialog, "   ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    expect(await within(dialog).findByText("Isi catatan untuk penyelenggara.")).toBeTruthy();
    expect(postsTo(CHECK_URL)).toEqual([]);
  });
});

// One row per code the decision route answers with. The server's message is never the sentence the
// operator reads.
const DECISION_REFUSALS: { code: string; status: number; message: string; copy: string }[] = [
  {
    code: "host_check_not_found",
    status: 404,
    message: "Host check not found",
    copy: "Pemeriksaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  },
  {
    code: "host_check_already_decided",
    status: 409,
    message: "This host check already has a staff decision",
    copy: "Pemeriksaan ini sudah diputuskan. Muat ulang halaman untuk melihat antrean terbaru.",
  },
  {
    code: "host_check_target_not_host",
    status: 422,
    message: "The account does not hold the host role and cannot be trusted",
    copy: "Akun ini tidak memegang peran penyelenggara, jadi tidak dapat disetujui. Tolak pemeriksaan ini untuk menutupnya.",
  },
  {
    code: "account_deactivated",
    status: 409,
    message: "Account is deactivated",
    copy: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
  },
  {
    code: "operator_actor_is_target",
    status: 403,
    message: "A platform-ops account cannot decide its own host check",
    copy: "Anda tidak dapat memeriksa lomba akun Anda sendiri.",
  },
  {
    code: "operator_actor_not_platform_ops",
    status: 403,
    message: "actor is not platform_ops",
    copy: "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  },
  {
    code: "forbidden",
    status: 403,
    message: "no",
    copy: "Anda tidak punya akses untuk tindakan ini.",
  },
  {
    code: "invalid_payload",
    status: 400,
    message: "decision must be 'approve' or 'turn_down'",
    copy: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  },
  {
    code: "operator_actor_not_found",
    status: 403,
    message: "The acting account was not found",
    copy: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  },
  {
    code: "operator_actor_suspended",
    status: 403,
    message: "The acting account is suspended and cannot perform platform-ops actions",
    copy: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  },
];

describe("what the queue tells the operator when the decision route refuses", () => {
  it.each(DECISION_REFUSALS)(
    "shows the $code refusal in the operator's words",
    async ({ code, status, message, copy }) => {
      await showQueue([itemFixture()]);
      decisionResponse = () => jsonResponse({ error: { code, message } }, status);

      fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));
      fireEvent.click(screen.getByRole("button", { name: "Setujui" }));

      await waitFor(() => {
        expect(within(screen.getByRole("alertdialog")).getByRole("alert").textContent).toContain(
          copy,
        );
      });
      expect(screen.queryByText(message)).toBeNull();
    },
  );
});

const GUIDELINE_TRIGGER_NAME = "Pedoman yang tidak dipenuhi (wajib)";
const NOTE_LABEL = /^Catatan untuk penyelenggara(?: \* \(wajib\)| \(opsional\))?$/;

describe("the turn-down pop-up", () => {
  it("keeps the turn-down pop-up and the typed note when Escape closes the guideline list", async () => {
    await showQueue([itemFixture()]);
    const dialog = openTurnDownDialog();
    typeNote(dialog, "Nomor kontak tidak aktif.");
    fireEvent.click(within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME }));

    fireEvent.keyDown(within(dialog).getByRole("option", { name: KONTAK_TEXT }), {
      key: "Escape",
    });

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((within(dialog).getByLabelText(NOTE_LABEL) as HTMLTextAreaElement).value).toBe(
      "Nomor kontak tidak aktif.",
    );

    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME }), {
      key: "Escape",
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("marks the guideline list invalid and points it at its error when no item is picked", async () => {
    await showQueue([itemFixture()]);
    const dialog = openTurnDownDialog();
    typeNote(dialog, "Nomor kontak tidak aktif.");

    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await within(dialog).findByText("Pilih pedoman yang tidak dipenuhi.");
    const trigger = within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME });
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.getAttribute("aria-describedby")).toBe("host-check-guideline-error");
    expect(document.getElementById("host-check-guideline-error")?.textContent).toContain(
      "Pilih pedoman yang tidak dipenuhi.",
    );
  });

  it("names the draft and the host in the turn-down pop-up", async () => {
    await showQueue([itemFixture()]);

    const dialog = openTurnDownDialog();

    expect(
      within(dialog).getByText(
        "Draf Lomba Esai Nasional dari Rina Pratama tidak tayang. Penyelenggara membaca pedoman dan catatan ini.",
      ),
    ).toBeTruthy();
  });

  const TURN_DOWN_REFUSALS = [
    { code: "host_check_guideline_required", copy: "Pilih pedoman yang tidak dipenuhi." },
    {
      code: "host_check_guideline_unknown",
      copy: "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
    },
    {
      code: "host_check_note_required",
      copy: "Isi catatan untuk penyelenggara, maksimal 1000 karakter.",
    },
  ];

  it.each(TURN_DOWN_REFUSALS)(
    "keeps the turn-down form, its guideline and its note when the decision route refuses with $code",
    async ({ code, copy }) => {
      await showQueue([itemFixture()]);
      decisionResponse = () => jsonResponse({ error: { code, message: "raw server text" } }, 400);
      const dialog = openTurnDownDialog();
      pickGuideline(dialog);
      typeNote(dialog, "Nomor kontak tidak aktif.");

      fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

      await waitFor(() => {
        expect(within(dialog).getByRole("alert").textContent).toContain(copy);
      });
      expect(
        within(dialog).getByRole("combobox", {
          name: `Pedoman yang tidak dipenuhi: ${KONTAK_TEXT} (wajib)`,
        }),
      ).toBeTruthy();
      expect((within(dialog).getByLabelText(NOTE_LABEL) as HTMLTextAreaElement).value).toBe(
        "Nomor kontak tidak aktif.",
      );
      expect(screen.queryByText("raw server text")).toBeNull();
    },
  );

  it("says the connection failed inside the turn-down pop-up", async () => {
    await showQueue([itemFixture()]);
    decisionResponse = () => {
      throw new TypeError("network down");
    };
    const dialog = openTurnDownDialog();
    pickGuideline(dialog);
    typeNote(dialog, "Nomor kontak tidak aktif.");

    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(NETWORK_ERROR_MESSAGE);
    });
  });

  it("moves focus to the guideline list when Tolak finds no guideline picked", async () => {
    await showQueue([itemFixture()]);
    const dialog = openTurnDownDialog();
    typeNote(dialog, "Nomor kontak tidak aktif.");
    act(() => {
      within(dialog).getByLabelText(NOTE_LABEL).focus();
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME }),
      );
    });
  });

  it("moves focus to the note when Tolak finds the note blank", async () => {
    await showQueue([itemFixture()]);
    const dialog = openTurnDownDialog();
    pickGuideline(dialog);
    typeNote(dialog, "   ");

    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText(NOTE_LABEL));
    });
  });

  it("names the guideline list as a combobox that controls the list it opens", async () => {
    await showQueue([itemFixture()]);
    const dialog = openTurnDownDialog();
    const trigger = within(dialog).getByRole("combobox", { name: GUIDELINE_TRIGGER_NAME });

    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(within(dialog).getByRole("listbox").id);
  });
});

describe("the approval pop-up and the loading queue", () => {
  it("opens the approval as an alert pop-up with focus on Batal", async () => {
    await showQueue([itemFixture()]);

    fireEvent.click(screen.getByRole("button", { name: "Setujui dan tayangkan" }));

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Batal"));
  });

  it("marks the loading queue as waiting", () => {
    queueResponses = [() => new Promise<Response>(() => {})];

    renderQueue();

    const loading = screen.getByRole("status", { name: "Memuat pemeriksaan penyelenggara" });
    expect(loading.getAttribute("aria-busy")).toBe("true");
  });
});

describe("the pages of the queue", () => {
  it("shows the pager when more checks are open than one page holds, and reads the next page", async () => {
    queueResponses = [() => jsonResponse({ hostChecks: [itemFixture()], total: 21 })];
    await showQueue([itemFixture()]);

    const pager = screen.getByRole("navigation", { name: "Halaman pemeriksaan penyelenggara" });
    fireEvent.click(within(pager).getByRole("button", { name: "Selanjutnya" }));

    await waitFor(() =>
      expect(sent.map((request) => request.url)).toContain("/api/platform-ops/host-checks?page=2"),
    );
  });

  it("shows the range pill and the rows choice, and reads the queue with the rows the reader chooses", async () => {
    queueResponses = [() => jsonResponse({ hostChecks: [itemFixture()], total: 21 })];
    await showQueue([itemFixture()]);

    expect(screen.getByText("1–1 dari 21")).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Baris per halaman: 20 baris" }));
    fireEvent.click(screen.getByRole("option", { name: "50 baris" }));

    await waitFor(() =>
      expect(sent.map((request) => request.url)).toContain(
        "/api/platform-ops/host-checks?page=1&baris=50",
      ),
    );
  });

  it("goes back to page 1 with the new number of rows when the rows change on page 2", async () => {
    const secondPage = () => jsonResponse({ hostChecks: [itemFixture()], total: 60 });
    queueResponses = [() => jsonResponse({ hostChecks: [itemFixture()], total: 60 })];
    decisionResponse = secondPage;
    await showQueue([itemFixture()]);
    const pager = screen.getByRole("navigation", { name: "Halaman pemeriksaan penyelenggara" });
    fireEvent.click(within(pager).getByRole("button", { name: "Selanjutnya" }));
    await waitFor(() =>
      expect(sent.map((request) => request.url)).toContain("/api/platform-ops/host-checks?page=2"),
    );

    fireEvent.click(await screen.findByRole("combobox", { name: "Baris per halaman: 20 baris" }));
    fireEvent.click(screen.getByRole("option", { name: "5 baris" }));

    await waitFor(() =>
      expect(sent.map((request) => request.url).at(-1)).toBe(
        "/api/platform-ops/host-checks?page=1&baris=5",
      ),
    );
  });
});
