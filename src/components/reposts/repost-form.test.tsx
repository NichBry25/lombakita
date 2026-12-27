// @vitest-environment jsdom

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  RepostForm,
  type RepostFormStatus,
  type RepostPoster,
} from "@/components/reposts/repost-form";
import { STALE_CATEGORY_CLOSE_MESSAGE } from "@/components/reposts/repost-categories-section";
import { toRepostFormValues } from "@/components/reposts/repost-form-initial-values";
import { toRefusal } from "@/components/reposts/repost-form-refusal";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { NOTHING_FOUND_MESSAGE } from "@/components/reposts/repost-reading-control";
import { repostFeeStateOptionsOf } from "@/components/reposts/repost-form-options";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  applyRepostReadingChecks,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { buildProposal, calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostRow } from "@/server/reposts/repost-fields";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE } from "@/lib/reposts/repost-source-fields";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

const routerPush = vi.fn();
const routerReplace = vi.fn();
const routerRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: routerPush, replace: routerReplace, refresh: routerRefresh }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  answerStorageUploadsWithFetch();
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const API_PATH = "/api/platform-ops/reposts";
const DAY_MS = 24 * 60 * 60 * 1000;

const renderForm = (values: Partial<RepostFormValues> = {}) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          heading="Repost baru"
          competitionId={null}
          status="new"
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, ...values }}
          apiBasePath={API_PATH}
          listHref="/admin/reposts"
          editHrefBase="/admin/reposts"
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const labelWithMarker = (name: string, marker: "wajib" | "opsional") =>
  marker === "wajib"
    ? new RegExp(`^${name} \\* \\(wajib\\)$`)
    : new RegExp(`^${name} \\(opsional\\)$`);

const chooseOption = (comboboxName: RegExp, optionName: RegExp) => {
  fireEvent.click(screen.getByRole("combobox", { name: comboboxName }));
  fireEvent.click(screen.getByRole("option", { name: optionName }));
};

// One group per cabang. From the second cabang each is a tab panel, and only the open one shows.
const categoryCards = () =>
  screen.getAllByRole("group", { name: /^(Detail lomba|Cabang \d+)$/, hidden: true });

const ADD_CABANG = "Tambah cabang lomba";

const renderFormWithTwoCabang = (values: Partial<RepostFormValues> = {}) =>
  renderForm({ categories: [emptyRepostCabang(), emptyRepostCabang()], ...values });

const STALE_ONLY_CABANG_CLOSE_MESSAGE =
  "Tanggal penutupan pendaftaran sudah lewat. Periksa apakah post ini masih berlaku.";

const CABANG_DATE_HELP =
  "Tanggal penutupan pendaftaran diisi pada setiap cabang lomba. Lomba ditutup pada penutupan cabang yang paling akhir.";

describe("the required and optional markers", () => {
  it("marks a Lomba field the publish needs as wajib and one it does not need as opsional", () => {
    renderForm();

    expect(screen.getByLabelText(labelWithMarker("Judul", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Akun sumber", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Tautan postingan asli", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Tautan pendaftaran", "wajib"))).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Platform (wajib)" })).toBeTruthy();

    expect(screen.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Situs penyelenggara", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Tautan buku panduan", "opsional"))).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Lokasi (opsional)" })).toBeTruthy();
  });

  it("marks a cabang field the publish needs as wajib, and a row field it does not need carries no marker", () => {
    renderFormWithTwoCabang();
    const card = within(categoryCards()[0]!);
    const rowTitle = (name: string) => card.getByText(name, { selector: ".cabang-row-title" });

    expect(card.getByLabelText(labelWithMarker("Nama cabang", "wajib"))).toBeTruthy();
    expect(card.getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib"))).toBeTruthy();
    expect(card.getByText(/^Audiens/).textContent).toContain("(wajib)");
    expect(rowTitle("Biaya pendaftaran").textContent).toContain("(wajib)");
    expect(rowTitle("Topik").textContent).toContain("(wajib)");

    expect(card.getByLabelText("Jam penutupan")).toBeTruthy();
    expect(card.getByLabelText("Batas pengumpulan karya")).toBeTruthy();
    expect(rowTitle("Deskripsi cabang").textContent).toBe("Deskripsi cabang");
    expect(card.getByRole("combobox", { name: "Individu atau tim (opsional)" })).toBeTruthy();
    expect(
      card.getByLabelText(labelWithMarker("Total hadiah \\(rupiah\\)", "opsional")),
    ).toBeTruthy();
  });
});

describe("the cabang cards", () => {
  it("shows one card to start with and hides remove while it is the only one", () => {
    renderForm();

    expect(categoryCards()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Hapus cabang/ })).toBeNull();
  });

  it("adds a cabang for each press of the add button, up to 20, and then the button is off", () => {
    renderForm();

    for (let added = 1; added < 20; added += 1) {
      fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));
    }

    expect(categoryCards()).toHaveLength(20);
    const addButton = screen.getByRole("button", { name: ADD_CABANG }) as HTMLButtonElement;
    expect(addButton.disabled).toBe(true);
    expect(addButton.getAttribute("data-tooltip")).toBe("Paling banyak 20 cabang");
    expect(screen.getByText("20/20")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hapus cabang 20" })).toBeTruthy();
  });

  it("removes a card once there are two", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));

    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus cabang" }),
    );

    expect(categoryCards()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Hapus cabang \d/ })).toBeNull();
  });

  it("moves a card one place later and keeps what was typed in it", () => {
    renderFormWithTwoCabang();
    const firstTitle = within(categoryCards()[0]!).getByLabelText(
      labelWithMarker("Nama cabang", "wajib"),
    );
    fireEvent.change(firstTitle, { target: { value: "Cabang pertama" } });

    fireEvent.click(screen.getByRole("button", { name: "Geser cabang ke kanan" }));

    const titles = screen
      .getAllByLabelText(labelWithMarker("Nama cabang", "wajib"))
      .map((input) => (input as HTMLInputElement).value);
    expect(titles).toEqual(["", "Cabang pertama"]);
  });

  it("starts the first card's title as the Lomba title until someone types in it", () => {
    renderFormWithTwoCabang();
    const lombaTitle = screen.getByLabelText(labelWithMarker("Judul", "wajib"));
    const cabangTitle = () =>
      within(categoryCards()[0]!).getByLabelText(
        labelWithMarker("Nama cabang", "wajib"),
      ) as HTMLInputElement;

    fireEvent.change(lombaTitle, { target: { value: "Lomba Desain Poster" } });
    expect(cabangTitle().value).toBe("Lomba Desain Poster");

    fireEvent.change(cabangTitle(), { target: { value: "Poster remaja" } });
    fireEvent.change(lombaTitle, { target: { value: "Lomba Desain Nasional" } });
    expect(cabangTitle().value).toBe("Poster remaja");
  });
});

