// @vitest-environment jsdom

// The staff Klaim queue, rendered inside the real UIPrimitivesProvider so the pop-ups and the
// toasts are the real ones. fetch and window.open are the only stubs.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { RepostClaimQueue, type ClaimQueueItem } from "./repost-claim-queue";

const QUEUE_URL = "/api/platform-ops/reposts/claims";
const NOTE_LABEL = /^Catatan(?: \* \(wajib\)| \(wajib\))?$/;
const NOTE_TYPED = "  Pemohon terbukti memegang akun sumber.  ";
const NOTE_TRIMMED = "Pemohon terbukti memegang akun sumber.";
const MANUAL_MARK = "Sumber dan situs ditulis pengunggah";
const OVERTURN_NOTICE_LINE = "Pemegang baru perlu memeriksa setiap isian.";
const INSTAGRAM_CHECK =
  "Pastikan sendiri lewat pencarian bahwa akun sumber milik penyelenggara, lalu buka bio akun itu.";
const MANUAL_STAFF_CHECK =
  "Hubungi penyelenggara hanya lewat kanal yang Anda temukan sendiri, bukan yang disebut di listing atau di dokumen klaim.";
const STAFF_STAFF_CHECK = MANUAL_STAFF_CHECK;

const baseCompetition: ClaimQueueItem["competition"] = {
  id: "comp_base",
  title: "Lomba Dasar Uji",
  publicPath: "/competitions/lombakita/lomba-dasar-uji",
  channel: "staff_repost",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: "https://instagram.com/p/abc",
  organizerWebsiteUrl: "https://himpunan.test",
};

const baseClaim: ClaimQueueItem = {
  id: "claim_base",
  status: "pending",
  method: "staff_check",
  claimAction: "move",
  proofValue: null,
  emailDomainMatchesWebsite: false,
  createdAt: "2027-01-04T03:00:00.000Z",
  documentCount: 0,
  claimantName: "Rani Penyelenggara",
  claimantEmail: "rani@contoh.test",
  target: { displayName: "Himpunan Resmi", publicPath: "/institution/himpunan-resmi" },
  competition: baseCompetition,
  manualRepostMark: null,
  sourceChangedAfterPublishAt: null,
  staffCheck: "Pemeriksaan dasar uji.",
  approvedClaim: null,
  overturnContent: null,
};

const SOURCE_CHANGED_AT = "2027-01-05T05:00:00.000Z";

const MANUAL_STAFF_CHECK_CLAIM: ClaimQueueItem = {
  ...baseClaim,
  id: "claim_manual",
  competition: {
    ...baseCompetition,
    id: "comp_manual",
    title: "Lomba Pengunggah Uji",
    channel: "manual_repost",
  },
  manualRepostMark: MANUAL_MARK,
  staffCheck: MANUAL_STAFF_CHECK,
};

const STAFF_STAFF_CHECK_CLAIM: ClaimQueueItem = {
  ...baseClaim,
  id: "claim_staff",
  competition: { ...baseCompetition, id: "comp_staff", title: "Lomba Staf Uji" },
  staffCheck: STAFF_STAFF_CHECK,
};

const INSTAGRAM_CLAIM: ClaimQueueItem = {
  ...baseClaim,
  id: "claim_instagram",
  method: "instagram_bio",
  proofValue: "himpunanuji",
  competition: { ...baseCompetition, id: "comp_instagram", title: "Lomba Instagram Uji" },
  staffCheck: INSTAGRAM_CHECK,
};

const EMAIL_CLAIM: ClaimQueueItem = {
  ...baseClaim,
  id: "claim_email",
  method: "organization_email",
  claimAction: "take_down",
  target: null,
  proofValue: "ui.ac.id",
  emailDomainMatchesWebsite: true,
  documentCount: 1,
  competition: { ...baseCompetition, id: "comp_email", title: "Lomba Email Uji" },
};

