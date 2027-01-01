// @vitest-environment jsdom

// The staff Penurunan queue, rendered inside the real UIPrimitivesProvider so the pop-ups and the
// toasts are the real ones. fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  RepostTakedownQueue,
  type TakedownQueueItems,
  type TakedownQueueRepost,
  type TakedownQueueRequest,
} from "./repost-takedown-queue";

const QUEUE_URL = "/api/platform-ops/reposts/takedown-requests";
const REPOSTS_URL = "/api/platform-ops/reposts";
const NOTE_LABEL = /^Catatan(?: \* \(wajib\)| \(wajib\))?$/;
const NOTE_TYPED = "  Diminta penyelenggara lewat email.  ";
const NOTE_TRIMMED = "Diminta penyelenggara lewat email.";
const CONTACT_CHANGED_LINE = "Kontak sudah berubah";

const WHOLE_REQUEST: TakedownQueueRequest = {
  id: "req_whole",
  competitionId: "comp_whole",
  title: "Lomba Seluruh Uji",
  publicPath: "/competitions/lombakita/lomba-seluruh-uji",
  channel: "staff_repost",
  scope: "whole_listing",
  requesterEmail: "penyelenggara@contoh.test",
  reason: "Kami tidak mengizinkan unggahan ulang.",
  createdAt: "2027-01-04T03:00:00.000Z",
  contact: null,
  contactChoices: [],
  repostContent: null,
};

const CONTACT_REQUEST: TakedownQueueRequest = {
  id: "req_contact",
  competitionId: "comp_contact",
  title: "Lomba Kontak Uji",
  publicPath: "/competitions/lombakita/lomba-kontak-uji",
  channel: "manual_repost",
  scope: "own_contact_only",
  requesterEmail: "sari@contoh.test",
  reason: "Nomor saya tidak boleh tampil.",
  createdAt: "2027-01-05T03:00:00.000Z",
  contact: { id: "contact_1", name: "Sari Panitia", roleLabel: "Humas" },
  contactChoices: [],
  repostContent: {
    images: [
      { id: "image_1", position: 0, previewUrl: "https://files.test/satu.png" },
      { id: "image_2", position: 1, previewUrl: null },
    ],
    categories: [
      {
        id: "category_1",
        title: "Cabang Esai",
        description: "Deskripsi esai lama.",
        registrationUrl: "https://lomba.test/esai",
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
          openPath: "/api/v1/competitions/comp_contact/guidebook/file_1",
        },
      },
      { name: "Panduan poster", url: "https://lomba.test/panduan-poster", file: null },
    ],
    stages: [],
  },
};

const CHANGED_CONTACT_REQUEST: TakedownQueueRequest = {
  ...CONTACT_REQUEST,
  id: "req_changed",
  competitionId: "comp_changed",
  title: "Lomba Berubah Uji",
  contact: null,
};

const CHOOSABLE_CONTACT_REQUEST: TakedownQueueRequest = {
  ...CHANGED_CONTACT_REQUEST,
  id: "req_choose",
  competitionId: "comp_choose",
  title: "Lomba Pilih Uji",
  contactChoices: [
    { id: "contact_9", name: "Budi Panitia", roleLabel: "Ketua" },
    { id: "contact_10", name: "Ani Panitia", roleLabel: null },
  ],
};

const STAFF_TAKEN_DOWN: TakedownQueueRepost = {
  competitionId: "comp_staff_down",
  title: "Repost Staf Turun",
  channel: "staff_repost",
  takenDownKind: "staff",
  takenDownAt: "2027-01-06T03:00:00.000Z",
  linksReleasedAt: null,
  takenDownByClaim: false,
};

const ORGANIZER_TAKEN_DOWN: TakedownQueueRepost = {
  competitionId: "comp_organizer_down",
  title: "Repost Penyelenggara Turun",
  channel: "manual_repost",
  takenDownKind: "organizer_request",
  takenDownAt: "2027-01-07T03:00:00.000Z",
  linksReleasedAt: "2027-01-08T03:00:00.000Z",
  takenDownByClaim: false,
};

const CLAIM_TAKEN_DOWN: TakedownQueueRepost = {
  ...ORGANIZER_TAKEN_DOWN,
  competitionId: "comp_claim_down",
  title: "Repost Klaim Turun",
  linksReleasedAt: null,
  takenDownByClaim: true,
};

const FULL_QUEUE: TakedownQueueItems = {
  requests: [WHOLE_REQUEST, CONTACT_REQUEST, CHANGED_CONTACT_REQUEST],
  takenDown: [STAFF_TAKEN_DOWN, ORGANIZER_TAKEN_DOWN],
};