describe("the cabang card, drawn as the competition editor draws it", () => {
  it("adds a cabang from the plus button on the heading's line and opens the new one", () => {
    renderForm();
    const heading = screen.getByRole("heading", { name: "Detail lomba" });
    const addButton = screen.getByRole("button", { name: ADD_CABANG });
    expect(heading.closest(".cabang-card-heading")?.contains(addButton)).toBe(true);

    fireEvent.click(addButton);

    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.getByText("2/20")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Cabang 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("picks the topics of a cabang from the list with a search box, and sends them in order", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ repost: { id: "repost-1" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });
    const card = within(categoryCards()[0]!);

    expect(card.getByRole("combobox", { name: /^Topik/ })).toBeTruthy();
    expect(card.queryByRole("checkbox", { name: "Esai" })).toBeNull();
    fireEvent.click(card.getByRole("option", { name: "Esai", hidden: true }));
    fireEvent.click(card.getByRole("option", { name: "Hukum", hidden: true }));

    expect(card.getByText("2/5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).categories[0].topics).toEqual(["essay", "law"]);
  });
});

describe("the fee of a cabang", () => {
  it("shows the fee basis and the fee waves only for Berbayar", () => {
    renderForm();

    expect(screen.queryByRole("combobox", { name: /^Biaya dihitung/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tambah gelombang" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: /Berbayar/ }));

    expect(screen.getByRole("combobox", { name: "Biaya dihitung (opsional)" })).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Biaya \\(rupiah\\) 1", "wajib"))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tambah gelombang" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /Gratis/ }));

    expect(screen.queryByRole("combobox", { name: /^Biaya dihitung/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tambah gelombang" })).toBeNull();
  });

  it("lets only the last wave run until the close and adds up to five waves", () => {
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: /Berbayar/ }));
    const untilClose = () => screen.getAllByText("sampai pendaftaran ditutup");

    expect(untilClose()).toHaveLength(1);
    expect(screen.queryByLabelText(labelWithMarker("Sampai tanggal 1", "wajib"))).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tambah gelombang" }));

    expect(untilClose()).toHaveLength(1);
    expect(screen.getByLabelText(labelWithMarker("Sampai tanggal 1", "wajib"))).toBeTruthy();

    for (let added = 2; added < 5; added += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Tambah gelombang" }));
    }
    expect(screen.queryByRole("button", { name: "Tambah gelombang" })).toBeNull();
  });
});

describe("the team size of a cabang", () => {
  it("shows the team size for Tim and for Individu atau tim and not for Individu", () => {
    renderForm();
    const teamSize = () => screen.queryByLabelText(/^Anggota tim minimum/);
    expect(teamSize()).toBeNull();

    chooseOption(/^Individu atau tim/, /^Tim$/);
    expect(teamSize()).toBeTruthy();
    expect(screen.getByLabelText(/^Anggota tim maksimum/)).toBeTruthy();

    chooseOption(/^Individu atau tim/, /^Individu$/);
    expect(teamSize()).toBeNull();

    chooseOption(/^Individu atau tim/, /^Individu \/ Tim$/);
    expect(teamSize()).toBeTruthy();
  });
});

describe("the city field", () => {
  it("appears for an offline competition and not for an online one", () => {
    renderForm({ location: "offline" });
    expect(screen.getByLabelText(labelWithMarker("Kota", "opsional"))).toBeTruthy();
    cleanup();

    renderForm({ location: "online" });
    expect(screen.queryByLabelText(/^Kota/)).toBeNull();
  });

  it("goes away when the location is changed to online", () => {
    renderForm({ location: "offline" });
    expect(screen.getByLabelText(labelWithMarker("Kota", "opsional"))).toBeTruthy();

    chooseOption(/^Lokasi/, /Online/);

    expect(screen.queryByLabelText(/^Kota/)).toBeNull();
  });
});

describe("a WhatsApp source", () => {
  it("makes the original post link optional", () => {
    renderForm({ sourcePlatform: "instagram" });
    expect(screen.getByLabelText(labelWithMarker("Tautan postingan asli", "wajib"))).toBeTruthy();

    chooseOption(/^Platform/, /WhatsApp/);

    expect(
      screen.getByLabelText(labelWithMarker("Tautan postingan asli", "opsional")),
    ).toBeTruthy();
    expect(screen.getByText("Siaran WhatsApp tidak punya tautan publik.")).toBeTruthy();
  });
});

describe("the descriptions", () => {
  it("holds the Lomba description and the cabang description to 500 characters", () => {
    renderForm();
    const lomba = screen.getByLabelText(/^Deskripsi lomba \(opsional\)/) as HTMLTextAreaElement;
    const cabang = within(categoryCards()[0]!).getByLabelText(
      /^Deskripsi cabang/,
    ) as HTMLTextAreaElement;

    expect(lomba.maxLength).toBe(MAX_REPOST_DESCRIPTION_LENGTH);
    expect(cabang.maxLength).toBe(MAX_REPOST_DESCRIPTION_LENGTH);
    expect(MAX_REPOST_DESCRIPTION_LENGTH).toBe(500);
    expect(screen.getAllByText("0 / 500")).toHaveLength(2);
  });

  it("says so when the limit is reached", () => {
    renderForm({ description: "a".repeat(MAX_REPOST_DESCRIPTION_LENGTH) });

    expect(screen.getByText("500 / 500")).toBeTruthy();
    expect(screen.getAllByText(/Batas 500 karakter tercapai\./).length).toBeGreaterThan(0);
  });
});

describe("the warning on a close that has passed", () => {
  const dateOffsetFromToday = (days: number): string =>
    formatWibDateStamp(new Date(Date.now() + days * DAY_MS));

  const closeInput = () =>
    within(categoryCards()[0]!).getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib"));

  it("shows on the card of a cabang whose close date is before today", () => {
    renderForm({
      categories: [
        { ...emptyRepostCabang("Poster"), registrationEndDate: dateOffsetFromToday(-3) },
        emptyRepostCabang("Esai"),
      ],
    });

    expect(screen.getByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeTruthy();
  });

  it("words the warning without cabang when the repost has one cabang", () => {
    renderForm({
      categories: [
        { ...emptyRepostCabang("Poster"), registrationEndDate: dateOffsetFromToday(-3) },
      ],
    });

    expect(screen.getByText(STALE_ONLY_CABANG_CLOSE_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeNull();
  });

  it("does not show for a close today or later, and follows the date typed", () => {
    renderForm({
      categories: [
        { ...emptyRepostCabang("Poster"), registrationEndDate: dateOffsetFromToday(0) },
        emptyRepostCabang("Esai"),
      ],
    });
    expect(screen.queryByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeNull();

    fireEvent.change(closeInput(), { target: { value: dateOffsetFromToday(-1) } });
    expect(screen.getByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeTruthy();

    fireEvent.change(closeInput(), { target: { value: dateOffsetFromToday(5) } });
    expect(screen.queryByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeNull();
  });
});

describe("saving a new repost", () => {
  it("posts the Lomba fields and the cabang list and goes to the saved draft", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ repost: { id: "repost-1" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });
    fireEvent.change(
      within(categoryCards()[0]!).getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib")),
      { target: { value: "2027-02-01" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    expect(routerReplace).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(url).toBe(API_PATH);
    expect(init.method).toBe("POST");
    expect(body.title).toBe("Lomba Desain Poster Nasional");
    expect(body.categories).toHaveLength(1);
    expect(body.categories[0].title).toBe("Lomba Desain Poster Nasional");
    expect(body.categories[0].registrationEnd).toEqual({ date: "2027-02-01", time: null });
    expect(body).not.toHaveProperty("topics");
    expect(body).not.toHaveProperty("posterR2Key");
  });

  it("shows the refusal and a link to the listing that already holds the link", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "repost_link_exists",
            message: "x",
            details: { listingPath: "/competitions/info-lomba/lomba-ada" },
          },
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(screen.getByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy());
    const link = screen.getByRole("link", { name: "Lihat listing" });
    expect(link.getAttribute("href")).toBe("/competitions/info-lomba/lomba-ada");
    expect(routerPush).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("shows the server's sentence when the link was removed", async () => {
    const serverSentence = "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.";
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: "repost_link_removed", message: serverSentence } }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(screen.getByText(serverSentence)).toBeTruthy());
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("puts a server error on the field of the cabang it names", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "repost_invalid_value",
            message: "Hadiah juara 1 (rupiah) tidak boleh melebihi total hadiah.",
            details: { fields: ["categories.1.prizeFirstAmount"] },
          },
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });
    fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => {
      const [first, second] = categoryCards();
      expect(within(second!).getAllByRole("alert").length).toBeGreaterThan(0);
      const secondField = within(second!).getByLabelText(/^Hadiah juara 1/);
      expect(secondField.getAttribute("aria-invalid")).toBe("true");
      const firstField = within(first!).getByLabelText(/^Hadiah juara 1/);
      expect(firstField.getAttribute("aria-invalid")).toBeNull();
    });
  });
});

const EXPECTED_USER_HEADER = "x-expected-user-id";
const POSTER_ID = "poster-1";
const WORKSPACE = { institutionId: "workspace-1", displayName: "Himpunan Mahasiswa Informatika" };

const posterOf = (patch: Partial<RepostPoster> = {}): RepostPoster => ({
  expectedUserId: POSTER_ID,
  postAsOptions: [],
  lockedOrganizerName: null,
  ...patch,
});

const renderPosterForm = (options: {
  poster?: RepostPoster | null;
  status?: RepostFormStatus;
  values?: Partial<RepostFormValues>;
  areSourceFieldsLocked?: boolean;
}) => {
  const {
    poster = posterOf(),
    status = "new",
    values = {},
    areSourceFieldsLocked = false,
  } = options;
  return render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          heading={status === "new" ? "Repost baru" : "Lomba Desain Poster"}
          competitionId={status === "new" ? null : "repost-1"}
          status={status}
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Desain Poster", ...values }}
          apiBasePath="/api/v1/reposts"
          listHref="/repost"
          editHrefBase="/repost"
          poster={poster}
          areSourceFieldsLocked={areSourceFieldsLocked}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );
};

const okResponse = (body: unknown = { repost: { id: "repost-1" } }) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const expectedUserOf = (callIndex: number): string | null => {
  const [, init] = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return new Headers(init.headers).get(EXPECTED_USER_HEADER);
};

const bodyOf = (callIndex: number): Record<string, unknown> => {
  const [, init] = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return JSON.parse(String(init.body));
};

const organizerNameInput = () =>
  screen.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional")) as HTMLInputElement;

describe("the session match header", () => {
  it("staff form sends no expected user header", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(expectedUserOf(0)).toBeNull();
  });

  it("poster form sends the expected user header on save, publish, takedown and delete", async () => {
    fetchMock.mockImplementation(async () => okResponse());

    renderPosterForm({ status: "new" });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(expectedUserOf(0)).toBe(POSTER_ID);
    cleanup();
    fetchMock.mockClear();

    renderPosterForm({ status: "draft" });
    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(expectedUserOf(0)).toBe(POSTER_ID);
    expect(expectedUserOf(1)).toBe(POSTER_ID);
    expect(String(fetchMock.mock.calls[1]![0])).toBe("/api/v1/reposts/repost-1/publish");
    cleanup();
    fetchMock.mockClear();

    renderPosterForm({ status: "published" });
    fireEvent.click(screen.getByRole("button", { name: "Turunkan" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Turunkan repost" }),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(expectedUserOf(0)).toBe(POSTER_ID);
    expect(String(fetchMock.mock.calls[0]![0])).toBe("/api/v1/reposts/repost-1/takedown");
    cleanup();
    fetchMock.mockClear();

    renderPosterForm({ status: "draft" });
    fireEvent.click(screen.getByRole("button", { name: "Hapus Draf" }));
    expect(screen.getByRole("alertdialog", { name: "Hapus draf ini?" })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus Draf" }),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(expectedUserOf(0)).toBe(POSTER_ID);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "DELETE" });
  });
});

describe("posting as a workspace", () => {
  it("posting as a workspace fills and locks the organiser name and sends postAsInstitutionId", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }) });

    expect(organizerNameInput().disabled).toBe(false);

    chooseOption(/^Posting sebagai/, new RegExp(WORKSPACE.displayName));
    expect(organizerNameInput().value).toBe(WORKSPACE.displayName);
    expect(organizerNameInput().disabled).toBe(true);

    chooseOption(/^Posting sebagai/, /^Akun saya \(nama tidak ditampilkan\)$/);
    expect(organizerNameInput().value).toBe("");
    expect(organizerNameInput().disabled).toBe(false);

    chooseOption(/^Posting sebagai/, new RegExp(WORKSPACE.displayName));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0).postAsInstitutionId).toBe(WORKSPACE.institutionId);
    expect(bodyOf(0).organizerDisplayName).toBe(WORKSPACE.displayName);
  });

  it("sends a null postAsInstitutionId while the poster's own account is chosen", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }) });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0).postAsInstitutionId).toBeNull();
  });

  it("sends no postAsInstitutionId from a form without workspaces", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderPosterForm({ poster: posterOf({ postAsOptions: [] }) });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0)).not.toHaveProperty("postAsInstitutionId");
  });

  it("the select is absent without workspaces and on a published repost, and stays on a draft", () => {
    renderPosterForm({ poster: posterOf({ postAsOptions: [] }), status: "new" });
    expect(screen.queryByRole("combobox", { name: /^Posting sebagai/ })).toBeNull();
    cleanup();

    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }), status: "published" });
    expect(screen.queryByRole("combobox", { name: /^Posting sebagai/ })).toBeNull();
    cleanup();

    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }), status: "draft" });
    expect(screen.getByRole("combobox", { name: /^Posting sebagai/ })).toBeTruthy();
    cleanup();

    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }), status: "new" });
    expect(screen.getByRole("combobox", { name: /^Posting sebagai/ })).toBeTruthy();
  });

  it("a locked organiser name renders disabled", () => {
    renderPosterForm({
      poster: posterOf({ lockedOrganizerName: WORKSPACE.displayName }),
      status: "draft",
      values: { organizerDisplayName: "" },
    });

    expect(organizerNameInput().value).toBe(WORKSPACE.displayName);
    expect(organizerNameInput().disabled).toBe(true);
  });
});

describe("the poster takedown", () => {
  it("poster takedown asks no reason and sends an empty body", async () => {
    fetchMock.mockImplementation(async () => okResponse());
    renderPosterForm({ status: "published" });

    fireEvent.click(screen.getByRole("button", { name: "Turunkan" }));

    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByRole("heading", { name: "Turunkan repost ini?" })).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Info lomba ini hilang dari Lombakita dan tidak bisa ditayangkan lagi.",
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByLabelText(/^Alasan/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Batal" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Turunkan repost" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
  });
});

describe("the notice of the limits of a repost", () => {
  it("the notice renders only on the poster form", () => {
    renderPosterForm({ poster: posterOf() });
    expect(screen.getByText(REPOST_PUBLIC_NOTICE)).toBeTruthy();
    cleanup();

    renderForm();
    expect(screen.queryByText(REPOST_PUBLIC_NOTICE)).toBeNull();
  });

  it("sits right above the action bar", () => {
    renderPosterForm({ poster: posterOf() });
    const notice = screen.getByText(REPOST_PUBLIC_NOTICE).closest(".feedback")!;
    const saveButton = screen.getByRole("button", { name: "Simpan" });

    const followsNotice = notice.compareDocumentPosition(saveButton);
    expect(followsNotice & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.nextElementSibling?.contains(saveButton)).toBe(true);
  });
});

describe("the refusal a forbidden save shows", () => {
  it("speaks to a poster and to staff alike", async () => {
    const response = new Response(
      JSON.stringify({ error: { code: "forbidden", message: "Anda tidak punya akses." } }),
      { status: 403 },
    );

    const refusal = await toRefusal(response, "Gagal menyimpan.", undefined, "id");

    expect(refusal.message).toBe("Anda tidak punya akses untuk mengubah repost ini.");
  });
});

const READ_BUTTON_NAME = "Isian AI";
const READING_HEADING = "Hasil baca postingan";
const UPLOAD_URL = "https://storage.example/reading-document";

const readingResultOf = (patch: Record<string, unknown> = {}) => ({
  proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
  checks: [],
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: false,
  websiteRead: false,
  websiteSkipReason: null,
  ...patch,
});

const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };

const stockCabang = {
  competition_title: "Cabang Contoh",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "online",
  city: "",
  registration_open: DATE_NOT_PRINTED,
  registration_close: DATE_NOT_PRINTED,
  registration_close_time: "",
  event_start: DATE_NOT_PRINTED,
  event_end: DATE_NOT_PRINTED,
  result_date: DATE_NOT_PRINTED,
  audience: [],
  mode: "",
  team_min: null,
  team_max: null,
  fee_state: "",
  fee_waves: [],
  fee_basis: "",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: [],
  description: "",
};

// A model answer: the stock lomba with the overrides, and each given cabang laid over the stock cabang.
const modelAnswerWith = ({
  lomba = {},
  cabang = [{}],
  readingChecks = [],
}: {
  lomba?: Record<string, unknown>;
  cabang?: Array<Record<string, unknown>>;
  readingChecks?: string[];
} = {}) => ({
  competition_name: "Lomba Contoh Nasional",
  organizer_name: "",
  source_account: "",
  organizer_website: "",
  ...lomba,
  cabang: cabang.map((overrides) => ({ ...stockCabang, ...overrides })),
  reading_checks: readingChecks,
});

// What the reading route answers for a recorded model answer, built by the production proposal and
// check code, so the form is shown what a real reading hands it.
const readingResultFromAnswer = (answer: unknown, sentSources: ReadingSource[]) => {
  const today = calendarMonthInWib(new Date());
  const built = buildProposal(answer, today);
  const checked = applyRepostReadingChecks(answer, built, sentSources, today);
  return {
    proposal: checked.proposal,
    checks: checked.checks,
    imageCutOff: checked.imageCutOff,
    imagesSent: 0,
    leftOutImagePositions: [],
    documentRead: false,
    websiteRead: false,
    websiteSkipReason: null,
  };
};

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const refusalResponse = (status: number, code: string, headers: Record<string, string> = {}) =>
  jsonResponse(status, { error: { code, message: "server text" } }, headers);

// Answers each address with its own handler and refuses any other request, so a call the test did
// not expect fails the test instead of being answered by a stray default.
const answerByUrl = (answers: Record<string, () => Response | Promise<Response>>) => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const answer = answers[String(input)];
    if (!answer) throw new Error(`unexpected request to ${String(input)}`);
    return answer();
  });
};

const requestedUrls = (): string[] => fetchMock.mock.calls.map((call) => String(call[0]));

const renderSavedStaffForm = (values: Partial<RepostFormValues> = {}) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          heading="Repost tersimpan"
          competitionId="repost-1"
          status="draft"
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, ...values }}
          apiBasePath={API_PATH}
          listHref="/admin/reposts"
          editHrefBase="/admin/reposts"
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const readButton = () => screen.getByRole("button", { name: READ_BUTTON_NAME });

const documentInput = () => document.getElementById("repost-reading-document") as HTMLInputElement;

const chooseDocument = (file: File) =>
  fireEvent.change(documentInput(), { target: { files: [file] } });

const pdfOfSize = (sizeBytes: number) =>
  new File([new Uint8Array(sizeBytes)], "info-lomba.pdf", { type: "application/pdf" });

const lombaTitleInput = () =>
  screen.getByLabelText(labelWithMarker("Judul", "wajib")) as HTMLInputElement;

const captionInput = () =>
  screen.getByLabelText(labelWithMarker("Keterangan postingan", "opsional")) as HTMLTextAreaElement;