const DISPUTED_CLAIM: ClaimQueueItem = {
  ...baseClaim,
  id: "claim_disputed",
  status: "disputed",
  claimantName: "Dewi Kedua",
  competition: { ...baseCompetition, id: "comp_disputed", title: "Lomba Sengketa Uji" },
  approvedClaim: { id: "claim_first", claimantName: "Budi Pertama", claimAction: "move" },
  overturnContent: {
    images: [
      { id: "image_1", position: 0, previewUrl: "https://files.test/satu.png" },
      { id: "image_2", position: 1, previewUrl: null },
    ],
    categories: [
      {
        id: "category_1",
        title: "Cabang Esai",
        description: "Deskripsi esai lama.",
        registrationUrl: "https://lomba.test/daftar",
        registrationInstructions: null,
        locationCity: null,
        feeWaveNames: [],
        prizes: [
          { title: "Juara 1", description: "Piala dan sertifikat" },
          { title: "Juara 2", description: "Sertifikat" },
        ],
      },
      {
        id: "category_2",
        title: "Cabang Poster",
        description: null,
        registrationUrl: "https://lomba.test/poster",
        registrationInstructions: null,
        locationCity: null,
        feeWaveNames: [],
        prizes: [],
      },
    ],
    guidebooks: [
      {
        name: "Panduan esai",
        url: null,
        file: {
          id: "file_1",
          fileName: "panduan-esai.pdf",
          uploadedAt: "2027-01-02T03:00:00.000Z",
          openPath: "/api/v1/competitions/comp_disputed/guidebook/file_1",
        },
      },
      { name: "Panduan poster", url: "https://lomba.test/panduan-poster", file: null },
    ],
  },
};

const FULL_QUEUE: ClaimQueueItem[] = [
  MANUAL_STAFF_CHECK_CLAIM,
  STAFF_STAFF_CHECK_CLAIM,
  INSTAGRAM_CLAIM,
  EMAIL_CLAIM,
  DISPUTED_CLAIM,
];

type SentRequest = { url: string; method: string; body: unknown };

const sent: SentRequest[] = [];
let claims: ClaimQueueItem[] = [];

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
  if (url === QUEUE_URL) return jsonResponse({ claims });
  if (url.includes("/documents/")) return jsonResponse({ url: "https://r2.test/dokumen?signed=1" });
  return jsonResponse({ claim: { id: "claim_any", outcome: "moved" } });
});

vi.stubGlobal("fetch", mockFetch);

const stubWindowOpen = (tab: object) =>
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);

let openSpy: ReturnType<typeof stubWindowOpen> | null = null;