type SentRequest = { url: string; method: string; body: unknown };

const sent: SentRequest[] = [];
let queue: TakedownQueueItems = { requests: [], takenDown: [] };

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
  if (url === QUEUE_URL) return jsonResponse({ queue });
  return jsonResponse({});
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sent.length = 0;
  queue = { requests: [], takenDown: [] };
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const showQueue = async (items: TakedownQueueItems) => {
  queue = items;
  render(
    <UIPrimitivesProvider>
      <RepostTakedownQueue />
    </UIPrimitivesProvider>,
  );
  await screen.findByRole("heading", { name: "Permintaan penurunan" });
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
  it("renders both parts from the queue payload", async () => {
    await showQueue(FULL_QUEUE);

    expect(screen.getByRole("heading", { name: "Permintaan penurunan" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Repost yang diturunkan" })).toBeTruthy();
    const link = within(cardOf("Lomba Seluruh Uji")).getByRole("link", {
      name: "Lomba Seluruh Uji",
    });
    expect(link.getAttribute("href")).toBe("/competitions/lombakita/lomba-seluruh-uji");
    expect(screen.getByText("penyelenggara@contoh.test")).toBeTruthy();
    expect(screen.getByText("Kami tidak mengizinkan unggahan ulang.")).toBeTruthy();
    expect(within(cardOf("Lomba Kontak Uji")).getByText("Sari Panitia · Humas")).toBeTruthy();
    expect(within(cardOf("Repost Staf Turun")).getByText("Oleh staf")).toBeTruthy();
    expect(
      within(cardOf("Repost Penyelenggara Turun")).getByText("Atas permintaan penyelenggara"),
    ).toBeTruthy();
  });

  it("links the request of a staff repost to that repost's edit page with Buka repost", async () => {
    await showQueue(FULL_QUEUE);

    const link = within(cardOf("Lomba Seluruh Uji")).getByRole("link", { name: "Buka repost" });
    expect(link.getAttribute("href")).toBe("/admin/reposts/comp_whole");
  });

  it("shows no Buka repost on the request of a member's repost, and none on a repost that is taken down", async () => {
    await showQueue(FULL_QUEUE);

    expect(
      within(cardOf("Lomba Kontak Uji")).queryByRole("link", { name: "Buka repost" }),
    ).toBeNull();
    expect(
      within(cardOf("Repost Staf Turun")).queryByRole("link", { name: "Buka repost" }),
    ).toBeNull();
  });

  it("says nothing waits when both parts are empty", async () => {
    await showQueue({ requests: [], takenDown: [] });

    expect(screen.getByText("Tidak ada permintaan penurunan yang menunggu.")).toBeTruthy();
    expect(screen.getByText("Belum ada repost yang diturunkan.")).toBeTruthy();
  });

  it("shows Kontak sudah berubah for a null contact and offers no Hapus kontak there", async () => {
    await showQueue(FULL_QUEUE);

    const changed = cardOf("Lomba Berubah Uji");
    expect(within(changed).getByText(CONTACT_CHANGED_LINE)).toBeTruthy();
    expect(within(changed).queryByRole("button", { name: "Hapus kontak" })).toBeNull();
    expect(within(changed).getByRole("button", { name: "Turunkan repost" })).toBeTruthy();
    expect(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    ).toBeTruthy();
    expect(
      within(cardOf("Lomba Seluruh Uji")).queryByRole("button", { name: "Hapus kontak" }),
    ).toBeNull();
  });

  it("shows Pulihkan only for a repost staff took down", async () => {
    await showQueue(FULL_QUEUE);

    expect(
      within(cardOf("Repost Staf Turun")).getByRole("button", { name: "Pulihkan" }),
    ).toBeTruthy();
    expect(
      within(cardOf("Repost Penyelenggara Turun")).queryByRole("button", { name: "Pulihkan" }),
    ).toBeNull();
  });

  it("shows Pulihkan for a repost a claim took down", async () => {
    await showQueue({ requests: [], takenDown: [CLAIM_TAKEN_DOWN, ORGANIZER_TAKEN_DOWN] });

    expect(
      within(cardOf("Repost Klaim Turun")).getByRole("button", { name: "Pulihkan" }),
    ).toBeTruthy();
    expect(
      within(cardOf("Repost Penyelenggara Turun")).queryByRole("button", { name: "Pulihkan" }),
    ).toBeNull();
  });

  it("shows Bebaskan tautan only while the links are held", async () => {
    await showQueue(FULL_QUEUE);

    expect(
      within(cardOf("Repost Staf Turun")).getByRole("button", { name: "Bebaskan tautan" }),
    ).toBeTruthy();
    expect(
      within(cardOf("Repost Penyelenggara Turun")).queryByRole("button", {
        name: "Bebaskan tautan",
      }),
    ).toBeNull();
  });
});

describe("what each action posts", () => {
  it("posts Turunkan repost with the note and the released links", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Seluruh Uji")).getByRole("button", { name: "Turunkan repost" }),
    );
    const dialog = screen.getByRole("dialog");
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Bebaskan tautan" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Turunkan repost" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/req_whole`,
      method: "POST",
      body: { action: "take_down", note: NOTE_TRIMMED, releaseLinks: true },
    });
  });

  it("refuses Turunkan repost without a note and sends nothing", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Seluruh Uji")).getByRole("button", { name: "Turunkan repost" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Turunkan repost" }));

    expect(await within(dialog).findByText("Isi catatan, maksimal 1000 karakter.")).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it("a refused guidebook name stops the decision of staff", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByLabelText("Nama dokumen lomba 1");
    fireEvent.change(name, { target: { value: "Unduh di kampus.ac.id/panduan" } });
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    expect(
      await within(dialog).findByText("Nama dokumen lomba tidak boleh berisi tautan."),
    ).toBeTruthy();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(posts()).toHaveLength(0);
  });

  it("posts Hapus kontak with the images and the descriptions staff changed", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/req_contact`,
      method: "POST",
      body: {
        action: "remove_contact",
        note: NOTE_TRIMMED,
        removeImageIds: ["image_2"],
        categories: {
          category_1: {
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
      },
    });
  });

  it("labels the description of a repost with one cabang without the word cabang", async () => {
    const onlyCategory = CONTACT_REQUEST.repostContent!.categories[0]!;
    const ONE_CABANG_REQUEST: TakedownQueueRequest = {
      ...CONTACT_REQUEST,
      id: "req_one",
      competitionId: "comp_one",
      title: "Lomba Satu Uji",
      repostContent: { ...CONTACT_REQUEST.repostContent!, categories: [onlyCategory] },
    };
    await showQueue({ ...FULL_QUEUE, requests: [ONE_CABANG_REQUEST] });

    fireEvent.click(within(cardOf("Lomba Satu Uji")).getByRole("button", { name: "Hapus kontak" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).queryByLabelText("Deskripsi lomba")).toBeNull();
    expect(within(dialog).getByLabelText("Deskripsi singkat")).toBeTruthy();
    expect(within(dialog).queryByLabelText(/cabang/i)).toBeNull();
  });

  it("labels the description of each cabang by its title when the repost has two", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByLabelText("Deskripsi cabang: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByLabelText("Deskripsi cabang: Cabang Poster")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Deskripsi singkat")).toBeNull();
    expect(within(dialog).queryByLabelText("Deskripsi lomba")).toBeNull();
  });

  it("posts Hapus kontak with the place, price names and stages staff changed", async () => {
    const onlyCategory = {
      ...CONTACT_REQUEST.repostContent!.categories[0]!,
      locationCity: "Gedung Lama, Bandung",
      feeWaveNames: ["Early Bird", ""],
    };
    const STAGED_REQUEST: TakedownQueueRequest = {
      ...CONTACT_REQUEST,
      id: "req_staged",
      competitionId: "comp_staged",
      title: "Lomba Jadwal Uji",
      repostContent: {
        ...CONTACT_REQUEST.repostContent!,
        categories: [onlyCategory],
        stages: [
          { title: "Final ", startDate: "2027-12-10", endDate: "2027-12-12" },
          { title: "Technical meeting", startDate: "2027-12-01", endDate: null },
          { title: "Pengumuman finalis", startDate: "2027-12-05", endDate: null },
        ],
      },
    };
    await showQueue({ ...FULL_QUEUE, requests: [STAGED_REQUEST] });

    fireEvent.click(
      within(cardOf("Lomba Jadwal Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Tempat"), {
      target: { value: "Gedung Baru, Bandung" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nama harga 2"), {
      target: { value: "Normal" },
    });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Hapus jadwal 1" }));
    fireEvent.change(within(dialog).getByLabelText("Nama jadwal 2"), {
      target: { value: "Pertemuan teknis" },
    });
    typeNote(dialog, NOTE_TYPED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.body).toMatchObject({
      categories: {
        category_1: {
          locationCity: "Gedung Baru, Bandung",
          feeWaveNames: ["Early Bird", "Normal"],
        },
      },
      stages: [
        {
          position: 0,
          storedTitle: "Final ",
          storedStartDate: "2027-12-10",
          storedEndDate: "2027-12-12",
          remove: true,
        },
        {
          position: 1,
          storedTitle: "Technical meeting",
          storedStartDate: "2027-12-01",
          storedEndDate: null,
          title: "Pertemuan teknis",
        },
      ],
    });
    expect((posts()[0]?.body as { stages: unknown[] }).stages).toHaveLength(2);
  });

  it("posts Hapus kontak with no description when staff changed none", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.body).toEqual({
      action: "remove_contact",
      note: null,
      removeImageIds: [],
      categories: {},
    });
  });

  it("offers a pick among the contacts of the repost when the contact of the request is gone", async () => {
    await showQueue({ requests: [CHOOSABLE_CONTACT_REQUEST], takenDown: [] });

    fireEvent.click(
      within(cardOf("Lomba Pilih Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: /Kontak yang dihapus/ }));
    fireEvent.click(within(dialog).getByRole("option", { name: "Budi Panitia · Ketua" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/req_choose`,
      method: "POST",
      body: {
        action: "remove_contact",
        note: null,
        contactId: "contact_9",
        removeImageIds: [],
        categories: {},
      },
    });
  });

  it("refuses Hapus kontak without a picked contact and sends nothing", async () => {
    await showQueue({ requests: [CHOOSABLE_CONTACT_REQUEST], takenDown: [] });

    fireEvent.click(
      within(cardOf("Lomba Pilih Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));

    expect(await within(dialog).findByText("Pilih kontak yang dihapus.")).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("combobox", { name: /Kontak yang dihapus/ })
        .getAttribute("aria-invalid"),
    ).toBe("true");
    expect(posts()).toHaveLength(0);
  });

  it("posts Tolak with no note when none is typed", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(within(cardOf("Lomba Seluruh Uji")).getByRole("button", { name: "Tolak" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual({
      url: `${QUEUE_URL}/req_whole`,
      method: "POST",
      body: { action: "dismiss", note: null },
    });
  });

  it("posts Bebaskan tautan to the release route of the repost", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(
      within(cardOf("Repost Staf Turun")).getByRole("button", { name: "Bebaskan tautan" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Bebaskan tautan" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.url).toBe(`${REPOSTS_URL}/comp_staff_down/release-links`);
  });

  it("posts Pulihkan to the restore route of the repost", async () => {
    await showQueue(FULL_QUEUE);

    fireEvent.click(within(cardOf("Repost Staf Turun")).getByRole("button", { name: "Pulihkan" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pulihkan" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]?.url).toBe(`${REPOSTS_URL}/comp_staff_down/restore`);
  });

  it("shows a refusal inside the dialog and keeps it open", async () => {
    await showQueue(FULL_QUEUE);
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_request_not_open", message: "x" } }, 409),
    );

    fireEvent.click(within(cardOf("Lomba Seluruh Uji")).getByRole("button", { name: "Tolak" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    expect(await within(dialog).findByText(/Permintaan ini sudah diputuskan\./)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows the server's sentence when Pulihkan is refused with repost_link_removed", async () => {
    await showQueue(FULL_QUEUE);
    const serverSentence =
      "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.";
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_link_removed", message: serverSentence } }, 409),
    );

    fireEvent.click(within(cardOf("Repost Staf Turun")).getByRole("button", { name: "Pulihkan" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pulihkan" }));

    expect(await within(dialog).findByText(serverSentence)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows the server's sentence when a correction is refused", async () => {
    await showQueue(FULL_QUEUE);
    const linkSentence =
      'Cabang "Cabang Esai" tidak punya tautan pendaftaran atau cara mendaftar lagi. Isi cara mendaftar, atau turunkan repost ini.';
    const valueSentence = "Tautan buku panduan harus diawali http:// atau https://.";

    fireEvent.click(
      within(cardOf("Lomba Kontak Uji")).getByRole("button", { name: "Hapus kontak" }),
    );
    const dialog = screen.getByRole("dialog");
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse({ error: { code: "repost_cabang_link_required", message: linkSentence } }, 409),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus kontak" }));
    expect(await within(dialog).findByText(valueSentence)).toBeTruthy();
  });

  it("keeps the note message for a refusal that names no cabang", async () => {
    await showQueue(FULL_QUEUE);
    mockFetch.mockImplementationOnce(async () =>
      jsonResponse(
        { error: { code: "repost_invalid_value", message: "x", details: { fields: ["note"] } } },
        400,
      ),
    );

    fireEvent.click(within(cardOf("Lomba Seluruh Uji")).getByRole("button", { name: "Tolak" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tolak" }));

    expect(await within(dialog).findByText("Isi catatan, maksimal 1000 karakter.")).toBeTruthy();
  });
});