const websiteInput = () =>
  screen.getByLabelText(labelWithMarker("Tautan situs lomba", "opsional")) as HTMLInputElement;

const readingPanel = () => screen.findByRole("region", { name: READING_HEADING });

const LOCKED_SOURCE_VALUES = {
  organizerWebsiteUrl: "https://himpunan.example",
  originalPostUrl: "https://instagram.com/p/abc",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
};

const EXPECTED_LOCKED_SOURCE_DISPLAY = {
  "Situs penyelenggara": "https://himpunan.example",
  "Tautan postingan asli": "https://instagram.com/p/abc",
  Platform: "Instagram",
  "Akun sumber": "@himpunanuji",
};

// The five fields as the form shows them, read by their label.
const sourceFieldValues = (): Record<string, string> => {
  const labelOf: [string, RegExp][] = [
    ["Situs penyelenggara", labelWithMarker("Situs penyelenggara", "opsional")],
    ["Tautan postingan asli", labelWithMarker("Tautan postingan asli", "wajib")],
    ["Platform", labelWithMarker("Platform", "wajib")],
    ["Akun sumber", labelWithMarker("Akun sumber", "wajib")],
  ];
  return Object.fromEntries(
    labelOf.map(([name, label]) => [
      name,
      (screen.getByLabelText(label) as HTMLInputElement).value,
    ]),
  );
};

describe("the Isian AI control", () => {
  it("is offered on a new form, with no line about saving a draft first", () => {
    renderForm();

    expect(readButton()).toBeTruthy();
    expect(screen.queryByText(/setelah draf pertama tersimpan/)).toBeNull();
  });

  it("puts an info bubble with the AI sentence beside Isian AI, as the hosted panel does", () => {
    renderForm();

    const hint = screen.getByText("Dokumen yang Anda unggah dibaca dengan AI.");
    expect(hint.closest(".record-actions")).toBe(readButton().closest(".record-actions"));
    expect(hint.closest(".record-actions")).not.toBeNull();
  });

  it("ends the control with Isian AI after the Unggah button and the website field, in the primary variant", () => {
    renderForm();

    const control = document.querySelector(".repost-reading-control") as HTMLElement;
    const controlsInOrder = Array.from(
      control.querySelectorAll('.ui-button, input[type="url"]'),
    ).map((element) => (element.tagName === "INPUT" ? "url" : (element.textContent ?? "").trim()));

    expect(controlsInOrder).toEqual(["Unggah", "url", READ_BUTTON_NAME]);
    expect(readButton().getAttribute("data-variant")).toBe("primary");
  });

  it("spaces the fields and the start row like the hosted panel", () => {
    renderForm();

    const control = document.querySelector(".repost-reading-control") as HTMLElement;
    const fields = websiteInput().closest(".stack-md") as HTMLElement;
    const startRow = readButton().closest(".record-actions") as HTMLElement;

    expect(control.classList.contains("stack-md")).toBe(true);
    expect(fields.parentElement).toBe(control);
    expect(startRow.parentElement).toBe(control);
    expect(
      fields.compareDocumentPosition(startRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("is offered on a saved repost with the privacy line and a link to the privacy page", () => {
    renderSavedStaffForm();

    expect(readButton()).toBeTruthy();
    expect(
      screen.getByText(
        /Keterangan, gambar poster, dokumen, dan teks situs dikirim ke Anthropic untuk dibaca\. Keterangan, dokumen, dan teks situs tidak disimpan\./,
      ),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: "Baca kebijakan privasi" });
    expect(link.getAttribute("href")).toBe("/kebijakan-privasi#info-lomba-pihak-lain");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("sends the staff reading without the session header and the poster reading with it", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
      "/api/v1/reposts/repost-1/reading": () => jsonResponse(200, readingResultOf()),
    });

    renderSavedStaffForm();
    fireEvent.change(captionInput(), { target: { value: "Lomba esai untuk mahasiswa" } });
    fireEvent.click(readButton());
    await readingPanel();

    expect(requestedUrls()).toEqual([`${API_PATH}/repost-1/reading`]);
    expect(expectedUserOf(0)).toBeNull();
    expect(bodyOf(0)).toEqual({ caption: "Lomba esai untuk mahasiswa" });
    cleanup();
    fetchMock.mockClear();

    renderPosterForm({ status: "draft" });
    fireEvent.change(captionInput(), { target: { value: "Lomba esai untuk mahasiswa" } });
    fireEvent.click(readButton());
    await readingPanel();

    expect(requestedUrls()).toEqual(["/api/v1/reposts/repost-1/reading"]);
    expect(expectedUserOf(0)).toBe(POSTER_ID);
  });

  it("asks for the upload address with the file's exact size, puts the file with its content type and reads with the key", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading-document-upload-url`]: () =>
        jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "reading/key-1.pdf", expiresAt: "x" }),
      [UPLOAD_URL]: () => new Response(null, { status: 200 }),
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    const file = pdfOfSize(1234);
    renderSavedStaffForm();
    chooseDocument(file);

    fireEvent.click(readButton());
    await readingPanel();

    expect(requestedUrls()).toEqual([
      `${API_PATH}/repost-1/reading-document-upload-url`,
      UPLOAD_URL,
      `${API_PATH}/repost-1/reading`,
    ]);
    expect(bodyOf(0)).toEqual({ mimeType: "application/pdf", sizeBytes: 1234 });
    const [, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(putInit.method).toBe("PUT");
    expect(new Headers(putInit.headers).get("content-type")).toBe("application/pdf");
    expect(putInit.body).toBe(file);
    expect(bodyOf(2)).toEqual({ caption: "", documentKey: "reading/key-1.pdf" });
  });

  it("sends the poster's document grant and reading with the session header and the put without it", async () => {
    answerByUrl({
      "/api/v1/reposts/repost-1/reading-document-upload-url": () =>
        jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "reading/key-1.pdf", expiresAt: "x" }),
      [UPLOAD_URL]: () => new Response(null, { status: 200 }),
      "/api/v1/reposts/repost-1/reading": () => jsonResponse(200, readingResultOf()),
    });
    renderPosterForm({ status: "draft" });
    chooseDocument(pdfOfSize(10));

    fireEvent.click(readButton());
    await readingPanel();

    expect(expectedUserOf(0)).toBe(POSTER_ID);
    expect(expectedUserOf(1)).toBeNull();
    expect(expectedUserOf(2)).toBe(POSTER_ID);
  });

  it("refuses a document that is not a PDF or a DOCX, or is over 10 MB, before any request", () => {
    renderSavedStaffForm();

    chooseDocument(new File(["x"], "foto.png", { type: "image/png" }));
    expect(screen.getByText("Dokumen harus berupa PDF atau DOCX.")).toBeTruthy();

    chooseDocument(pdfOfSize(10 * 1024 * 1024 + 1));
    expect(screen.getByText("Ukuran dokumen melebihi 10 MB.")).toBeTruthy();
    expect(screen.queryByText("Dokumen harus berupa PDF atau DOCX.")).toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a document of exactly 10 MB and a DOCX", () => {
    renderSavedStaffForm();

    chooseDocument(pdfOfSize(10 * 1024 * 1024));
    expect(screen.getByText("info-lomba.pdf")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    const docx = new File(["x"], "info.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    chooseDocument(docx);
    expect(screen.getByText("info.docx")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["info-lomba.PDF", "application/pdf"],
    ["info-lomba.Docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ])(
    "gives the typeless file %s the type its extension names for the check, the grant and the put",
    async (fileName, mimeType) => {
      answerByUrl({
        [`${API_PATH}/repost-1/reading-document-upload-url`]: () =>
          jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "reading/key-1", expiresAt: "x" }),
        [UPLOAD_URL]: () => new Response(null, { status: 200 }),
        [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
      });
      renderSavedStaffForm();
      chooseDocument(new File([new Uint8Array(20)], fileName, { type: "" }));

      expect(screen.getByText(fileName)).toBeTruthy();
      expect(screen.queryByText("Dokumen harus berupa PDF atau DOCX.")).toBeNull();
      fireEvent.click(readButton());
      await readingPanel();

      expect(bodyOf(0)).toEqual({ mimeType, sizeBytes: 20 });
      const [, putInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(new Headers(putInit.headers).get("content-type")).toBe(mimeType);
    },
  );

  it("still refuses a typeless file whose name does not end in .pdf or .docx", () => {
    renderSavedStaffForm();

    chooseDocument(new File(["x"], "catatan.txt", { type: "" }));

    expect(screen.getByText("Dokumen harus berupa PDF atau DOCX.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes no reading request when the upload to storage fails", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading-document-upload-url`]: () =>
        jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "reading/key-1.pdf", expiresAt: "x" }),
      [UPLOAD_URL]: () => new Response(null, { status: 403 }),
    });
    renderSavedStaffForm();
    chooseDocument(pdfOfSize(10));

    fireEvent.click(readButton());

    expect(await screen.findByText("Dokumen gagal diunggah. Coba lagi.")).toBeTruthy();
    expect(requestedUrls()).toEqual([
      `${API_PATH}/repost-1/reading-document-upload-url`,
      UPLOAD_URL,
    ]);
    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
  });

  it("makes no reading request when the upload address is refused", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading-document-upload-url`]: () =>
        refusalResponse(409, "repost_claimed"),
    });
    renderSavedStaffForm();
    chooseDocument(pdfOfSize(10));

    fireEvent.click(readButton());

    expect(await screen.findByText("Repost ini sudah diklaim penyelenggara.")).toBeTruthy();
    expect(requestedUrls()).toEqual([`${API_PATH}/repost-1/reading-document-upload-url`]);
  });

  it("shows the reading as pending with its status line while the rest of the form stays usable", async () => {
    let finishReading: (response: Response) => void = () => {};
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        new Promise<Response>((resolve) => {
          finishReading = resolve;
        }),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());

    const status = await screen.findByText("Membaca postingan. Ini bisa sampai satu menit.");
    expect(status.closest("[role=status]")).toBeTruthy();
    expect(readButton().getAttribute("aria-busy")).toBe("true");
    expect(lombaTitleInput().disabled).toBe(false);
    expect(captionInput().disabled).toBe(false);

    finishReading(jsonResponse(200, readingResultOf()));
    await readingPanel();
    expect(screen.queryByText("Membaca postingan. Ini bisa sampai satu menit.")).toBeNull();
    expect(readButton().getAttribute("aria-busy")).toBeNull();
  });

  it("names the wait in minutes, rounded up, when the reading is rate limited", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        refusalResponse(429, "repost_reading_rate_limited", { "Retry-After": "1500" }),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());

    expect(
      await screen.findByText(
        "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 25 menit.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("25 menit");
  });

  it("names the wait in minutes when the upload address is rate limited", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading-document-upload-url`]: () =>
        refusalResponse(429, "rate_limited", { "Retry-After": "90" }),
    });
    renderSavedStaffForm();
    chooseDocument(pdfOfSize(10));

    fireEvent.click(readButton());

    expect(
      await screen.findByText("Terlalu banyak permintaan. Coba lagi dalam 2 menit."),
    ).toBeTruthy();
    expect(requestedUrls()).toHaveLength(1);
  });

  it("shows the copy of a refusal code and not the server's text", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => refusalResponse(502, "repost_reading_failed"),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());

    expect(
      await screen.findByText(
        "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("server text")).toBeNull();
  });

  it("offers an optional labelled website field and sends its address trimmed as websiteUrl", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ websiteRead: true })),
    });
    renderSavedStaffForm();

    fireEvent.change(websiteInput(), { target: { value: "  https://lomba.example.org/info  " } });
    fireEvent.click(readButton());
    await readingPanel();

    expect(websiteInput().getAttribute("type")).toBe("url");
    expect(bodyOf(0)).toEqual({ caption: "", websiteUrl: "https://lomba.example.org/info" });
    expect(screen.queryByText(/Situs tidak terbaca/)).toBeNull();
  });

  it("sends no websiteUrl when the field is blank", async () => {
    answerByUrl({ [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()) });
    renderSavedStaffForm();

    fireEvent.change(websiteInput(), { target: { value: "   " } });
    fireEvent.click(readButton());
    await readingPanel();

    expect(bodyOf(0)).toEqual({ caption: "" });
  });

  it("Enter in the website field starts the reading and sends no save", async () => {
    answerByUrl({ [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()) });
    renderSavedStaffForm();
    fireEvent.change(websiteInput(), { target: { value: "https://lomba.example.org/info" } });

    const isKeyDefaultAllowed = fireEvent.keyDown(websiteInput(), { key: "Enter" });
    await readingPanel();

    expect(isKeyDefaultAllowed).toBe(false);
    expect(requestedUrls()).toEqual([`${API_PATH}/repost-1/reading`]);
    expect(bodyOf(0)).toEqual({ caption: "", websiteUrl: "https://lomba.example.org/info" });
  });

  it("the website field is disabled while the reading request is pending", async () => {
    let finishReading: (response: Response) => void = () => {};
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        new Promise<Response>((resolve) => {
          finishReading = resolve;
        }),
    });
    renderSavedStaffForm();
    expect(websiteInput().disabled).toBe(false);

    fireEvent.click(readButton());

    await screen.findByText("Membaca postingan. Ini bisa sampai satu menit.");
    expect(websiteInput().disabled).toBe(true);

    finishReading(jsonResponse(200, readingResultOf()));
    await readingPanel();
    expect(websiteInput().disabled).toBe(false);
  });

  it.each([
    ["website_unreachable", "Situs tidak terbaca: halaman tidak bisa dibuka."],
    ["website_not_html", "Situs tidak terbaca: tautan ini bukan halaman web."],
    ["website_too_large", "Situs tidak terbaca: halaman terlalu besar."],
    ["website_no_text", "Situs tidak terbaca: halaman tidak memuat teks."],
  ])("says in the panel why the page was not read, for %s", async (reason, line) => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ websiteSkipReason: reason })),
    });
    renderSavedStaffForm();

    fireEvent.change(websiteInput(), { target: { value: "https://lomba.example.org/info" } });
    fireEvent.click(readButton());
    const panel = await readingPanel();

    expect(within(panel).getByText(line)).toBeTruthy();
  });

  it("shows a refused website address on its own field, linked to it, and not a second time below the buttons", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(400, {
          error: {
            code: "repost_invalid_value",
            message:
              "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.",
            details: { fields: ["websiteUrl"] },
          },
        }),
    });
    renderSavedStaffForm();

    fireEvent.change(websiteInput(), { target: { value: "http://127.0.0.1/" } });
    fireEvent.click(readButton());

    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain(
      "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.",
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(websiteInput().getAttribute("aria-invalid")).toBe("true");
    expect(websiteInput().getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();

    fireEvent.change(websiteInput(), { target: { value: "https://lomba.example.org/" } });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(websiteInput().getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the skip line in the notice when a skipped page leaves nothing to fill", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(
          200,
          readingResultOf({ proposal: {}, websiteSkipReason: "website_unreachable" }),
        ),
    });
    renderSavedStaffForm();

    fireEvent.change(websiteInput(), { target: { value: "https://lomba.example.org/info" } });
    fireEvent.click(readButton());

    expect(
      await screen.findByText(
        "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual. Situs tidak terbaca: halaman tidak bisa dibuka.",
      ),
    ).toBeTruthy();
  });

  it("shows the connection message when the reading request cannot be sent", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    renderSavedStaffForm();

    fireEvent.click(readButton());

    expect(
      await screen.findByText("Gagal mengirim permintaan karena gangguan koneksi."),
    ).toBeTruthy();
    expect(readButton().getAttribute("aria-busy")).toBeNull();
  });
});