afterEach(() => {
  cleanup();
  openSpy?.mockRestore();
  openSpy = null;
  vi.clearAllMocks();
  sent.length = 0;
  claims = [];
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const showQueue = async (items: ClaimQueueItem[]) => {
  claims = items;
  render(
    <UIPrimitivesProvider>
      <RepostClaimQueue />
    </UIPrimitivesProvider>,
  );
  await screen.findByRole("heading", { name: "Klaim yang menunggu" });
};

const cardOf = (title: string): HTMLElement => {
  const card = screen.getByRole("heading", { name: title }).closest("li");
  if (card === null) throw new Error(`No card for ${title}`);
  return card;
};

const posts = (): SentRequest[] => sent.filter((request) => request.method === "POST");

const typeNote = (dialog: HTMLElement, note: string) => {
  fireEvent.change(within(dialog).getByLabelText(NOTE_LABEL), { target: { value: note } });
};

describe("what the queue shows", () => {
  it("renders the actions of both statuses", async () => {
    await showQueue(FULL_QUEUE);

    expect(screen.getByRole("heading", { name: "Klaim yang disengketakan" })).toBeTruthy();
    for (const title of ["Lomba Pengunggah Uji", "Lomba Staf Uji", "Lomba Instagram Uji"]) {
      const pending = within(cardOf(title));
      expect(pending.getByRole("button", { name: "Setujui" })).toBeTruthy();
      expect(pending.getByRole("button", { name: "Tolak" })).toBeTruthy();
      expect(pending.queryByRole("button", { name: "Pertahankan klaim pertama" })).toBeNull();
    }
    const disputed = within(cardOf("Lomba Sengketa Uji"));
    expect(disputed.getByRole("button", { name: "Pertahankan klaim pertama" })).toBeTruthy();
    expect(disputed.getByRole("button", { name: "Batalkan klaim pertama" })).toBeTruthy();
    expect(disputed.queryByRole("button", { name: "Setujui" })).toBeNull();
    expect(disputed.getByText("Budi Pertama, memindahkan repost")).toBeTruthy();
  });

  it("calls the email domain a matching one only while it matches the website", async () => {
    const corrected: ClaimQueueItem = {
      ...EMAIL_CLAIM,
      id: "claim_email_corrected",
      emailDomainMatchesWebsite: false,
      competition: { ...EMAIL_CLAIM.competition, title: "Lomba Situs Diganti Uji" },
    };

    await showQueue([EMAIL_CLAIM, corrected]);

    const matching = within(cardOf("Lomba Email Uji"));
    expect(matching.getByText("Domain yang cocok")).toBeTruthy();
    expect(matching.queryByText("Domain saat klaim dikirim")).toBeNull();
    const outdated = within(cardOf("Lomba Situs Diganti Uji"));
    expect(outdated.getByText("Domain saat klaim dikirim")).toBeTruthy();
    expect(outdated.getByText("ui.ac.id")).toBeTruthy();
    expect(outdated.queryByText("Domain yang cocok")).toBeNull();
  });

  it("links the claim on a staff repost to that repost's edit page, and shows no such link on a member's repost", async () => {
    await showQueue(FULL_QUEUE);

    const link = within(cardOf("Lomba Staf Uji")).getByRole("link", { name: "Buka repost" });
    expect(link.getAttribute("href")).toBe("/admin/reposts/comp_staff");
    expect(
      within(cardOf("Lomba Pengunggah Uji")).queryByRole("link", { name: "Buka repost" }),
    ).toBeNull();
  });

  it("marks a manual repost and shows the staff check of each method", async () => {
    await showQueue(FULL_QUEUE);

    expect(within(cardOf("Lomba Pengunggah Uji")).getByText(MANUAL_MARK)).toBeTruthy();
    expect(within(cardOf("Lomba Staf Uji")).queryByText(MANUAL_MARK)).toBeNull();
    expect(within(cardOf("Lomba Pengunggah Uji")).getByText(MANUAL_STAFF_CHECK)).toBeTruthy();
    expect(within(cardOf("Lomba Staf Uji")).getByText(STAFF_STAFF_CHECK)).toBeTruthy();
    expect(within(cardOf("Lomba Instagram Uji")).getByText(INSTAGRAM_CHECK)).toBeTruthy();
    const email = within(cardOf("Lomba Email Uji"));
    expect(email.getByText("ui.ac.id")).toBeTruthy();
    expect(email.queryByText(MANUAL_STAFF_CHECK)).toBeNull();
    expect(email.queryByText(STAFF_STAFF_CHECK)).toBeNull();
    expect(email.queryByText(INSTAGRAM_CHECK)).toBeNull();
  });

  it("shows Diubah setelah tayang with the date when a source field changed after publish", async () => {
    await showQueue([{ ...baseClaim, sourceChangedAfterPublishAt: SOURCE_CHANGED_AT }]);

    const label = within(cardOf("Lomba Dasar Uji")).getByText("Diubah setelah tayang");
    const date = label.parentElement?.querySelector("time");
    expect(date?.getAttribute("datetime")).toBe(SOURCE_CHANGED_AT);
  });

  it("shows no change line when none changed", async () => {
    await showQueue([baseClaim]);

    expect(within(cardOf("Lomba Dasar Uji")).queryByText("Diubah setelah tayang")).toBeNull();
  });

  it("says nothing waits when the queue is empty", async () => {
    await showQueue([]);

    expect(screen.getByText("Tidak ada klaim yang menunggu keputusan.")).toBeTruthy();
    expect(screen.getByText("Tidak ada klaim yang disengketakan.")).toBeTruthy();
  });
});

describe("what each action posts", () => {
  it("posts Setujui with the trimmed note", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(within(cardOf("Lomba Staf Uji")).getByRole("button", { name: "Setujui" }));
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/claim_staff`,
      method: "POST",
      body: { action: "approve", note: NOTE_TRIMMED },
    });
  });

  it("posts Tolak with no note when none is typed", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(within(cardOf("Lomba Staf Uji")).getByRole("button", { name: "Tolak" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Tolak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/claim_staff`,
      method: "POST",
      body: { action: "refuse", note: null },
    });
  });

  it("posts Pertahankan klaim pertama to the claim", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Pertahankan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pertahankan klaim pertama" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/claim_disputed`,
      method: "POST",
      body: { action: "keep", note: null },
    });
  });

  it("a refused guidebook name stops the decision of staff", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByLabelText("Nama dokumen lomba 1");
    fireEvent.change(name, { target: { value: "Unduh di kampus.ac.id/panduan" } });
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));

    expect(
      await within(dialog).findByText("Nama dokumen lomba tidak boleh berisi tautan."),
    ).toBeTruthy();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(posts()).toHaveLength(0);
  });

  it("requires a note for Batalkan klaim pertama and posts the corrections", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(OVERTURN_NOTICE_LINE)).toBeTruthy();
    const registrationUrl = within(dialog).getByLabelText("Tautan pendaftaran: Cabang Esai");
    expect((registrationUrl as HTMLInputElement).value).toBe("https://lomba.test/daftar");

    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));
    expect(await within(dialog).findByText("Isi catatan, maksimal 1000 karakter.")).toBeTruthy();
    expect(posts()).toHaveLength(0);

    fireEvent.change(registrationUrl, { target: { value: "https://lomba.test/daftar-baru" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Hapus gambar 2" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Hapus tautan Panduan poster" }));
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: "Hapus berkas dokumen lomba: Panduan esai" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus hadiah 2: Cabang Esai" }));
    fireEvent.change(within(dialog).getByLabelText("Deskripsi cabang: Cabang Poster"), {
      target: { value: "Deskripsi poster baru." },
    });
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/claim_disputed`,
      method: "POST",
      body: {
        action: "overturn",
        note: NOTE_TRIMMED,
        corrections: {
          categories: {
            category_1: {
              registrationUrl: "https://lomba.test/daftar-baru",
              prizes: [{ title: "Juara 1", description: "Piala dan sertifikat" }],
            },
            category_2: {
              description: "Deskripsi poster baru.",
            },
          },
          guidebooks: [
            { fileId: "file_1", remove: true },
            { url: "https://lomba.test/panduan-poster", remove: true },
          ],
          removeImageIds: ["image_2"],
        },
      },
    });
  });

  it("labels the description of a repost with one cabang without the word cabang", async () => {
    const ONE_CABANG_CLAIM: ClaimQueueItem = {
      ...DISPUTED_CLAIM,
      id: "claim_one",
      competition: { ...baseCompetition, id: "comp_one", title: "Lomba Satu Uji" },
      overturnContent: {
        ...DISPUTED_CLAIM.overturnContent!,
        categories: [DISPUTED_CLAIM.overturnContent!.categories[0]!],
      },
    };
    await showQueue([ONE_CABANG_CLAIM]);

    fireEvent.click(
      within(cardOf("Lomba Satu Uji")).getByRole("button", { name: "Batalkan klaim pertama" }),
    );
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).queryByLabelText("Deskripsi lomba")).toBeNull();
    expect(within(dialog).getByLabelText("Deskripsi singkat")).toBeTruthy();
    expect(within(dialog).queryByLabelText(/cabang/i)).toBeNull();
  });

  it("labels the description of each cabang by its title when the repost has two", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByLabelText("Deskripsi cabang: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByLabelText("Deskripsi cabang: Cabang Poster")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Deskripsi singkat")).toBeNull();
    expect(within(dialog).queryByLabelText("Deskripsi lomba")).toBeNull();
  });

  it("posts Batalkan klaim pertama with no corrections when staff changed nothing", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.body).toEqual({ action: "overturn", note: NOTE_TRIMMED, corrections: {} });
  });

  it("shows a refusal inside the dialog and keeps it open", async () => {
    await showQueue(FULL_QUEUE);
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_claim_target_invalid" } }, 409),
    );

    fireEvent.click(within(cardOf("Lomba Staf Uji")).getByRole("button", { name: "Setujui" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));

    expect(
      await within(dialog).findByText(
        "Pemohon tidak lagi menjalankan institusi tujuan, jadi klaim ini tidak bisa disetujui.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows the server's sentence when Batalkan klaim pertama is refused with repost_link_removed", async () => {
    await showQueue(FULL_QUEUE);
    const serverSentence =
      "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.";
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_link_removed", message: serverSentence } }, 409),
    );

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));

    expect(await within(dialog).findByText(serverSentence)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows the server's sentence when a correction is refused", async () => {
    await showQueue(FULL_QUEUE);
    const linkSentence =
      'Cabang "Cabang Esai" tidak punya tautan pendaftaran atau cara mendaftar lagi. Isi cara mendaftar, atau turunkan repost ini.';
    const valueSentence = "Tautan buku panduan harus diawali http:// atau https://.";

    fireEvent.click(
      within(cardOf("Lomba Sengketa Uji")).getByRole("button", {
        name: "Batalkan klaim pertama",
      }),
    );
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_cabang_link_required", message: linkSentence } }, 409),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));
    expect(await within(dialog).findByText(linkSentence)).toBeTruthy();

    mockFetch.mockImplementationOnce(async () =>
      jsonResponse(
        {
          error: {
            code: "repost_invalid_value",
            message: valueSentence,
            details: { fields: ["categories.1.guidebookUrl"] },
          },
        },
        400,
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan klaim pertama" }));
    expect(await within(dialog).findByText(valueSentence)).toBeTruthy();
  });
});

describe("the claim documents", () => {
  it("requests the document route and opens the address in the new tab", async () => {
    const tab = { close: vi.fn(), opener: {}, location: { href: "" } };
    openSpy = stubWindowOpen(tab);
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Email Uji")).getByRole("button", { name: "Lihat dokumen" }),
    );

    await waitFor(() => expect(tab.location.href).toBe("https://r2.test/dokumen?signed=1"));
    expect(sent.map((request) => request.url)).toContain(`${QUEUE_URL}/claim_email/documents/0`);
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("shows a document as the text link Lihat with the eye icon", async () => {
    await showQueue(FULL_QUEUE);

    const view = within(cardOf("Lomba Email Uji")).getByRole("button", { name: "Lihat dokumen" });

    expect(view.getAttribute("data-variant")).toBe("link");
    expect(view.textContent).toBe("Lihat");
    expect(view.querySelector(".ui-icon")).not.toBeNull();
  });

  it("offers no document button for a claim without documents", async () => {
    await showQueue(FULL_QUEUE);

    expect(
      within(cardOf("Lomba Staf Uji")).queryByRole("button", { name: /^Lihat dokumen/ }),
    ).toBeNull();
  });

  it("closes the new tab when the route refuses", async () => {
    const tab = { close: vi.fn(), opener: {}, location: { href: "" } };
    openSpy = stubWindowOpen(tab);
    await showQueue(FULL_QUEUE);
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_claim_document_not_found" } }, 404),
    );

    fireEvent.click(
      within(cardOf("Lomba Email Uji")).getByRole("button", { name: "Lihat dokumen" }),
    );

    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1));
    expect(tab.location.href).toBe("");
  });
});