describe("the copy of every reading and upload address refusal", () => {
  const COPY_OF_CODE: Array<[string, number, string]> = [
    [
      "repost_reading_unavailable",
      503,
      "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
    ],
    [
      "repost_reading_nothing_to_read",
      422,
      "Tidak ada yang bisa dibaca. Tempel keterangan, pilih dokumen, atau tambahkan gambar poster.",
    ],
    [
      "repost_reading_refused",
      502,
      "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
    ],
    [
      "repost_reading_cut_short",
      502,
      "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
    ],
    [
      "repost_reading_failed",
      502,
      "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
    ],
    [
      "repost_reading_timeout",
      504,
      "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
    ],
    [
      "repost_reading_rate_limited",
      429,
      "Pembacaan postingan sudah terlalu sering. Coba lagi nanti.",
    ],
    ["repost_already_taken_down", 409, "Repost ini sudah diturunkan."],
    ["repost_email_not_confirmed", 403, "Konfirmasi email Anda dulu sebelum melanjutkan."],
    ["host_trust_removed", 403, "Akun ini tidak bisa menambahkan lomba."],
    ["repost_storage_unavailable", 503, "Unggahan berkas sedang tidak tersedia. Coba lagi nanti."],
    ["repost_not_found", 404, "Repost tidak ditemukan."],
    ["repost_claimed", 409, "Repost ini sudah diklaim penyelenggara."],
    ["operator_actor_not_found", 403, "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan."],
    [
      "operator_actor_not_platform_ops",
      403,
      "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    ],
    ["operator_actor_suspended", 403, "Akun Anda sedang ditangguhkan oleh tim Lombakita."],
    ["session_user_mismatch", 409, SESSION_MISMATCH_MESSAGE],
  ];

  it.each(COPY_OF_CODE)("writes %s as its own Indonesian sentence", async (code, status, copy) => {
    const refusal = await toRefusal(refusalResponse(status, code), "fallback", undefined, "id");

    expect(refusal.message).toBe(copy);
  });

  it("falls back to the server's own sentence for a code with no copy of its own", async () => {
    const refusal = await toRefusal(
      refusalResponse(400, "repost_invalid_value"),
      "fallback",
      undefined,
      "id",
    );

    expect(refusal.message).toBe("server text");
  });

  it("ignores a Retry-After that is missing, zero or not a number", async () => {
    const headerSets: Record<string, string>[] = [
      {},
      { "Retry-After": "0" },
      { "Retry-After": "soon" },
    ];
    for (const header of headerSets) {
      const refusal = await toRefusal(
        refusalResponse(429, "repost_reading_rate_limited", header),
        "fallback",
        undefined,
        "id",
      );

      expect(refusal.message).toBe("Pembacaan postingan sudah terlalu sering. Coba lagi nanti.");
    }
  });
});

describe("the five source fields under a claim", () => {
  it("shows the five fields read-only with the claim line when locked", () => {
    renderPosterForm({
      status: "published",
      areSourceFieldsLocked: true,
      values: { ...LOCKED_SOURCE_VALUES },
    });

    expect(screen.getByText(SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE)).toBeTruthy();
    expect(sourceFieldValues()).toEqual(EXPECTED_LOCKED_SOURCE_DISPLAY);
    for (const label of Object.keys(EXPECTED_LOCKED_SOURCE_DISPLAY)) {
      const field = screen.getByLabelText(new RegExp(`^${label} `)) as HTMLInputElement;
      expect(field.disabled, label).toBe(true);
    }
  });

  it("keeps the five fields editable and shows no claim line when open", () => {
    renderPosterForm({ status: "published", values: { ...LOCKED_SOURCE_VALUES } });

    expect(screen.queryByText(SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE)).toBeNull();
    const account = screen.getByLabelText(
      labelWithMarker("Akun sumber", "wajib"),
    ) as HTMLInputElement;
    expect(account.disabled).toBe(false);
  });
});

describe("using what the reading found", () => {
  it("shows the proposal in a panel and changes nothing until Pakai is pressed", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());
    const panel = await readingPanel();

    expect(within(panel).getByText("Lomba Esai Nasional")).toBeTruthy();
    expect(within(panel).getByText("Himpunan Mahasiswa")).toBeTruthy();
    expect(lombaTitleInput().value).toBe("");
  });

  it("fills the form from the checked rows, shows the toast and sends no save request", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();
    fireEvent.click(readButton());
    const panel = await readingPanel();
    fireEvent.click(within(panel).getByRole("checkbox", { name: "Nama penyelenggara" }));

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(
      await screen.findByText("Isian dari postingan dipakai. Periksa lalu simpan."),
    ).toBeTruthy();
    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    const organizer = screen.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional"));
    expect((organizer as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
    expect(requestedUrls()).toEqual([`${API_PATH}/repost-1/reading`]);
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("follows the title rule for the first cabang when the title row is used", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ proposal: { title: "Lomba Esai Nasional" } })),
    });
    renderSavedStaffForm({ categories: [emptyRepostCabang(), emptyRepostCabang()] });
    fireEvent.click(readButton());
    const panel = await readingPanel();

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    const cabangTitle = within(categoryCards()[0]!).getByLabelText(
      labelWithMarker("Nama cabang", "wajib"),
    ) as HTMLInputElement;
    expect(cabangTitle.value).toBe("Lomba Esai Nasional");
  });

  it("leaves a typed first cabang title alone when the title row is used", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ proposal: { title: "Lomba Esai Nasional" } })),
    });
    renderSavedStaffForm({ categories: [emptyRepostCabang(), emptyRepostCabang()] });
    const cabangTitle = () =>
      within(categoryCards()[0]!).getByLabelText(
        labelWithMarker("Nama cabang", "wajib"),
      ) as HTMLInputElement;
    fireEvent.change(cabangTitle(), { target: { value: "Esai remaja" } });
    fireEvent.click(readButton());
    const panel = await readingPanel();

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    expect(cabangTitle().value).toBe("Esai remaja");
  });

  it("keeps the name of a proposed only cabang when the Judul row is not used, and follows the Judul when it is", async () => {
    const cabang = {
      title: "Lomba Esai Nasional",
      registrationEnd: { date: "2027-01-10", time: "23:59" },
      submissionDeadline: null,
      audience: [],
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
    };
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(
          200,
          readingResultOf({ proposal: { title: "Lomba Esai Nasional", categories: [cabang] } }),
        ),
    });
    renderSavedStaffForm({ title: "Lomba Esai Pelajar" });
    fireEvent.click(readButton());
    const keepingPanel = await readingPanel();

    fireEvent.click(within(keepingPanel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Pelajar");
    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Remaja" } });
    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");

    cleanup();
    renderSavedStaffForm({ title: "Lomba Esai Pelajar" });
    fireEvent.click(readButton());
    const followingPanel = await readingPanel();
    fireEvent.click(within(followingPanel).getByRole("checkbox", { name: "Judul" }));

    fireEvent.click(within(followingPanel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Remaja" } });
    expect(onlyCabangNameField().value).toBe("Lomba Esai Remaja");
  });

  it("replaces the cabang with the proposed ones only when that row is checked", async () => {
    const cabang = {
      title: "Esai tim",
      registrationEnd: { date: "2027-01-10", time: "23:59" },
      submissionDeadline: null,
      audience: [],
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
    };
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(
          200,
          readingResultOf({
            proposal: { categories: [cabang, { ...cabang, title: "Esai individu" }] },
          }),
        ),
    });
    renderSavedStaffForm();
    fireEvent.click(readButton());
    const panel = await readingPanel();

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    const titles = screen
      .getAllByLabelText(labelWithMarker("Nama cabang", "wajib"))
      .map((input) => (input as HTMLInputElement).value);
    expect(titles).toEqual(["Esai tim", "Esai individu"]);
  });

  it("keeps a value already in the form unless its row is checked", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm({ title: "Judul yang sudah diketik" });
    fireEvent.click(readButton());
    const panel = await readingPanel();
    expect(within(panel).getByText("Mengganti isian sekarang")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Judul yang sudah diketik");
    const organizer = screen.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional"));
    expect((organizer as HTMLInputElement).value).toBe("Himpunan Mahasiswa");
  });

  it("keeps a value typed after the panel opened, even when its row started checked", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();
    fireEvent.click(readButton());
    const panel = await readingPanel();
    const organizerRow = within(panel).getByRole("checkbox", { name: "Nama penyelenggara" });
    expect((organizerRow as HTMLInputElement).checked).toBe(true);

    fireEvent.change(organizerNameInput(), { target: { value: "Diketik setelah panel terbuka" } });

    expect((organizerRow as HTMLInputElement).checked).toBe(false);
    expect(within(panel).getByText("Mengganti isian sekarang")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(organizerNameInput().value).toBe("Diketik setelah panel terbuka");
    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
  });

  it("still applies a row the editor ticked after its field was filled", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();
    fireEvent.click(readButton());
    const panel = await readingPanel();
    fireEvent.change(organizerNameInput(), { target: { value: "Diketik setelah panel terbuka" } });

    fireEvent.click(within(panel).getByRole("checkbox", { name: "Nama penyelenggara" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(organizerNameInput().value).toBe("Himpunan Mahasiswa");
  });

  it("closes the panel without changing the form when Abaikan is pressed, and puts focus back on the button", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();
    fireEvent.click(readButton());
    const panel = await readingPanel();

    fireEvent.click(within(panel).getByRole("button", { name: "Abaikan" }));

    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
    expect(lombaTitleInput().value).toBe("");
    expect(document.activeElement).toBe(readButton());
    expect(requestedUrls()).toEqual([`${API_PATH}/repost-1/reading`]);
  });

  it("puts focus back on the button when Abaikan is pressed as soon as the panel appears", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm();
    let isAbaikanPressed = false;
    // A mutation is reported before React runs the passive effects of the commit that made it, so
    // this presses the button at the earliest moment a reader could.
    const appearance = new MutationObserver(() => {
      const abaikan = screen.queryByRole("button", { name: "Abaikan" });
      if (abaikan === null) return;
      appearance.disconnect();
      isAbaikanPressed = true;
      abaikan.click();
    });
    appearance.observe(document.body, { childList: true, subtree: true });

    fireEvent.click(readButton());
    await waitFor(() => expect(isAbaikanPressed).toBe(true)).finally(() => appearance.disconnect());

    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
    expect(document.activeElement).toBe(readButton());
  });

  it("does not offer an organiser name the poster's form has locked", async () => {
    answerByUrl({
      "/api/v1/reposts/repost-1/reading": () => jsonResponse(200, readingResultOf()),
    });
    renderPosterForm({
      status: "draft",
      poster: posterOf({ lockedOrganizerName: "Himpunan Mahasiswa Informatika" }),
    });
    fireEvent.click(readButton());
    const panel = await readingPanel();

    expect(within(panel).queryByRole("checkbox", { name: "Nama penyelenggara" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));
    expect(organizerNameInput().value).toBe("Himpunan Mahasiswa Informatika");
  });

  it("leaves the five fields out of the reading proposal when locked", async () => {
    answerByUrl({
      "/api/v1/reposts/repost-1/reading": () =>
        jsonResponse(
          200,
          readingResultOf({
            proposal: {
              title: "Lomba Esai Nasional",
              organizerWebsiteUrl: "https://baru.example",
              originalPostUrl: "https://instagram.com/p/baru",
              sourcePlatform: "tiktok",
              sourceAccount: "@akunbaru",
            },
          }),
        ),
    });
    renderPosterForm({
      status: "published",
      areSourceFieldsLocked: true,
      values: { title: "", ...LOCKED_SOURCE_VALUES },
    });
    fireEvent.click(readButton());
    const panel = await readingPanel();

    for (const name of [
      "Situs penyelenggara",
      "Tautan postingan asli",
      "Platform",
      "Akun sumber",
    ]) {
      expect(within(panel).queryByRole("checkbox", { name }), name).toBeNull();
    }
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    expect(sourceFieldValues()).toEqual(EXPECTED_LOCKED_SOURCE_DISPLAY);
  });

  it("names a left-out image by the number the form shows it under", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ leftOutImagePositions: [1] })),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());
    const panel = await readingPanel();

    expect(
      within(panel).getByText("Gambar ke-2 tidak dibaca karena ukurannya terlalu besar."),
    ).toBeTruthy();
  });

  it("opens no panel and says nothing could be taken when the proposal is empty", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf({ proposal: {} })),
    });
    renderSavedStaffForm();

    fireEvent.click(readButton());

    expect(
      await screen.findByText(
        "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
  });
});

describe("the repost cabang card next to the hosted one", () => {
  it("keeps the repost cabang card as it was, with arrows for the order on the tab row", () => {
    renderFormWithTwoCabang();
    const card = within(categoryCards()[0]!);
    const tabRow = within(screen.getByRole("tablist", { name: "Cabang lomba" }).parentElement!);

    fireEvent.click(card.getByRole("radio", { name: /Berbayar/ }));

    expect(card.queryByRole("button", { name: /^Geser cabang/ })).toBeNull();
    expect({
      moveEarlier: tabRow.queryByRole("button", { name: "Geser cabang ke kiri" }) !== null,
      moveLater: tabRow.queryByRole("button", { name: "Geser cabang ke kanan" }) !== null,
      moveWords: card.queryByRole("button", { name: /Naik|Turun/ }),
      feeBasis: card.queryByRole("combobox", { name: /^Biaya dihitung/ }) !== null,
      prizeTotal: card.queryByLabelText(/^Total hadiah \(rupiah\)/) !== null,
      prizeFirst: card.queryByLabelText(/^Hadiah juara 1 \(rupiah\)/) !== null,
      feeChoices: card.getAllByRole("radio").map((choice) => choice.textContent),
      minimumEntries: card.queryByLabelText(/^Minimum peserta/),
    }).toEqual({
      moveEarlier: true,
      moveLater: true,
      moveWords: null,
      feeBasis: true,
      prizeTotal: true,
      prizeFirst: true,
      feeChoices: ["Gratis", "Berbayar", "Tidak disebutkan"],
      minimumEntries: null,
    });
  });
});

describe("a repost with one cabang", () => {
  it("shows the Nama cabang field for one cabang, filled with the Judul", () => {
    renderForm({ title: "Lomba Desain Poster" });

    const card = within(categoryCards()[0]!);
    expect(categoryCards()[0]!.getAttribute("aria-label")).toBe("Detail lomba");
    const name = card.getByLabelText(labelWithMarker("Nama cabang", "wajib")) as HTMLInputElement;
    expect(name.value).toBe("Lomba Desain Poster");
    expect(card.getByLabelText(/^Deskripsi cabang/)).toBeTruthy();
    expect(screen.queryByText("Jadwal cabang")).toBeNull();
    expect(screen.queryByText(CABANG_DATE_HELP)).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("keeps the cabang headings once there are two", () => {
    renderFormWithTwoCabang({ title: "Lomba Desain Poster" });

    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Cabang 1" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Cabang 2" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cabang 1" })).toBeTruthy();
    expect(screen.getByText(CABANG_DATE_HELP)).toBeTruthy();
  });

  it("saves the typed cabang name", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ repost: { id: "repost-1" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    renderFormWithTwoCabang({ title: "Lomba Desain Poster Nasional" });
    const firstTitle = within(categoryCards()[0]!).getByLabelText(
      labelWithMarker("Nama cabang", "wajib"),
    );
    fireEvent.change(firstTitle, { target: { value: "Poster remaja" } });
    fireEvent.click(screen.getByRole("tab", { name: "Cabang 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus cabang" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.categories).toHaveLength(1);
    expect(body.categories[0].title).toBe("Poster remaja");
  });
});

const storedRepostWithOneCabang = (cabangTitle: string, repostTitle: string): RepostEditDetail => {
  const repost = {
    title: repostTitle,
    description: "",
    organizerDisplayName: null,
    organizerWebsiteUrl: null,
    originalPostUrl: null,
    sourcePlatform: null,
    sourcePlatformOther: null,
    sourceAccount: null,
    sourceTakenOn: null,
    registrationUrl: null,
    guidebookUrl: null,
    registrationStartAt: null,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    awardingAt: null,
    location: null,
    locationCity: null,
  } as unknown as RepostRow;
  const cabang: RepostCabangInput = {
    title: cabangTitle,
    registrationEnd: null,
    submissionDeadline: null,
    audience: [],
    mode: null,
    minTeamSize: null,
    maxTeamSize: null,
    feeState: null,
    feeBasis: null,
    feeWaves: [],
    prizeTotalAmount: null,
    prizeFirstAmount: null,
    topics: [],
    description: null,
    audienceNotStated: false,
    topicsNotStated: false,
  };
  return { repost, categories: [cabang], contacts: [], images: [] };
};

const lombaTitleField = () =>
  screen.getByLabelText(labelWithMarker("Judul", "wajib")) as HTMLInputElement;

const onlyCabangNameField = () =>
  within(categoryCards()[0]!).getByLabelText(
    labelWithMarker("Nama cabang", "wajib"),
  ) as HTMLInputElement;

const answerEverySaveWithOk = () => {
  fetchMock.mockImplementation(async () => okResponse());
};

describe("the name of the only cabang", () => {
  it("a stored cabang named as its Judul follows a renamed Judul, and a stored cabang with its own name keeps it", async () => {
    answerEverySaveWithOk();
    const followingDetail = storedRepostWithOneCabang(
      " lomba  esai NASIONAL ",
      "Lomba Esai Nasional",
    );
    renderForm(toRepostFormValues(followingDetail));

    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai Internasional" } });

    expect(onlyCabangNameField().value).toBe("Lomba Esai Internasional");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const followingBody = bodyOf(0).categories as Array<{ title: string }>;
    expect(followingBody[0]!.title).toBe("Lomba Esai Internasional");

    cleanup();
    fetchMock.mockClear();
    const ownNameDetail = storedRepostWithOneCabang("Esai Pelajar", "Lomba Esai Nasional");
    renderForm(toRepostFormValues(ownNameDetail));

    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai Internasional" } });

    expect(onlyCabangNameField().value).toBe("Esai Pelajar");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const ownNameBody = bodyOf(0).categories as Array<{ title: string }>;
    expect(ownNameBody[0]!.title).toBe("Esai Pelajar");
  });

  it("a new form's cabang name follows the Judul until it is typed", async () => {
    answerEverySaveWithOk();
    renderForm();

    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai Nasional" } });
    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");
    fireEvent.change(onlyCabangNameField(), { target: { value: "Esai Pelajar" } });
    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai" } });

    expect(onlyCabangNameField().value).toBe("Esai Pelajar");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = bodyOf(0).categories as Array<{ title: string }>;
    expect(body[0]!.title).toBe("Esai Pelajar");
  });
});

describe("the Tidak disebut chips of a cabang", () => {
  const notStatedChips = () => screen.getAllByRole("checkbox", { name: "Tidak disebut" });

  it("ticks Tidak disebut under Audiens and under Topik, which empties each list and is unticked by a pick", async () => {
    answerEverySaveWithOk();
    renderForm({ title: "Lomba Desain Poster" });
    const card = within(categoryCards()[0]!);
    const [audienceChip, topicChip] = notStatedChips() as HTMLInputElement[];
    expect(notStatedChips()).toHaveLength(2);
    const mahasiswa = card.getByRole("checkbox", { name: "Mahasiswa" }) as HTMLInputElement;
    const debat = () => card.getByRole("option", { name: "Debat", hidden: true });

    fireEvent.click(mahasiswa);
    fireEvent.click(audienceChip!);
    expect(mahasiswa.checked).toBe(false);
    expect(audienceChip!.checked).toBe(true);
    fireEvent.click(mahasiswa);
    expect(audienceChip!.checked).toBe(false);

    fireEvent.click(debat());
    expect(debat().getAttribute("aria-selected")).toBe("true");
    fireEvent.click(topicChip!);
    expect(debat().getAttribute("aria-selected")).toBe("false");
    expect(topicChip!.checked).toBe(true);
    fireEvent.click(debat());
    expect(topicChip!.checked).toBe(false);

    fireEvent.click(mahasiswa);
    fireEvent.click(debat());
    fireEvent.click(audienceChip!);
    fireEvent.click(topicChip!);
    expect(audienceChip!.checked).toBe(true);
    expect(topicChip!.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [ticked] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(ticked).toMatchObject({
      audience: [],
      topics: [],
      audienceNotStated: true,
      topicsNotStated: true,
    });

    cleanup();
    fetchMock.mockClear();
    renderForm({ title: "Lomba Desain Poster" });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [fresh] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(fresh).toMatchObject({ audienceNotStated: false, topicsNotStated: false });
  });

  it("puts the Topik Tidak disebut chip in a group named Topik, with no aria-invalid", () => {
    renderForm({ title: "Lomba Desain Poster" });

    const group = within(categoryCards()[0]!).getByRole("group", { name: /^Topik/ });

    expect(within(group).getByRole("checkbox", { name: "Tidak disebut" })).toBeTruthy();
    expect(group.hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("the Penganugerahan date", () => {
  it("shows the Penganugerahan date after Pengumuman hasil and sends it", async () => {
    answerEverySaveWithOk();
    renderForm({ title: "Lomba Desain Poster" });
    const resultField = screen.getByLabelText(labelWithMarker("Pengumuman hasil", "opsional"));
    const awardField = screen.getByLabelText(
      labelWithMarker("Penganugerahan", "opsional"),
    ) as HTMLInputElement;
    expect(resultField.compareDocumentPosition(awardField)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0).awardingDate).toBeNull();

    fireEvent.change(awardField, { target: { value: "2027-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(bodyOf(1).awardingDate).toBe("2027-03-01");
  });
});

describe("a publish the server refuses as incomplete", () => {
  const INCOMPLETE_PUBLISH_BODY = {
    error: {
      code: "repost_publish_incomplete",
      message: "Lengkapi isian yang wajib diisi.",
      details: { fields: ["sourceAccount", "categories.0.title"] },
    },
  };

  it("marks each field a refused publish names, shows the banner and moves focus to the first", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/publish")
        ? new Response(JSON.stringify(INCOMPLETE_PUBLISH_BODY), {
            status: 400,
            headers: { "content-type": "application/json" },
          })
        : okResponse(),
    );
    renderPosterForm({
      status: "draft",
      values: {
        categories: [
          { ...emptyRepostCabang(""), titleEdited: true },
          emptyRepostCabang("Cabang Rencana Bisnis"),
        ],
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Lengkapi isian yang wajib diisi: Akun sumber dan Cabang 1 · Nama cabang.",
        ),
      ).toBeTruthy();
      for (const messageId of ["repost-sourceAccount-error", "repost-categories-0-title-error"]) {
        expect(document.getElementById(messageId)?.textContent).toBe("Wajib diisi.");
      }
      for (const inputId of ["repost-sourceAccount", "repost-categories-0-title"]) {
        expect(document.getElementById(inputId)?.getAttribute("aria-invalid")).toBe("true");
      }
      expect(document.activeElement).toBe(document.getElementById("repost-sourceAccount"));
    });
    expect(routerPush).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [patchUrl, patchInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(patchUrl).toBe("/api/v1/reposts/repost-1");
    expect(patchInit.method).toBe("PATCH");
    const [publishUrl, publishInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(publishUrl).toBe("/api/v1/reposts/repost-1/publish");
    expect(publishInit.method).toBe("POST");
  });

  const refusePublishNaming = (fields: string[]) => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/publish")
        ? new Response(
            JSON.stringify({
              error: {
                code: "repost_publish_incomplete",
                message: "Lengkapi isian yang wajib diisi.",
                details: { fields },
              },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          )
        : okResponse(),
    );
  };

  const pressTayangkan = () => fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));

  const lastScrolledElement = (): unknown => {
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "center" });
    return scrollIntoView.mock.contexts.at(-1);
  };

  it("names Platform first and focuses it when the server names Platform and Judul", async () => {
    refusePublishNaming(["sourcePlatform", "title"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Platform dan Judul."),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("repost-sourcePlatform")),
    );
  });

  it("names Akun sumber first and focuses it when the server names it before the post link", async () => {
    refusePublishNaming(["sourceAccount", "originalPostUrl"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText(
        "Lengkapi isian yang wajib diisi: Akun sumber dan Tautan postingan asli.",
      ),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("repost-sourceAccount")),
    );
  });

  it("clears the Nama cabang error when typing the Judul fills it, and keeps the error of a typed name", async () => {
    refusePublishNaming(["title", "categories.0.title"]);
    renderPosterForm({ status: "draft" });
    pressTayangkan();
    await waitFor(() => expect(onlyCabangNameField().getAttribute("aria-invalid")).toBe("true"));

    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai Nasional" } });

    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");
    expect(onlyCabangNameField().hasAttribute("aria-invalid")).toBe(false);
    expect(document.getElementById("repost-categories-0-title-error")).toBeNull();

    cleanup();
    renderPosterForm({
      status: "draft",
      values: { categories: [{ ...emptyRepostCabang(""), titleEdited: true }] },
    });
    pressTayangkan();
    await waitFor(() => expect(onlyCabangNameField().getAttribute("aria-invalid")).toBe("true"));

    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai Nasional" } });

    expect(onlyCabangNameField().getAttribute("aria-invalid")).toBe("true");
  });

  it("focuses the first Audiens chip and scrolls to the chips when Audiens is missing first", async () => {
    refusePublishNaming(["categories.0.audience", "categories.0.topics"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Audiens dan Topik."),
    ).toBeTruthy();
    const group = document.querySelector(
      '[aria-labelledby="repost-categories-0-audience-label"]',
    ) as HTMLElement;
    expect(group.getAttribute("aria-invalid")).toBe("true");
    const firstChip = group.querySelector('input[type="checkbox"]');
    await waitFor(() => expect(document.activeElement).toBe(firstChip));
    expect(lastScrolledElement()).toBe(group);
  });

  it("focuses the fee choice when Biaya pendaftaran is missing", async () => {
    refusePublishNaming(["categories.0.feeState"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Biaya pendaftaran."),
    ).toBeTruthy();
    const group = document.querySelector(
      '[role="radiogroup"][aria-labelledby="repost-categories-0-feeState-label"]',
    ) as HTMLElement;
    expect(group.getAttribute("aria-invalid")).toBe("true");
    const firstRadio = group.querySelector('[role="radio"]');
    await waitFor(() => expect(document.activeElement).toBe(firstRadio));
  });

  it("focuses inside the fee waves when Gelombang biaya is missing", async () => {
    refusePublishNaming(["categories.0.feeWaves"]);
    renderPosterForm({
      status: "draft",
      values: {
        categories: [{ ...emptyRepostCabang("Lomba Desain Poster"), feeState: "stated" }],
      },
    });

    pressTayangkan();

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Gelombang biaya."),
    ).toBeTruthy();
    const label = document.getElementById("repost-categories-0-feeWaves-label");
    const wavesGroup = label?.closest("[aria-invalid]");
    expect(wavesGroup?.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Tambah gelombang" })),
    );
  });

  it("moves the cursor once the marks are on the page, however early a frame comes", async () => {
    const frameAtOnce = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    try {
      refusePublishNaming(["categories.0.audience", "categories.0.topics"]);
      renderPosterForm({ status: "draft" });

      pressTayangkan();

      expect(
        await screen.findByText("Lengkapi isian yang wajib diisi: Audiens dan Topik."),
      ).toBeTruthy();
      const group = document.querySelector(
        '[aria-labelledby="repost-categories-0-audience-label"]',
      ) as HTMLElement;
      const firstChip = group.querySelector('input[type="checkbox"]');
      await waitFor(() => expect(document.activeElement).toBe(firstChip));
    } finally {
      frameAtOnce.mockRestore();
    }
  });
});

describe("the help texts of the repost form's fields", () => {
  it.each([
    "Untuk WhatsApp, isi nama grup atau saluran, bukan nomor pribadi.",
    "Tempel keterangan dari postingan di sini. Teks ini tidak disimpan di listing.",
    CABANG_DATE_HELP,
  ])("keeps %j in an info bubble beside its label, not as a paragraph", (helpText) => {
    renderFormWithTwoCabang();

    const help = screen.getByText(helpText);
    expect(help.closest(".info-hint")).not.toBeNull();
    expect(help.closest(".form-help")).toBeNull();
  });

  it("names the bubble of a field as the description of its input", () => {
    renderForm();

    const input = screen.getByLabelText(/Akun sumber/);
    const bubble = screen.getByText(
      "Untuk WhatsApp, isi nama grup atau saluran, bukan nomor pribadi.",
    );
    expect(input.getAttribute("aria-describedby")).toBe(bubble.id);
  });
});

const CREATED_ID = "repost-1";
const EDIT_ADDRESS = `/admin/reposts/${CREATED_ID}`;
const NOTHING_TO_SAVE = "Belum ada isian yang bisa disimpan.";
const CHOOSER_BACK = { href: "/tambah-lomba", label: "Kembali ke Tambah lomba" };

const createdResponse = () => jsonResponse(201, { repost: { id: CREATED_ID } });

const linkExistsResponse = () =>
  jsonResponse(409, {
    error: {
      code: "repost_link_exists",
      message: "x",
      details: { listingPath: "/competitions/info-lomba/lomba-ada" },
    },
  });

const renderStaffForm = (options: {
  status: RepostFormStatus;
  values?: Partial<RepostFormValues>;
  back?: { href: string; label: string };
}) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          heading={options.status === "new" ? "Repost baru" : "Lomba Esai"}
          competitionId={options.status === "new" ? null : CREATED_ID}
          status={options.status}
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, ...options.values }}
          apiBasePath={API_PATH}
          listHref="/admin/reposts"
          editHrefBase="/admin/reposts"
          back={options.back}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const imageInput = () => document.getElementById("repost-image-input") as HTMLInputElement;

const pngFile = () => new File([new Uint8Array(10)], "poster.png", { type: "image/png" });

describe("a new form creates its draft when it is first needed", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
  });

  it("saves nothing from an empty form, for Simpan and for Tayangkan", async () => {
    renderForm({ sourceTakenOn: "2026-12-16" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(await screen.findByText(NOTHING_TO_SAVE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));

    await waitFor(() => expect(screen.getAllByText(NOTHING_TO_SAVE)).toHaveLength(2));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Hapus Draf" })).toBeNull();
  });

  it("offers Tayangkan on a new form and publishes the draft it has just created", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/publish`]: () => okResponse(),
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/admin/reposts"));
    expect(requestedUrls()).toEqual([API_PATH, `${API_PATH}/${CREATED_ID}/publish`]);
    expect(bodyOf(0).title).toBe("Lomba Desain Poster Nasional");
  });

  it("keeps the draft of a refused publish, so the next Simpan changes it and creates no second one", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/publish`]: () =>
        jsonResponse(400, {
          error: {
            code: "repost_publish_incomplete",
            message: "Lengkapi isian yang wajib diisi.",
            details: { fields: ["sourceAccount"] },
          },
        }),
      [`${API_PATH}/${CREATED_ID}`]: () => okResponse(),
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));
    expect(await screen.findByText("Lengkapi isian yang wajib diisi: Akun sumber.")).toBeTruthy();
    expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS);
    expect(screen.getByRole("button", { name: "Hapus Draf" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    expect(routerReplace).not.toHaveBeenCalled();
    expect(requestedUrls()).toEqual([
      API_PATH,
      `${API_PATH}/${CREATED_ID}/publish`,
      `${API_PATH}/${CREATED_ID}`,
    ]);
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({ method: "PATCH" });
  });

  it("creates the draft before the first reading and files the reading under it", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderForm({ title: "Lomba Esai Nasional", sourceTakenOn: "2026-12-16" });

    fireEvent.click(readButton());

    await readingPanel();
    expect(requestedUrls()).toEqual([API_PATH, `${API_PATH}/${CREATED_ID}/reading`]);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST" });
    expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS);
    expect(routerReplace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Hapus Draf" })).toBeTruthy();
  });

  it("lets Isian AI start before a Judul and keeps the page titled Repost baru", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderForm({ sourceTakenOn: "2026-12-16" });

    fireEvent.click(readButton());

    await readingPanel();
    expect(requestedUrls()).toEqual([API_PATH, `${API_PATH}/${CREATED_ID}/reading`]);
    expect(bodyOf(0).title).toBe("");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Repost baru");
  });

  it("refuses Simpan and Tayangkan without a Judul and sends nothing", () => {
    renderForm({ sourceAccount: "@panitia" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));

    expect(screen.getAllByText("Judul wajib diisi.").length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes the unnamed draft a reading made when the form is left without a Judul", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
      [`${API_PATH}/${CREATED_ID}`]: () => new Response(null, { status: 204 }),
    });
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.click(readButton());
    await readingPanel();

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buang perubahan" }),
    );

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith(CHOOSER_BACK.href));
    const deleteCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === `${API_PATH}/${CREATED_ID}`,
    ) as [string, RequestInit];
    expect(deleteCall[1].method).toBe("DELETE");
  });

  it("shows the saved Judul as the page title once Simpan stored the new draft", async () => {
    answerByUrl({ [API_PATH]: createdResponse });
    renderForm({ title: "Lomba Esai Nasional" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Repost baru");

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Lomba Esai Nasional");
  });

  it("asks for no reading when the draft is refused, and shows why on the form", async () => {
    answerByUrl({ [API_PATH]: linkExistsResponse });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(readButton());

    expect(await screen.findByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
    expect(requestedUrls()).toEqual([API_PATH]);
    expect(replaceState).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Hapus Draf" })).toBeNull();
  });

  it("creates the draft before the first image and attaches the image to it", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/image-upload-url`]: () =>
        jsonResponse(200, { uploadUrl: UPLOAD_URL, fileKey: "key-1" }),
      [UPLOAD_URL]: () => new Response(null, { status: 200 }),
      [`${API_PATH}/${CREATED_ID}/images`]: () =>
        jsonResponse(201, { image: { id: "image-1", previewUrl: null } }),
    });
    renderForm({ title: "Lomba Esai Nasional", sourceTakenOn: "2026-12-16" });
    expect(screen.queryByText(/setelah draf pertama tersimpan/)).toBeNull();

    fireEvent.change(imageInput(), { target: { files: [pngFile()] } });

    expect(await screen.findByText("1 dari 10 gambar")).toBeTruthy();
    expect(requestedUrls()).toEqual([
      API_PATH,
      `${API_PATH}/${CREATED_ID}/image-upload-url`,
      UPLOAD_URL,
      `${API_PATH}/${CREATED_ID}/images`,
    ]);
    expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS);
  });

  it("uploads no image when the draft is refused", async () => {
    answerByUrl({ [API_PATH]: linkExistsResponse });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.change(imageInput(), { target: { files: [pngFile()] } });

    expect(await screen.findByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
    expect(requestedUrls()).toEqual([API_PATH]);
    expect(screen.getByText("0 dari 10 gambar")).toBeTruthy();
  });

  it("creates one draft when a reading and Simpan are pressed together", async () => {
    let answerCreation!: (response: Response) => void;
    const creation = new Promise<Response>((resolve) => {
      answerCreation = resolve;
    });
    answerByUrl({
      [API_PATH]: () => creation,
      [`${API_PATH}/${CREATED_ID}`]: () => okResponse(),
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(readButton());
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    answerCreation(createdResponse());

    await readingPanel();
    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    expect(requestedUrls().filter((url) => url === API_PATH)).toHaveLength(1);
  });

  const DRAFT_ADDRESS = "/admin/reposts/0b9f6c1e-52a4-4d3b-9c7e-1f2a3b4c5d6e";

  it("loads the draft's own page when a new form comes back under the draft's address", () => {
    window.history.pushState(null, "", DRAFT_ADDRESS);
    try {
      renderForm({ sourceTakenOn: "2026-12-16" });

      expect(routerRefresh).toHaveBeenCalled();
    } finally {
      window.history.pushState(null, "", "/");
    }
  });

  it("reloads nothing for a new form at its own address, or for the form of a draft", () => {
    renderForm({ sourceTakenOn: "2026-12-16" });
    window.history.pushState(null, "", DRAFT_ADDRESS);
    try {
      renderStaffForm({ status: "draft" });

      expect(routerRefresh).not.toHaveBeenCalled();
    } finally {
      window.history.pushState(null, "", "/");
    }
  });

  it("stays on the form after Simpan, so a reading still running is not lost", async () => {
    let answerReading!: (response: Response) => void;
    const reading = new Promise<Response>((resolve) => {
      answerReading = resolve;
    });
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}`]: () => okResponse(),
      [`${API_PATH}/${CREATED_ID}/reading`]: () => reading,
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(readButton());
    await waitFor(() => expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    answerReading(jsonResponse(200, readingResultOf()));

    await readingPanel();
    expect(routerReplace).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("sends what was typed while the draft was being created, when Simpan is pressed", async () => {
    let answerCreation!: (response: Response) => void;
    const creation = new Promise<Response>((resolve) => {
      answerCreation = resolve;
    });
    answerByUrl({
      [API_PATH]: () => creation,
      [`${API_PATH}/${CREATED_ID}`]: () => okResponse(),
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderForm({ title: "Judul awal", sourceTakenOn: "2026-12-16" });

    fireEvent.click(readButton());
    fireEvent.change(screen.getByLabelText(labelWithMarker("Judul", "wajib")), {
      target: { value: "Judul yang diketik belakangan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    answerCreation(createdResponse());

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    const savedCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === `${API_PATH}/${CREATED_ID}`,
    ) as [string, RequestInit];
    expect(savedCall[1].method).toBe("PATCH");
    expect(JSON.parse(String(savedCall[1].body)).title).toBe("Judul yang diketik belakangan");
    expect(requestedUrls().filter((url) => url === API_PATH)).toHaveLength(1);
  });

  it("still lets a poster choose who to post as once the draft exists", async () => {
    answerByUrl({
      "/api/v1/reposts": createdResponse,
      [`/api/v1/reposts/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }) });
    expect(screen.getByRole("combobox", { name: /^Posting sebagai/ })).toBeTruthy();

    fireEvent.click(readButton());

    await readingPanel();
    expect(screen.getByRole("combobox", { name: /^Posting sebagai/ })).toBeTruthy();
  });
});

describe("the back button of the repost form", () => {
  beforeEach(() => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is a plain link to where the form was opened from while a new form is empty", () => {
    renderStaffForm({ status: "new", values: { sourceTakenOn: "2026-12-16" }, back: CHOOSER_BACK });

    const backLink = screen.getByRole("link", { name: CHOOSER_BACK.label });
    expect(backLink.getAttribute("href")).toBe(CHOOSER_BACK.href);
    expect(screen.queryByRole("button", { name: CHOOSER_BACK.label })).toBeNull();
  });

  it("leads to the list when the page names no other place", () => {
    renderStaffForm({ status: "draft", values: { title: "Lomba Esai" } });

    const backLink = screen.getByRole("link", { name: "Kembali ke daftar repost" });
    expect(backLink.getAttribute("href")).toBe("/admin/reposts");
    expect(backLink.getAttribute("data-variant")).toBe("plain");
    expect(backLink.getAttribute("data-size")).toBe("back");
    expect(backLink.textContent).toBe("");
  });

  it("saves a typed new form as a draft and then leaves", async () => {
    answerByUrl({ [API_PATH]: createdResponse });
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith(CHOOSER_BACK.href));
    expect(requestedUrls()).toEqual([API_PATH]);
    expect(bodyOf(0).title).toBe("Lomba Esai Nasional");
    expect(screen.getByText("Repost tersimpan sebagai draf.")).toBeTruthy();
  });

  it("stays on the form when the draft it would keep is refused", async () => {
    answerByUrl({ [API_PATH]: linkExistsResponse });
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));

    expect(await screen.findByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("saves the changes of a draft before leaving to the list", async () => {
    answerByUrl({ [`${API_PATH}/${CREATED_ID}`]: () => okResponse() });
    renderStaffForm({ status: "draft", values: { title: "Lomba Esai" } });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Kembali ke daftar repost" }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/admin/reposts"));
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "PATCH" });
    expect(bodyOf(0).title).toBe("Lomba Esai Nasional");
  });

  it("is a plain link again once a draft's changes are saved", async () => {
    answerByUrl({ [`${API_PATH}/${CREATED_ID}`]: () => okResponse() });
    renderStaffForm({ status: "draft", values: { title: "Lomba Esai" } });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });
    expect(screen.queryByRole("link", { name: "Kembali ke daftar repost" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByRole("link", { name: "Kembali ke daftar repost" })).toBeTruthy();
  });

  it("asks before dropping the changes of a published repost and saves nothing", () => {
    renderStaffForm({ status: "published", values: { title: "Lomba Esai" } });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Kembali ke daftar repost" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText("Keluar tanpa menyimpan?")).toBeTruthy();
    expect(routerPush).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Buang perubahan" }));

    expect(routerPush).toHaveBeenCalledWith("/admin/reposts");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays when the question about a published repost is dismissed", () => {
    renderStaffForm({ status: "published", values: { title: "Lomba Esai" } });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Kembali ke daftar repost" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Tetap di sini" }),
    );

    expect(routerPush).not.toHaveBeenCalled();
  });

  it("asks before dropping a new form that has no Judul, since no draft is kept without one", () => {
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.change(screen.getByLabelText(/^Akun sumber/), { target: { value: "@panitia" } });

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buang perubahan" }),
    );

    expect(routerPush).toHaveBeenCalledWith(CHOOSER_BACK.href);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells the user a Judul is needed to save when the form is left without one", () => {
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.change(screen.getByLabelText(/^Akun sumber/), { target: { value: "@panitia" } });

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));

    const dialog = within(screen.getByRole("alertdialog"));
    expect(
      dialog.getByText(
        "Judul wajib diisi untuk menyimpan. Isian di halaman ini akan hilang jika Anda keluar.",
      ),
    ).toBeTruthy();
  });

  it("keeps the plain unsaved changes sentence when a Judul is there", () => {
    renderStaffForm({ status: "published", values: { title: "Lomba Esai" } });
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Kembali ke daftar repost" }));

    const dialog = within(screen.getByRole("alertdialog"));
    expect(
      dialog.getByText(
        "Perubahan di halaman ini belum tersimpan dan akan hilang jika Anda keluar.",
      ),
    ).toBeTruthy();
  });
});

describe("removing a cabang of a published repost", () => {
  const openSecondCabang = () => fireEvent.click(screen.getByRole("tab", { name: "Cabang 2" }));

  const renderPublishedWithTwoCabang = () =>
    renderStaffForm({
      status: "published",
      values: { title: "Lomba Esai", categories: [emptyRepostCabang(), emptyRepostCabang()] },
    });

  it("asks first and removes the cabang only after the confirmation", () => {
    renderPublishedWithTwoCabang();
    openSecondCabang();

    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));

    const dialog = within(screen.getByRole("alertdialog"));
    expect(
      dialog.getByText("Cabang ini hilang dari halaman publik setelah Anda menekan Simpan."),
    ).toBeTruthy();
    expect(categoryCards()).toHaveLength(2);
    fireEvent.click(dialog.getByRole("button", { name: "Hapus cabang" }));

    expect(categoryCards()).toHaveLength(1);
  });

  it("keeps the cabang when the confirmation is dismissed", () => {
    renderPublishedWithTwoCabang();
    openSecondCabang();

    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Batal" }));

    expect(categoryCards()).toHaveLength(2);
  });

  it("offers no removal of the last cabang", () => {
    renderStaffForm({ status: "published", values: { title: "Lomba Esai" } });

    expect(screen.queryByRole("button", { name: /^Hapus cabang/ })).toBeNull();
  });

  it("asks on a draft too, with what is lost", () => {
    renderStaffForm({
      status: "draft",
      values: { categories: [emptyRepostCabang(), emptyRepostCabang()] },
    });
    openSecondCabang();

    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));

    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText("Semua isian cabang ini ikut terhapus.")).toBeTruthy();
    expect(categoryCards()).toHaveLength(2);
    fireEvent.click(dialog.getByRole("button", { name: "Hapus cabang" }));

    expect(categoryCards()).toHaveLength(1);
  });
});

const DOKUMEN_LOMBA = "Dokumen lomba";
const READER_PART = "Buku panduan dan situs lomba";
const POSTER_HELP_TEXT =
  "Sebanyak-banyaknya 10 gambar JPEG, PNG, atau WebP, masing-masing sampai 8 MB. Gambar pertama menjadi sampul kartu dan gambar pratinjau tautan.";
const DOKUMEN_LOMBA_HELP =
  "Unggah poster, lalu tambahkan buku panduan atau tautan situs lomba bila ada. Hasil bacaan hanya usulan dan baru tersimpan setelah Anda memilih dan menyimpannya.";

const dokumenBox = (): HTMLElement => screen.getByRole("region", { name: DOKUMEN_LOMBA });

const isBefore = (first: Node, second: Node): boolean =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("the Dokumen lomba box", () => {
  it("draws one Dokumen lomba box inside Postingan asli, after the caption", () => {
    renderForm();

    expect(screen.getAllByRole("region", { name: DOKUMEN_LOMBA })).toHaveLength(1);
    const box = dokumenBox();
    expect(box.classList.contains("repost-dokumen-panel")).toBe(true);
    const sourceCard = screen.getByRole("region", { name: "Postingan asli" });
    expect(box.parentElement?.closest("section")).toBe(sourceCard);
    const caption = screen.getByLabelText(/^Keterangan postingan/);
    expect(box.contains(caption)).toBe(false);
    expect(isBefore(caption, box)).toBe(true);
  });

  it("gives the box an h3 title and its two parts h4 headings", () => {
    renderForm();

    const headings = within(dokumenBox()).getAllByRole("heading");

    expect(headings.map((heading) => heading.textContent)).toEqual([
      DOKUMEN_LOMBA,
      "Poster lomba",
      READER_PART,
    ]);
    expect(
      within(dokumenBox()).getByRole("heading", { name: DOKUMEN_LOMBA, level: 3 }),
    ).toBeTruthy();
    expect(
      within(dokumenBox()).getByRole("heading", { name: "Poster lomba", level: 4 }),
    ).toBeTruthy();
    expect(within(dokumenBox()).getByRole("heading", { name: READER_PART, level: 4 })).toBeTruthy();
  });

  it("orders the poster upload, the reader fields and Isian AI inside the box", () => {
    renderForm();
    const box = dokumenBox();

    const posterInput = imageInput();
    const websiteInput = box.querySelector('input[type="url"]');
    const readButton = within(box).getByRole("button", { name: "Isian AI" });

    expect(box.contains(posterInput)).toBe(true);
    expect(websiteInput).not.toBeNull();
    expect(isBefore(posterInput, websiteInput!)).toBe(true);
    expect(isBefore(websiteInput!, readButton)).toBe(true);
    expect(within(box).getByText(POSTER_HELP_TEXT)).toBeTruthy();
  });

  it("keeps the privacy line in the box before Isian AI, and the box last in Postingan asli", () => {
    renderForm();
    const box = dokumenBox();

    const privacyLine = within(box).getByText(/Baca kebijakan privasi/);
    const readButton = within(box).getByRole("button", { name: "Isian AI" });

    expect(isBefore(privacyLine, readButton)).toBe(true);
    expect(screen.getByRole("region", { name: "Postingan asli" }).lastElementChild).toBe(box);
  });

  it("puts the hosted help bubble beside Dokumen lomba", () => {
    renderForm();

    const hint = within(dokumenBox()).getByText(DOKUMEN_LOMBA_HELP);

    const headingRow = hint.closest(".form-label-row");
    expect(headingRow).not.toBeNull();
    expect(
      within(headingRow as HTMLElement).getByRole("heading", { name: DOKUMEN_LOMBA, level: 3 }),
    ).toBeTruthy();
  });

  it("draws no Gambar card", () => {
    renderForm();

    expect(screen.queryByRole("heading", { name: "Gambar" })).toBeNull();
    expect(screen.queryByText(/Post yang disertai gambarnya lebih enak dibaca\./)).toBeNull();
    expect(screen.getAllByText("0 dari 10 gambar")).toHaveLength(1);
  });
});

describe("clearing a date", () => {
  it("empties the optional Acara mulai with its clear button and saves it empty", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderForm({ title: "Lomba Desain Poster Nasional" });
    const eventStartInput = screen.getByLabelText(
      labelWithMarker("Acara mulai", "opsional"),
    ) as HTMLInputElement;
    fireEvent.change(eventStartInput, { target: { value: "2027-03-01" } });
    expect(eventStartInput.value).toBe("2027-03-01");
    const eventStartField = eventStartInput.parentElement as HTMLElement;

    fireEvent.click(within(eventStartField).getByRole("button", { name: "Kosongkan tanggal" }));

    expect(eventStartInput.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect([null, undefined, ""]).toContain(bodyOf(0).eventStartDate);
  });
});

const SOURCES_DIFFER_NOTE = "Perlu dicek: sumber berbeda";
const NOT_STATED_NOTE = "Perlu dicek: tidak disebut di sumber";
const plain = (text: string): string => text.replace(/\s+/g, " ");

const feeDiffersAnswer = () =>
  modelAnswerWith({
    cabang: [
      {
        competition_title: "Cabang Poster",
        fee_state: "stated",
        fee_basis: "per_person",
        fee_waves: [{ amount_idr: 50000, until: DATE_NOT_PRINTED }],
      },
    ],
    readingChecks: ["differ | fee | Cabang Poster | poster: 50000 ; document: 45000"],
  });
const FEE_DIFFERS_SOURCES: ReadingSource[] = ["poster", "caption", "document"];

const startDateDiffersAnswer = () =>
  modelAnswerWith({
    cabang: [{ registration_open: { day: 1, month: 12, year: 2026 } }],
    readingChecks: ["differ | registration_open | | poster: 2026-12-01 ; caption: 2026-11-28"],
  });

const registrationStartInput = () =>
  screen.getByLabelText(
    labelWithMarker(REPOST_FIELD_LABELS.registrationStartDate, "opsional"),
  ) as HTMLInputElement;

const categoriesSection = () =>
  document.querySelector('[aria-labelledby="repost-categories-heading"]') as HTMLElement;

const answerReadingsWith = (results: unknown[]) => {
  const queue = [...results];
  answerByUrl({ [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, queue.shift()) });
};

const readAndOpenPanel = async () => {
  fireEvent.click(readButton());
  return readingPanel();
};

const readAndUse = async () => {
  const panel = await readAndOpenPanel();
  fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));
};

describe("Perlu dicek from a reading", () => {
  it("shows a fee the sources state differently as a Perlu dicek row with each value and no checkbox", async () => {
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm();

    const panel = await readAndOpenPanel();

    expect(
      within(panel).getByText(`${REPOST_CATEGORY_FIELD_LABELS.feeState} · Cabang Poster`),
    ).toBeTruthy();
    const badge = panel.querySelector('.status-badge[data-status="closing"]');
    expect(badge?.textContent).toBe("Perlu dicek");
    expect(within(panel).getByText(plain(`Poster: ${formatRupiah(50000, "IDR")}`))).toBeTruthy();
    expect(within(panel).getByText(plain(`Dokumen: ${formatRupiah(45000, "IDR")}`))).toBeTruthy();
    expect(
      within(panel).queryByRole("checkbox", {
        name: new RegExp(REPOST_CATEGORY_FIELD_LABELS.feeState),
      }),
    ).toBeNull();
    const checkRow = within(panel)
      .getByText(`${REPOST_CATEGORY_FIELD_LABELS.feeState} · Cabang Poster`)
      .closest(".repost-reading-row") as HTMLElement;
    expect(within(checkRow).queryByRole("checkbox")).toBeNull();
  });

  it("after Pakai, the empty fee of that cabang shows Perlu dicek: sumber berbeda until a fee is chosen", async () => {
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm();

    await readAndUse();

    expect(within(categoriesSection()).getAllByText(SOURCES_DIFFER_NOTE)).toHaveLength(1);
    const freeLabel = repostFeeStateOptionsOf(REPOST_FORM_WORDS.id.optionLabels).find(
      (option) => option.value === "free",
    )!.label;
    fireEvent.click(within(categoriesSection()).getByRole("radio", { name: freeLabel }));
    expect(within(categoriesSection()).queryByText(SOURCES_DIFFER_NOTE)).toBeNull();
  });

  it("after Pakai, an empty lomba date shows its note linked to the input, hides it once filled and shows it again when emptied", async () => {
    answerReadingsWith([readingResultFromAnswer(startDateDiffersAnswer(), ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const note = screen.getByText(SOURCES_DIFFER_NOTE);
    expect(registrationStartInput().getAttribute("aria-describedby")).toContain(note.id);
    fireEvent.change(registrationStartInput(), { target: { value: "2026-12-01" } });
    expect(screen.queryByText(SOURCES_DIFFER_NOTE)).toBeNull();
    fireEvent.change(registrationStartInput(), { target: { value: "" } });
    expect(screen.getByText(SOURCES_DIFFER_NOTE)).toBeTruthy();
  });

  it("shows no cabang note when the cabang row was not used", async () => {
    const typedCabang = { ...emptyRepostCabang("Cabang Tersimpan"), titleEdited: true };
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm({ categories: [typedCabang] });

    await readAndUse();

    expect(screen.queryByText(SOURCES_DIFFER_NOTE)).toBeNull();
  });

  it("marks the location in the panel and under Lokasi when no source states it", async () => {
    const answer = modelAnswerWith({ cabang: [{ location_type: "" }] });
    answerReadingsWith([readingResultFromAnswer(answer, ["caption"])]);
    renderSavedStaffForm();

    const panel = await readAndOpenPanel();
    expect(within(panel).getByText(REPOST_FIELD_LABELS.location)).toBeTruthy();
    expect(within(panel).getByText(NOT_STATED_NOTE)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    const note = await screen.findByText(NOT_STATED_NOTE);
    const select = screen.getByRole("combobox", { name: /^Lokasi/ });
    expect(select.getAttribute("aria-describedby")).toContain(note.id);
  });

  it("opens the panel with only Perlu dicek rows and Abaikan when nothing else was read", async () => {
    const answer = modelAnswerWith({
      lomba: { competition_name: "" },
      cabang: [],
      readingChecks: ["qr_only | registration_link | |"],
    });
    answerReadingsWith([readingResultFromAnswer(answer, ["caption"])]);
    renderSavedStaffForm();

    const panel = await readAndOpenPanel();

    expect(within(panel).getByText(REPOST_FIELD_LABELS.registrationUrl)).toBeTruthy();
    expect(
      within(panel).getByText("Hanya ada kode QR. Pindai kodenya lalu isi tautannya."),
    ).toBeTruthy();
    expect(within(panel).queryByText(REPOST_FIELD_LABELS.location)).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Pakai" })).toBeNull();
    expect(within(panel).getByRole("button", { name: "Abaikan" })).toBeTruthy();
    expect(screen.queryByText("Centang setidaknya satu isian untuk memakainya.")).toBeNull();
    expect(screen.queryByText(NOTHING_FOUND_MESSAGE)).toBeNull();
  });

  it("shows no tick hint in a panel with nothing to tick", async () => {
    const answer = modelAnswerWith({
      lomba: { competition_name: "" },
      cabang: [],
      readingChecks: ["qr_only | registration_link | |"],
    });
    answerReadingsWith([readingResultFromAnswer(answer, ["caption"])]);
    renderSavedStaffForm();

    const panel = await readAndOpenPanel();

    expect(
      within(panel).getByText("Hanya ada kode QR. Pindai kodenya lalu isi tautannya."),
    ).toBeTruthy();
    expect(
      within(panel).queryByText(
        "Isian yang sudah terisi tidak dicentang. Centang untuk menggantinya dengan hasil baca.",
      ),
    ).toBeNull();
    expect(within(panel).getByRole("button", { name: "Abaikan" })).toBeTruthy();
  });

  it("shows the tick hint in a panel with a row to tick", async () => {
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm();

    const panel = await readAndOpenPanel();

    expect(
      within(panel).getByText(
        "Isian yang sudah terisi tidak dicentang. Centang untuk menggantinya dengan hasil baca.",
      ),
    ).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Pakai" })).toBeTruthy();
  });

  it("shows the nothing-found notice and no panel when the reading found nothing", async () => {
    const answer = modelAnswerWith({ lomba: { competition_name: "" }, cabang: [] });
    answerReadingsWith([readingResultFromAnswer(answer, ["caption"])]);
    renderSavedStaffForm();

    fireEvent.click(readButton());

    expect(
      await screen.findByText(
        "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: READING_HEADING })).toBeNull();
  });

  it("links the fee note to the fee choices", async () => {
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm();

    await readAndUse();

    const note = within(categoriesSection()).getByText(SOURCES_DIFFER_NOTE);
    expect(note.id).not.toBe("");
    const feeChoices = within(categoriesSection()).getByRole("radiogroup", {
      name: new RegExp(REPOST_CATEGORY_FIELD_LABELS.feeState),
    });
    expect((feeChoices.getAttribute("aria-describedby") ?? "").split(" ")).toContain(note.id);
    const freeLabel = repostFeeStateOptionsOf(REPOST_FORM_WORDS.id.optionLabels).find(
      (option) => option.value === "free",
    )!.label;
    fireEvent.click(within(categoriesSection()).getByRole("radio", { name: freeLabel }));
    expect(within(categoriesSection()).queryByText(SOURCES_DIFFER_NOTE)).toBeNull();
    const idsAfter = (feeChoices.getAttribute("aria-describedby") ?? "").split(" ");
    expect(idsAfter.some((id) => id.endsWith("-check"))).toBe(false);
  });

  it("shows the note of an empty lomba date in the attention colour, and ordinary help as it was", async () => {
    answerReadingsWith([readingResultFromAnswer(startDateDiffersAnswer(), ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const note = screen.getByText(SOURCES_DIFFER_NOTE);
    expect(note.className).toBe("form-help");
    expect(note.getAttribute("data-tone")).toBe("attention");
    const ordinaryHelp = screen.getByText("Dokumen opsional. PDF atau DOCX, maksimal 10 MB.");
    expect(ordinaryHelp.className).toBe("form-help");
    expect(ordinaryHelp.hasAttribute("data-tone")).toBe(false);
  });

  it("shows the note of an empty cabang fee in the attention colour", async () => {
    answerReadingsWith([readingResultFromAnswer(feeDiffersAnswer(), FEE_DIFFERS_SOURCES)]);
    renderSavedStaffForm();

    await readAndUse();

    const note = within(categoriesSection()).getByText(SOURCES_DIFFER_NOTE);
    expect(note.className).toBe("form-help");
    expect(note.getAttribute("data-tone")).toBe("attention");
  });

  it("shows the note of an empty cabang close date in the attention colour", async () => {
    const closeDiffersAnswer = modelAnswerWith({
      cabang: [{ competition_title: "Cabang Poster" }],
      readingChecks: [
        "differ | registration_close | Cabang Poster | poster: 2026-12-10 ; caption: 2026-12-12",
      ],
    });
    answerReadingsWith([readingResultFromAnswer(closeDiffersAnswer, ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const note = within(categoriesSection()).getByText(SOURCES_DIFFER_NOTE);
    expect(note.className).toBe("form-help");
    expect(note.getAttribute("data-tone")).toBe("attention");
  });

  it("shows the note of an empty cabang name in the attention colour", async () => {
    const nameDiffersAnswer = modelAnswerWith({
      cabang: [{ competition_title: "Cabang Poster" }, { competition_title: "Cabang Esai" }],
      readingChecks: [
        "differ | competition_title | Cabang Poster | poster: Cabang Poster ; caption: Lomba Poster",
      ],
    });
    answerReadingsWith([readingResultFromAnswer(nameDiffersAnswer, ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const [firstName, secondName] = within(categoriesSection()).getAllByLabelText(
      labelWithMarker("Nama cabang", "wajib"),
    );
    const noteIdsOf = (field: HTMLElement | undefined): string[] =>
      (field?.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .filter((id) => id.endsWith("-check"));
    const [firstNoteId] = noteIdsOf(firstName);
    const firstNote = document.getElementById(firstNoteId ?? "");
    expect(firstNote?.textContent).toBe(SOURCES_DIFFER_NOTE);
    expect(firstNote?.className).toBe("form-help");
    expect(firstNote?.getAttribute("data-tone")).toBe("attention");
    expect(noteIdsOf(secondName)).toEqual([]);
    expect(within(categoriesSection()).getAllByText(SOURCES_DIFFER_NOTE)).toHaveLength(1);
  });

  it("shows the note of an empty cabang name for one cabang", async () => {
    const nameDiffersAnswer = modelAnswerWith({
      cabang: [{ competition_title: "Cabang Poster" }],
      readingChecks: [
        "differ | competition_title | Cabang Poster | poster: Cabang Poster ; caption: Lomba Poster",
      ],
    });
    answerReadingsWith([readingResultFromAnswer(nameDiffersAnswer, ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const name = within(categoriesSection()).getByLabelText(
      labelWithMarker("Nama cabang", "wajib"),
    );
    const noteIds = (name.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter((id) => id.endsWith("-check"));
    const [noteId] = noteIds;
    const note = document.getElementById(noteId ?? "");
    expect(note?.textContent).toBe(SOURCES_DIFFER_NOTE);
    expect(note?.className).toBe("form-help");
    expect(note?.getAttribute("data-tone")).toBe("attention");
    expect(within(categoriesSection()).getAllByText(SOURCES_DIFFER_NOTE)).toHaveLength(1);
  });

  it("a second Pakai replaces the notes of the first", async () => {
    const secondAnswer = modelAnswerWith({ lomba: { organizer_name: "Himpunan Contoh" } });
    answerReadingsWith([
      readingResultFromAnswer(startDateDiffersAnswer(), ["poster", "caption"]),
      readingResultFromAnswer(secondAnswer, ["caption"]),
    ]);
    renderSavedStaffForm();

    await readAndUse();
    expect(screen.getByText(SOURCES_DIFFER_NOTE)).toBeTruthy();
    await readAndUse();

    expect(screen.queryByText(SOURCES_DIFFER_NOTE)).toBeNull();
    expect(registrationStartInput().value).toBe("");
  });
});

describe("the marks of a worker draft", () => {
  const renderSavedStaffFormWithMarks = (marks: {
    titleMark?: ReactNode;
    reviewPart?: ReactNode;
  }) =>
    render(
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <RepostForm
            heading="Repost tersimpan"
            competitionId="repost-1"
            status="draft"
            initialValues={EMPTY_REPOST_FORM_VALUES}
            apiBasePath={API_PATH}
            listHref="/admin/reposts"
            editHrefBase="/admin/reposts"
            {...marks}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>,
    );

  it("puts the title mark in the heading and the review part before the Judul field", () => {
    renderSavedStaffFormWithMarks({
      titleMark: <span className="status-badge">Dari Instagram</span>,
      reviewPart: <section aria-label="Catatan uji">Isi catatan uji</section>,
    });

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toContain("Repost tersimpan");
    expect(heading.textContent).toContain("Dari Instagram");
    const region = screen.getByRole("region", { name: "Catatan uji" });
    const followsRegion = region.compareDocumentPosition(lombaTitleInput());
    expect(followsRegion & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("draws neither without them", () => {
    renderSavedStaffFormWithMarks({});

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Repost tersimpan");
    expect(screen.queryByRole("region", { name: "Catatan uji" })).toBeNull();
  });
});
