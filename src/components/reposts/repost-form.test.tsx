// @vitest-environment jsdom

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  RepostForm,
  type RepostFormStatus,
  type RepostPoster,
} from "@/components/reposts/repost-form";
import { STALE_CATEGORY_CLOSE_MESSAGE } from "@/components/reposts/repost-categories-section";
import { toRepostFormValues } from "@/components/reposts/repost-edit-form-values";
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
import { MAX_REPOST_CABANG_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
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
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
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
      <LanguageChangeQuestionProvider>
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
      </LanguageChangeQuestionProvider>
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

const actionBarElement = () => document.querySelector<HTMLElement>(".form-action-bar")!;

const actionBar = () => within(actionBarElement());

// One group per cabang. From the second cabang each is a tab panel, and only the open one shows.
const categoryCards = () =>
  screen.getAllByRole("group", { name: /^(Detail lomba|Cabang \d+)$/, hidden: true });

const ADD_CABANG = "Tambah cabang lomba";

const renderFormWithTwoCabang = (values: Partial<RepostFormValues> = {}) =>
  renderForm({ categories: [emptyRepostCabang(), emptyRepostCabang()], ...values });

const STALE_ONLY_CABANG_CLOSE_MESSAGE =
  "Tanggal penutupan pendaftaran sudah lewat. Periksa apakah post ini masih berlaku.";

describe("the required and optional markers", () => {
  it("marks a Lomba field the publish needs as wajib and one it does not need as opsional", () => {
    renderForm();

    expect(screen.getByLabelText(labelWithMarker("Judul", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Akun penyelenggara", "opsional"))).toBeTruthy();
    expect(
      screen.getByLabelText(labelWithMarker("Tautan postingan sumber", "opsional")),
    ).toBeTruthy();
    // A link or how to register will do, so the sign-up link of a cabang carries no marker.
    expect(screen.getByLabelText("Tautan pendaftaran")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Platform (opsional)" })).toBeTruthy();

    expect(screen.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Situs penyelenggara", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText("Cara/ketentuan mendaftar")).toBeTruthy();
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
    expect(rowTitle("Topik").textContent).toBe("Topik");

    expect(card.getByLabelText("Jam penutupan")).toBeTruthy();
    expect(card.getByLabelText("Batas pengumpulan karya")).toBeTruthy();
    expect(rowTitle("Deskripsi cabang").textContent).toBe("Deskripsi cabang");
    expect(card.getByRole("combobox", { name: "Individu atau tim (opsional)" })).toBeTruthy();
    expect(rowTitle("Hadiah").textContent).toBe("Hadiah");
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

  it("lets only the last wave run until the close and adds up to ten waves", () => {
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: /Berbayar/ }));
    const untilClose = () => screen.getAllByText("sampai pendaftaran ditutup");

    expect(untilClose()).toHaveLength(1);
    expect(screen.queryByLabelText(labelWithMarker("Sampai tanggal 1", "wajib"))).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tambah gelombang" }));

    expect(untilClose()).toHaveLength(1);
    expect(screen.getByLabelText(labelWithMarker("Sampai tanggal 1", "wajib"))).toBeTruthy();

    for (let added = 2; added < 10; added += 1) {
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
  const renderFormWithPlace = (location: string) =>
    renderForm({ categories: [{ ...emptyRepostCabang(), location }] });

  it("appears for an offline competition and not for an online one", () => {
    renderFormWithPlace("offline");
    expect(screen.getByLabelText(labelWithMarker("Tempat", "opsional"))).toBeTruthy();
    cleanup();

    renderFormWithPlace("online");
    expect(screen.queryByLabelText(/^Tempat/)).toBeNull();
  });

  it("goes away when the location is changed to online", () => {
    renderFormWithPlace("offline");
    expect(screen.getByLabelText(labelWithMarker("Tempat", "opsional"))).toBeTruthy();

    chooseOption(/^Lokasi/, /Online/);

    expect(screen.queryByLabelText(/^Tempat/)).toBeNull();
  });
});

describe("a WhatsApp source", () => {
  it("makes the original post link optional", () => {
    renderForm({ sourcePlatform: "instagram" });
    expect(
      screen.getByLabelText(labelWithMarker("Tautan postingan sumber", "opsional")),
    ).toBeTruthy();
    expect(screen.queryByText("Siaran WhatsApp tidak punya tautan publik.")).toBeNull();

    chooseOption(/^Platform/, /WhatsApp/);

    expect(
      screen.getByLabelText(labelWithMarker("Tautan postingan sumber", "opsional")),
    ).toBeTruthy();
    expect(screen.getByText("Siaran WhatsApp tidak punya tautan publik.")).toBeTruthy();
  });
});

describe("the descriptions", () => {
  it("holds the cabang description to 2000 characters and draws no Lomba description", () => {
    renderForm();
    const cabang = within(categoryCards()[0]!).getByLabelText(
      /^Deskripsi cabang/,
    ) as HTMLTextAreaElement;

    expect(screen.queryByLabelText(/^Deskripsi lomba/)).toBeNull();
    expect(cabang.maxLength).toBe(MAX_REPOST_CABANG_DESCRIPTION_LENGTH);
    expect(MAX_REPOST_CABANG_DESCRIPTION_LENGTH).toBe(2000);
    // The cabang description and the text on how to register.
    expect(screen.getAllByText("0 / 2000")).toHaveLength(2);
  });

  it("says so when the limit is reached", () => {
    const description = "a".repeat(MAX_REPOST_CABANG_DESCRIPTION_LENGTH);
    renderForm({ categories: [{ ...emptyRepostCabang(), description }] });

    expect(screen.getByText("2000 / 2000")).toBeTruthy();
    expect(screen.getAllByText(/Batas 2000 karakter tercapai\./).length).toBeGreaterThan(0);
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
            message: "Tautan pendaftaran harus berupa alamat web.",
            details: { fields: ["categories.1.registrationUrl"] },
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
      const secondField = within(second!).getByLabelText("Tautan pendaftaran");
      expect(secondField.getAttribute("aria-invalid")).toBe("true");
      const firstField = within(first!).getByLabelText("Tautan pendaftaran");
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
      <LanguageChangeQuestionProvider>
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
      </LanguageChangeQuestionProvider>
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
    fireEvent.click(actionBar().getByRole("button", { name: "Hapus Draf" }));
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
  it("the notice renders on the poster form and on a staff draft", () => {
    renderPosterForm({ poster: posterOf() });
    expect(screen.getByText(REPOST_PUBLIC_NOTICE)).toBeTruthy();
    cleanup();

    renderSavedStaffForm();
    expect(screen.getByText(REPOST_PUBLIC_NOTICE)).toBeTruthy();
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

    const refusal = await toRefusal(response, "Gagal menyimpan.", "id");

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
  unreadGuidebooks: [],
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
    unreadGuidebooks: [],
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
      <LanguageChangeQuestionProvider>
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
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>,
  );

const readButton = () => screen.getByRole("button", { name: READ_BUTTON_NAME });

const openReadingDialog = () => fireEvent.click(readButton());

const readingDialog = () => screen.getByRole("dialog", { name: READ_BUTTON_NAME });

const startReading = () => {
  openReadingDialog();
  fireEvent.click(within(readingDialog()).getByRole("button", { name: "Baca postingan" }));
};

const pdfOfSize = (sizeBytes: number) =>
  new File([new Uint8Array(sizeBytes)], "info-lomba.pdf", { type: "application/pdf" });

const guidebookInput = () =>
  document.getElementById("repost-guidebooks-upload-input") as HTMLInputElement;

const chooseGuidebook = (file: File) =>
  fireEvent.change(guidebookInput(), { target: { files: [file] } });

// The answers of the two calls that upload and attach a guidebook file.
const guidebookAnswers = (repostPath: string) => ({
  [`${repostPath}/guidebook-upload-url`]: () =>
    jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "guidebook/key-1.pdf", expiresAt: "x" }),
  [UPLOAD_URL]: () => new Response(null, { status: 200 }),
  [`${repostPath}/guidebook-files`]: () =>
    jsonResponse(201, {
      file: { id: "file-1", fileName: "info-lomba.pdf", uploadedAt: "2026-12-27T03:00:00.000Z" },
    }),
});

const lombaTitleInput = () =>
  screen.getByLabelText(labelWithMarker("Judul", "wajib")) as HTMLInputElement;

const websiteInput = () =>
  screen.getByLabelText(labelWithMarker("Situs penyelenggara", "opsional")) as HTMLInputElement;

const readingPanel = () => screen.findByRole("region", { name: READING_HEADING });

const LOCKED_SOURCE_VALUES = {
  organizerWebsiteUrl: "https://himpunan.example",
  originalPostUrl: "https://instagram.com/p/abc",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
};

const EXPECTED_LOCKED_SOURCE_DISPLAY = {
  "Situs penyelenggara": "https://himpunan.example",
  "Tautan postingan sumber": "https://instagram.com/p/abc",
  Platform: "Instagram",
  "Akun penyelenggara": "@himpunanuji",
};

// The five fields as the form shows them, read by their label.
const sourceFieldValues = (): Record<string, string> => {
  const labelOf: [string, RegExp][] = [
    ["Situs penyelenggara", labelWithMarker("Situs penyelenggara", "opsional")],
    ["Tautan postingan sumber", labelWithMarker("Tautan postingan sumber", "opsional")],
    ["Platform", labelWithMarker("Platform", "opsional")],
    ["Akun penyelenggara", labelWithMarker("Akun penyelenggara", "opsional")],
  ];
  return Object.fromEntries(
    labelOf.map(([name, label]) => [
      name,
      (screen.getByLabelText(label) as HTMLInputElement).value,
    ]),
  );
};

describe("the groups of the form", () => {
  it("heads the organiser's fields and the source post's fields apart", () => {
    renderForm({ sourcePlatform: "other" });

    const organizer = within(screen.getByRole("region", { name: "Penyelenggara" }));
    const sourcePost = within(screen.getByRole("region", { name: "Postingan sumber" }));

    expect(organizer.getByRole("heading", { level: 3, name: "Penyelenggara" })).toBeTruthy();
    expect(
      organizer.getByLabelText(labelWithMarker("Nama penyelenggara", "opsional")),
    ).toBeTruthy();
    expect(organizer.getByRole("combobox", { name: "Platform: Lainnya (opsional)" })).toBeTruthy();
    expect(organizer.getByLabelText(labelWithMarker("Nama platform", "wajib"))).toBeTruthy();
    expect(
      organizer.getByLabelText(labelWithMarker("Akun penyelenggara", "opsional")),
    ).toBeTruthy();
    expect(
      organizer.getByLabelText(labelWithMarker("Situs penyelenggara", "opsional")),
    ).toBeTruthy();
    expect(sourcePost.getByRole("heading", { level: 3, name: "Postingan sumber" })).toBeTruthy();
    expect(
      sourcePost.getByLabelText(labelWithMarker("Tautan postingan sumber", "opsional")),
    ).toBeTruthy();
    expect(sourcePost.getByLabelText(/^Tanggal postingan diambil/)).toBeTruthy();
    expect(sourcePost.getByText("Tidak ditampilkan di halaman lomba.")).toBeTruthy();
  });

  it("draws the guidebooks as one part of the whole repost, before the organiser", () => {
    renderFormWithTwoCabang();

    const guidebooks = screen.getByRole("region", { name: "Dokumen lomba" });
    const organizer = screen.getByRole("region", { name: "Penyelenggara" });
    const order = guidebooks.compareDocumentPosition(organizer);

    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(guidebooks).getByRole("button", { name: "Tautan" })).toBeTruthy();
    expect(within(guidebooks).getByRole("button", { name: "Berkas" })).toBeTruthy();
  });
});

describe("the Isian AI control", () => {
  it("is the filled button, with what is read in the info beside it", () => {
    renderForm();

    expect(readButton().getAttribute("data-variant")).toBe("primary");
    const buttonRow = readButton().closest("span")!;
    expect(
      within(buttonRow).getByText(
        "Membaca poster, keterangan postingan, dokumen lomba, dan situs penyelenggara, lalu mengusulkan isian.",
      ),
    ).toBeTruthy();
  });

  it("is offered on a new form, with no line about saving a draft first", () => {
    renderForm();

    expect(readButton()).toBeTruthy();
    expect(screen.queryByText(/setelah draf pertama tersimpan/)).toBeNull();
  });

  it("shows the privacy line and a link to the privacy page in the dialog of a saved repost", () => {
    renderSavedStaffForm();

    openReadingDialog();

    const dialog = within(readingDialog());
    expect(
      dialog.getByText(
        /Keterangan, gambar poster, dokumen lomba, dan teks situs dikirim ke Anthropic untuk dibaca\. Keterangan dan teks situs tidak disimpan\./,
      ),
    ).toBeTruthy();
    const link = dialog.getByRole("link", { name: "Baca kebijakan privasi" });
    expect(link.getAttribute("href")).toBe("/kebijakan-privasi#info-lomba-pihak-lain");
    expect(link.getAttribute("target")).toBe("_blank");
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
    startReading();
    const panel = await readingPanel();

    expect(within(panel).getByText(line)).toBeTruthy();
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
      "Tidak ada yang bisa dibaca. Tempel keterangan, unggah dokumen lomba, atau tambahkan gambar poster.",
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
    const refusal = await toRefusal(refusalResponse(status, code), "fallback", "id");

    expect(refusal.message).toBe(copy);
  });

  it("falls back to the server's own sentence for a code with no copy of its own", async () => {
    const refusal = await toRefusal(refusalResponse(400, "repost_invalid_value"), "fallback", "id");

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
      labelWithMarker("Akun penyelenggara", "opsional"),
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

    startReading();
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
    startReading();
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
    startReading();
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
    startReading();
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
    startReading();
    const keepingPanel = await readingPanel();

    fireEvent.click(within(keepingPanel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Pelajar");
    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Remaja" } });
    expect(onlyCabangNameField().value).toBe("Lomba Esai Nasional");

    cleanup();
    renderSavedStaffForm({ title: "Lomba Esai Pelajar" });
    startReading();
    const followingPanel = await readingPanel();
    fireEvent.click(within(followingPanel).getByRole("checkbox", { name: "Judul" }));

    fireEvent.click(within(followingPanel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    fireEvent.change(lombaTitleInput(), { target: { value: "Lomba Esai Remaja" } });
    fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));
    const [firstName] = screen.getAllByLabelText(labelWithMarker("Nama cabang", "wajib"));
    expect((firstName as HTMLInputElement).value).toBe("Lomba Esai Remaja");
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
    startReading();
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
    startReading();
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
    startReading();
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
    startReading();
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
    startReading();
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

    startReading();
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
    startReading();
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
    startReading();
    const panel = await readingPanel();

    for (const name of [
      "Situs penyelenggara",
      "Tautan postingan sumber",
      "Platform",
      "Akun penyelenggara",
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

    startReading();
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

    startReading();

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
      prizeAdd: card.queryByRole("button", { name: "Tambah hadiah" }) !== null,
      feeChoices: card.getAllByRole("radio").map((choice) => choice.textContent),
      minimumEntries: card.queryByLabelText(/^Minimum peserta/),
    }).toEqual({
      moveEarlier: true,
      moveLater: true,
      moveWords: null,
      feeBasis: true,
      prizeTotal: false,
      prizeFirst: false,
      prizeAdd: true,
      feeChoices: ["Gratis", "Berbayar", "Tidak disebutkan"],
      minimumEntries: null,
    });
  });
});

describe("a repost with one cabang", () => {
  it("one cabang with the name of the lomba has no name row", () => {
    renderForm({ title: "Lomba Desain Poster" });

    const card = within(categoryCards()[0]!);
    expect(categoryCards()[0]!.getAttribute("aria-label")).toBe("Detail lomba");
    expect(queryOnlyCabangNameField()).toBeNull();
    expect(card.getByLabelText(/^Deskripsi cabang/)).toBeTruthy();
    expect(screen.queryByText("Jadwal cabang")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("one cabang with another name keeps its row", () => {
    const typedCabang = { ...emptyRepostCabang("Poster remaja"), titleEdited: true };
    renderForm({ title: "Lomba Desain Poster", categories: [typedCabang] });

    expect(onlyCabangNameField().value).toBe("Poster remaja");
    expect(screen.queryByLabelText(labelWithMarker("Nama cabang", "wajib"))).toBeNull();
  });

  it("a second cabang brings the name rows back", () => {
    renderForm({ title: "Lomba Desain Poster" });

    fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));

    const names = screen
      .getAllByLabelText(labelWithMarker("Nama cabang", "wajib"))
      .map((input) => (input as HTMLInputElement).value);
    expect(names).toEqual(["Lomba Desain Poster", ""]);
  });

  it("Individu/Tim shows 1 as the smallest size and sends 1", async () => {
    answerEverySaveWithOk();
    const bothCabang = { ...emptyRepostCabang(), mode: "both", minTeamSize: "3", maxTeamSize: "5" };
    renderForm({ title: "Lomba Desain Poster", categories: [bothCabang] });

    const smallest = screen.getByLabelText(
      labelWithMarker("Anggota tim minimum", "opsional"),
    ) as HTMLInputElement;
    expect(smallest.value).toBe("1");
    expect(smallest.readOnly).toBe(true);
    const reasonId = smallest.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(reasonId)?.textContent).toBe(
      PUBLISH_LOCK_WORDS.id.bothModeMinimumTeamSize,
    );
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [sent] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(sent).toMatchObject({ mode: "both", minTeamSize: 1, maxTeamSize: 5 });

    cleanup();
    renderForm({ categories: [{ ...bothCabang, mode: "team" }] });
    const teamSmallest = screen.getByLabelText(
      labelWithMarker("Anggota tim minimum", "opsional"),
    ) as HTMLInputElement;
    expect(teamSmallest.value).toBe("3");
    expect(teamSmallest.readOnly).toBe(false);
  });

  it("keeps the cabang headings once there are two", () => {
    renderFormWithTwoCabang({ title: "Lomba Desain Poster" });

    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Cabang 1" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Cabang 2" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cabang 1" })).toBeTruthy();
    expect(screen.getAllByText("Jadwal cabang")).toHaveLength(2);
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
    id: "repost-1",
    status: "draft",
    takenDownAt: null,
    cabangFieldsMovedAt: new Date("2026-12-01T00:00:00Z"),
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
  return {
    repost,
    categories: [cabang],
    contacts: [],
    images: [],
    guidebookFiles: [],
    guidebooks: [],
    stages: [],
  };
};

const lombaTitleField = () =>
  screen.getByLabelText(labelWithMarker("Judul", "wajib")) as HTMLInputElement;

const onlyCabangNameField = () =>
  within(categoryCards()[0]!).getByLabelText(
    labelWithMarker("Nama lomba", "wajib"),
  ) as HTMLInputElement;

const queryOnlyCabangNameField = () =>
  within(categoryCards()[0]!).queryByLabelText(/^Nama (lomba|cabang) /);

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

    expect(queryOnlyCabangNameField()).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: ADD_CABANG }));
    const firstName = () =>
      screen.getAllByLabelText(labelWithMarker("Nama cabang", "wajib"))[0] as HTMLInputElement;
    expect(firstName().value).toBe("Lomba Esai Nasional");
    fireEvent.change(firstName(), { target: { value: "Esai Pelajar" } });
    fireEvent.change(lombaTitleField(), { target: { value: "Lomba Esai" } });

    expect(firstName().value).toBe("Esai Pelajar");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = bodyOf(0).categories as Array<{ title: string }>;
    expect(body[0]!.title).toBe("Esai Pelajar");
  });
});

describe("the Tidak disebut chips of a cabang", () => {
  const notStatedChips = () => screen.getAllByRole("checkbox", { name: "Tidak disebut" });

  it("ticks Tidak disebut under Audiens, which empties the list and is unticked by a pick", async () => {
    answerEverySaveWithOk();
    renderForm({ title: "Lomba Desain Poster" });
    const card = within(categoryCards()[0]!);
    const [audienceChip] = notStatedChips() as HTMLInputElement[];
    expect(notStatedChips()).toHaveLength(1);
    const mahasiswa = card.getByRole("checkbox", { name: "Mahasiswa" }) as HTMLInputElement;

    fireEvent.click(mahasiswa);
    fireEvent.click(audienceChip!);
    expect(mahasiswa.checked).toBe(false);
    expect(audienceChip!.checked).toBe(true);
    fireEvent.click(mahasiswa);
    expect(audienceChip!.checked).toBe(false);

    fireEvent.click(audienceChip!);
    expect(audienceChip!.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [ticked] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(ticked).toMatchObject({ audience: [], audienceNotStated: true });

    cleanup();
    fetchMock.mockClear();
    renderForm({ title: "Lomba Desain Poster" });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [fresh] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(fresh).toMatchObject({ audienceNotStated: false });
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
          "Lengkapi isian yang wajib diisi: Akun penyelenggara dan Cabang 1 · Nama cabang.",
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

  it("names the fields in the server's order and focuses the Judul, which stands above Platform", async () => {
    refusePublishNaming(["sourcePlatform", "title"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Platform dan Judul."),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("repost-title")),
    );
  });

  it("names Akun penyelenggara first and focuses it when the server names it before the post link", async () => {
    refusePublishNaming(["sourceAccount", "originalPostUrl"]);
    renderPosterForm({ status: "draft" });

    pressTayangkan();

    expect(
      await screen.findByText(
        "Lengkapi isian yang wajib diisi: Akun penyelenggara dan Tautan postingan sumber.",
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

    expect(queryOnlyCabangNameField()).toBeNull();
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

  it("a refusal on the hidden name shows the row", async () => {
    refusePublishNaming(["categories.0.title"]);
    renderPosterForm({ status: "draft" });
    expect(queryOnlyCabangNameField()).toBeNull();

    pressTayangkan();

    expect(await screen.findByText("Lengkapi isian yang wajib diisi: Nama lomba.")).toBeTruthy();
    expect(onlyCabangNameField().getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(onlyCabangNameField()));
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
    "Isi nama atau akun penyelenggara sebelum menayangkan.",
  ])("keeps %j in an info bubble beside its label, not as a paragraph", (helpText) => {
    renderFormWithTwoCabang();

    const help = screen.getByText(helpText);
    expect(help.closest(".info-hint")).not.toBeNull();
    expect(help.closest(".form-help")).toBeNull();
  });

  it("names the bubble of a field as the description of its input", () => {
    renderForm();

    const input = screen.getByLabelText(/^Akun penyelenggara/);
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
      <LanguageChangeQuestionProvider>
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
      </LanguageChangeQuestionProvider>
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
    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Akun penyelenggara."),
    ).toBeTruthy();
    expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS);
    expect(actionBar().getByRole("button", { name: "Hapus Draf" })).toBeTruthy();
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

    startReading();

    await readingPanel();
    expect(requestedUrls()).toEqual([API_PATH, `${API_PATH}/${CREATED_ID}/reading`]);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST" });
    expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS);
    expect(routerReplace).not.toHaveBeenCalled();
    expect(actionBar().getByRole("button", { name: "Hapus Draf" })).toBeTruthy();
  });

  it("lets Isian AI start before a Judul and keeps the page titled Repost baru", async () => {
    answerByUrl({
      [API_PATH]: createdResponse,
      [`${API_PATH}/${CREATED_ID}/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderForm({ sourceTakenOn: "2026-12-16" });

    startReading();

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
    startReading();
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

    startReading();

    expect(
      await screen.findByText(
        "Draf repost belum bisa dibuat. Tekan Batal, lalu lihat pesan di formulir.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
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

  it("creates one draft when a guidebook upload and Simpan are pressed together", async () => {
    let answerCreation!: (response: Response) => void;
    const creation = new Promise<Response>((resolve) => {
      answerCreation = resolve;
    });
    answerByUrl({
      [API_PATH]: () => creation,
      [`${API_PATH}/${CREATED_ID}`]: () => okResponse(),
      ...guidebookAnswers(`${API_PATH}/${CREATED_ID}`),
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    chooseGuidebook(pdfOfSize(10));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    answerCreation(createdResponse());

    expect(await screen.findByText("info-lomba.pdf")).toBeTruthy();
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

  it("stays on the form after Simpan, so an upload still running is not lost", async () => {
    let answerGrant!: (response: Response) => void;
    const grant = new Promise<Response>((resolve) => {
      answerGrant = resolve;
    });
    const repostPath = `${API_PATH}/${CREATED_ID}`;
    const answers = guidebookAnswers(repostPath);
    const grantAnswer = answers[`${repostPath}/guidebook-upload-url`]!;
    answerByUrl({
      [API_PATH]: createdResponse,
      [repostPath]: () => okResponse(),
      ...answers,
      [`${repostPath}/guidebook-upload-url`]: () => grant,
    });
    renderForm({ title: "Lomba Desain Poster Nasional" });

    chooseGuidebook(pdfOfSize(10));
    await waitFor(() => expect(replaceState).toHaveBeenCalledWith(null, "", EDIT_ADDRESS));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    answerGrant(grantAnswer());

    expect(await screen.findByText("info-lomba.pdf")).toBeTruthy();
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
      ...guidebookAnswers(`${API_PATH}/${CREATED_ID}`),
    });
    renderForm({ title: "Judul awal", sourceTakenOn: "2026-12-16" });

    chooseGuidebook(pdfOfSize(10));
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

    startReading();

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
    fireEvent.change(screen.getByLabelText(/^Akun penyelenggara/), {
      target: { value: "@panitia" },
    });

    fireEvent.click(screen.getByRole("button", { name: CHOOSER_BACK.label }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buang perubahan" }),
    );

    expect(routerPush).toHaveBeenCalledWith(CHOOSER_BACK.href);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells the user a Judul is needed to save when the form is left without one", () => {
    renderStaffForm({ status: "new", back: CHOOSER_BACK });
    fireEvent.change(screen.getByLabelText(/^Akun penyelenggara/), {
      target: { value: "@panitia" },
    });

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

const POSTER_HELP_TEXT =
  "Sebanyak-banyaknya 10 gambar JPEG, PNG, atau WebP, masing-masing sampai 8 MB. Gambar pertama menjadi sampul kartu dan gambar pratinjau tautan.";

const isBefore = (first: Node, second: Node): boolean =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("the poster upload", () => {
  it("puts the poster upload under Judul", () => {
    renderForm();

    const posterHeading = screen.getByRole("heading", { name: "Poster lomba", level: 3 });

    expect(isBefore(lombaTitleInput(), posterHeading)).toBe(true);
    expect(isBefore(posterHeading, organizerNameInput())).toBe(true);
    expect(screen.getByText(POSTER_HELP_TEXT)).toBeTruthy();
    expect(screen.getAllByRole("heading", { name: "Dokumen lomba" })).toHaveLength(1);
  });

  it("draws no Gambar card", () => {
    renderForm();

    expect(screen.queryByRole("heading", { name: "Gambar" })).toBeNull();
    expect(screen.queryByText(/Post yang disertai gambarnya lebih enak dibaca\./)).toBeNull();
    expect(screen.getAllByText("0 dari 10 gambar")).toHaveLength(1);
  });
});

describe("clearing a date", () => {
  it("empties the optional Pengumuman hasil with its clear button and saves it empty", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderForm({ title: "Lomba Desain Poster Nasional" });
    const resultInput = screen.getByLabelText("Pengumuman hasil") as HTMLInputElement;
    fireEvent.change(resultInput, { target: { value: "2027-03-01" } });
    expect(resultInput.value).toBe("2027-03-01");
    const resultField = resultInput.parentElement as HTMLElement;

    fireEvent.click(within(resultField).getByRole("button", { name: "Kosongkan tanggal" }));

    expect(resultInput.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [cabang] = bodyOf(0).categories as Array<Record<string, unknown>>;
    expect(cabang!.resultAnnouncementDate).toBeNull();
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
  screen.getByLabelText(REPOST_CATEGORY_FIELD_LABELS.registrationStartDate) as HTMLInputElement;

const categoriesSection = () =>
  document.querySelector('[aria-labelledby="repost-categories-heading"]') as HTMLElement;

const answerReadingsWith = (results: unknown[]) => {
  const queue = [...results];
  answerByUrl({ [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, queue.shift()) });
};

const readAndOpenPanel = async () => {
  startReading();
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

  it("after Pakai, an empty cabang date shows its note linked to the input, hides it once filled and shows it again when emptied", async () => {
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

    startReading();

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

  it("shows the note of an empty cabang date in the attention colour, and ordinary help as it was", async () => {
    answerReadingsWith([readingResultFromAnswer(startDateDiffersAnswer(), ["poster", "caption"])]);
    renderSavedStaffForm();

    await readAndUse();

    const note = screen.getByText(SOURCES_DIFFER_NOTE);
    expect(note.className).toBe("form-help");
    expect(note.getAttribute("data-tone")).toBe("attention");
    const ordinaryHelp = screen.getByText("PDF atau DOCX, maksimal 10 MB.");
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

    const name = within(categoriesSection()).getByLabelText(labelWithMarker("Nama lomba", "wajib"));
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

describe("the fields a person must compare with the post", () => {
  const MARKED_FIELD_IDS = [
    "repost-organizerWebsiteUrl",
    "repost-categories-0-registrationStartDate",
    "repost-categories-0-registrationEnd",
    "repost-categories-0-submissionDeadline",
    "repost-categories-0-resultAnnouncementDate",
  ];
  const SENTENCE_ID = "repost-own-check-sentence";

  const renderReaderDraft = () =>
    render(
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost tersimpan"
              competitionId="repost-1"
              status="draft"
              initialValues={EMPTY_REPOST_FORM_VALUES}
              apiBasePath={API_PATH}
              listHref="/admin/reposts"
              editHrefBase="/admin/reposts"
              marksOwnCheckFields
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>,
    );

  const describedByIdsOf = (fieldId: string): string[] =>
    (document.getElementById(fieldId)?.getAttribute("aria-describedby") ?? "").split(" ");

  const marks = () => screen.queryAllByText("Cek sendiri");

  it("a reader draft marks the website and every date", () => {
    renderReaderDraft();

    expect(marks()).toHaveLength(MARKED_FIELD_IDS.length);
    for (const fieldId of MARKED_FIELD_IDS) {
      expect(describedByIdsOf(fieldId)).toContain(SENTENCE_ID);
    }
    const sentence = screen.getByText(
      "Pembaca tidak bisa memastikan isian bertanda Cek sendiri. Bandingkan dengan postingannya.",
    );
    expect(sentence.id).toBe(SENTENCE_ID);
    const website = document.getElementById("repost-organizerWebsiteUrl")!;
    const followsSentence = sentence.compareDocumentPosition(website);
    expect(followsSentence & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a field with a check note has no mark", async () => {
    answerReadingsWith([readingResultFromAnswer(startDateDiffersAnswer(), ["poster", "caption"])]);
    renderReaderDraft();

    await readAndUse();

    const startId = "repost-categories-0-registrationStartDate";
    expect(describedByIdsOf(startId)).toContain(`${startId}-check`);
    expect(describedByIdsOf(startId)).not.toContain(SENTENCE_ID);
    expect(marks()).toHaveLength(MARKED_FIELD_IDS.length - 1);
  });

  it("a typed draft and a posted repost have no mark", () => {
    renderSavedStaffForm();
    expect(marks()).toEqual([]);
    expect(document.getElementById(SENTENCE_ID)).toBeNull();
    cleanup();

    renderStaffForm({ status: "published" });
    expect(marks()).toEqual([]);
    expect(document.getElementById(SENTENCE_ID)).toBeNull();
  });
});

describe("the marks of a worker draft", () => {
  const renderSavedStaffFormWithMarks = (marks: {
    titleMark?: ReactNode;
    reviewPart?: ReactNode;
  }) =>
    render(
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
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
        </LanguageChangeQuestionProvider>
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

describe("the Hapus Draf button of the repost form", () => {
  const deleteButtons = () => screen.queryAllByRole("button", { name: "Hapus Draf" });

  it("stands once at the end of the form and once in the bar of a draft", () => {
    renderStaffForm({ status: "draft" });

    const [atTheEnd, inTheBar] = deleteButtons();

    expect(deleteButtons()).toHaveLength(2);
    expect(atTheEnd!.classList.contains("repost-delete-draft-phone")).toBe(true);
    expect(atTheEnd!.nextElementSibling).toBe(actionBarElement());
    expect(inTheBar!.classList.contains("repost-delete-draft-desktop")).toBe(true);
    expect(actionBarElement().contains(inTheBar!)).toBe(true);
  });

  it.each([0, 1])("opens the same dialog from place %i", (place) => {
    renderStaffForm({ status: "draft" });

    fireEvent.click(deleteButtons()[place]!);

    expect(screen.getByRole("alertdialog", { name: "Hapus draf ini?" })).toBeTruthy();
  });

  it("is not on a published repost, whose Turunkan stays in the bar", () => {
    renderStaffForm({ status: "published" });

    expect(deleteButtons()).toHaveLength(0);
    expect(actionBar().getByRole("button", { name: "Turunkan" })).toBeTruthy();
  });
});

describe("the guidebooks of a repost and the text on how to register", () => {
  const LINK = "https://contoh.example/esai";

  const fileAndLink: RepostFormValues["guidebooks"] = [
    {
      key: "file-entry",
      name: "Debat",
      url: "",
      file: {
        id: "file-1",
        fileName: "debat.pdf",
        uploadedAt: "2026-12-27T03:00:00.000Z",
        openPath: null,
      },
    },
    { key: "link-entry", name: "Esai", url: LINK, file: null },
  ];

  const guidebookPart = () => screen.getByRole("region", { name: "Dokumen lomba" });

  const guidebookNames = () =>
    [...guidebookPart().querySelectorAll<HTMLInputElement>('input[id$="-name"]')].map(
      (input) => input.value,
    );

  it("the save sends the list and no guidebook on a cabang", async () => {
    answerEverySaveWithOk();
    renderSavedStaffForm({ title: "Lomba Esai Nasional", guidebooks: fileAndLink });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Repost tersimpan.")).toBeTruthy();
    const body = bodyOf(0);
    expect(body.guidebooks).toEqual([
      { name: "Debat", url: null, fileId: "file-1" },
      { name: "Esai", url: LINK, fileId: null },
    ]);
    const [cabang] = body.categories as Array<Record<string, unknown>>;
    expect(cabang).not.toHaveProperty("guidebookUrl");
    expect(cabang).not.toHaveProperty("guidebookFileId");
  });

  it("a stored file and a stored link open in the list in order", () => {
    const detail: RepostEditDetail = {
      ...storedRepostWithOneCabang("Esai", "Lomba Esai Nasional"),
      guidebookFiles: [
        { id: "file-1", fileName: "debat.pdf", uploadedAt: new Date("2026-12-27T03:00:00.000Z") },
      ] as unknown as RepostEditDetail["guidebookFiles"],
      guidebooks: [
        { name: "Debat", url: null, fileId: "file-1" },
        { name: "Esai", url: LINK, fileId: null },
      ],
    };

    renderSavedStaffForm(toRepostFormValues(detail));

    expect(guidebookNames()).toEqual(["Debat", "Esai"]);
    const [fileRow, linkRow] = guidebookPart().querySelectorAll("li");
    expect(fileRow!.textContent).toContain("debat.pdf");
    expect(fileRow!.querySelector('input[type="url"]')).toBeNull();
    expect(linkRow!.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(LINK);
  });

  it("a text on how to register takes the refusal of the link away", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      String(input).endsWith("/publish")
        ? jsonResponse(400, {
            error: {
              code: "repost_publish_incomplete",
              message: "Lengkapi isian yang wajib diisi.",
              details: { fields: ["categories.0.registrationUrl"] },
            },
          })
        : okResponse(),
    );
    renderSavedStaffForm({ title: "Lomba Esai Nasional" });
    const signUpError = () => document.getElementById("repost-categories-0-registrationUrl-error");
    fireEvent.click(screen.getByRole("button", { name: "Tayangkan" }));
    await waitFor(() =>
      expect(signUpError()?.textContent).toBe(
        "Isi tautan pendaftaran atau cara/ketentuan mendaftar.",
      ),
    );

    fireEvent.change(screen.getByLabelText("Cara/ketentuan mendaftar"), {
      target: { value: "Ikuti akun penyelenggara." },
    });

    expect(signUpError()).toBeNull();
  });

  it("Pakai keeps every uploaded guidebook", async () => {
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () => jsonResponse(200, readingResultOf()),
    });
    renderSavedStaffForm({ guidebooks: fileAndLink });
    startReading();
    const panel = await readingPanel();

    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(lombaTitleInput().value).toBe("Lomba Esai Nasional");
    expect(guidebookNames()).toEqual(["Debat", "Esai"]);
    expect(within(guidebookPart()).getByText("debat.pdf")).toBeTruthy();
  });
});

describe("the event dates of a reading", () => {
  const eventDay = { day: 10, month: 12, year: 2027 };
  const readingWithEventDates = () =>
    readingResultFromAnswer(
      modelAnswerWith({ cabang: [{ event_start: eventDay, event_end: eventDay }] }),
      ["caption"],
    );

  it("become one stage row on Pakai, beside the rows the form holds", async () => {
    answerReadingsWith([readingWithEventDates()]);
    renderSavedStaffForm({
      stages: [{ key: "row-final", title: "Final", startDate: "2027-12-20", endDate: "" }],
    });

    await readAndUse();

    const valueOf = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    expect([valueOf("repost-stages-0-title"), valueOf("repost-stages-1-title")]).toEqual([
      "Final",
      "Pelaksanaan",
    ]);
    expect(valueOf("repost-stages-1-startDate")).toBe("2027-12-10");
    expect(screen.queryByRole("button", { name: "Hapus tanggal pelaksanaan" })).toBeNull();
  });
});

describe("who typed the website", () => {
  const CLAIM_LINE = "Pemilik email di alamat ini bisa langsung mengklaim repost ini.";
  const websiteInput = () =>
    document.getElementById("repost-organizerWebsiteUrl") as HTMLInputElement;
  const typeWebsite = (url: string) => fireEvent.change(websiteInput(), { target: { value: url } });

  const answerAReadingAndTheSave = (website: string) =>
    answerByUrl({
      [`${API_PATH}/repost-1/reading`]: () =>
        jsonResponse(200, readingResultOf({ proposal: { organizerWebsiteUrl: website } })),
      [`${API_PATH}/repost-1`]: () => jsonResponse(200, { repost: { id: "repost-1" } }),
    });

  const useTheReadWebsite = async () => {
    startReading();
    const panel = await readingPanel();
    fireEvent.click(within(panel).getByRole("checkbox", { name: "Situs penyelenggara" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));
  };

  const sentBody = async (): Promise<Record<string, unknown>> => {
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    const saveCall = () =>
      fetchMock.mock.calls.find(([url]) => String(url) === `${API_PATH}/repost-1`);
    await waitFor(() => expect(saveCall()).toBeTruthy());
    const [, init] = saveCall() as [string, RequestInit];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  };

  it("says that a typed website lets its email owners claim, and sends that it was typed", async () => {
    answerAReadingAndTheSave("https://dibaca.example.com");
    renderSavedStaffForm({ title: "Lomba Uji" });
    expect(screen.queryByText(CLAIM_LINE)).toBeNull();

    typeWebsite("https://diketik.example.com");

    expect(screen.getByText(CLAIM_LINE)).toBeTruthy();
    expect((await sentBody()).organizerWebsiteTyped).toBe(true);
  });

  it("is not typed once Pakai brings another host", async () => {
    answerAReadingAndTheSave("https://dibaca.example.com");
    renderSavedStaffForm({ title: "Lomba Uji" });
    typeWebsite("https://diketik.example.com");

    await useTheReadWebsite();

    expect(websiteInput().value).toBe("https://dibaca.example.com");
    expect(screen.queryByText(CLAIM_LINE)).toBeNull();
    expect((await sentBody()).organizerWebsiteTyped).toBe(false);
  });

  it("stays typed when Pakai brings the same host", async () => {
    answerAReadingAndTheSave("https://www.diketik.example.com/lomba");
    renderSavedStaffForm({ title: "Lomba Uji" });
    typeWebsite("https://diketik.example.com");

    await useTheReadWebsite();

    expect(screen.getByText(CLAIM_LINE)).toBeTruthy();
    expect((await sentBody()).organizerWebsiteTyped).toBe(true);
  });

  it("is left out of a save that keeps the host and the answer it started with", async () => {
    answerAReadingAndTheSave("https://dibaca.example.com");
    renderSavedStaffForm({
      title: "Lomba Uji",
      organizerWebsiteUrl: "https://tersimpan.example.com",
      organizerWebsiteTyped: true,
    });

    typeWebsite("https://tersimpan.example.com/lain");

    expect(await sentBody()).not.toHaveProperty("organizerWebsiteTyped");
  });

  it.each([
    { name: "a repost the reader made", props: { isReaderMade: true } },
    { name: "the poster's form", props: { poster: posterOf() } },
  ])("says nothing about a claim on $name", ({ props }) => {
    render(
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost tersimpan"
              competitionId="repost-1"
              status="draft"
              initialValues={EMPTY_REPOST_FORM_VALUES}
              apiBasePath={API_PATH}
              listHref="/admin/reposts"
              editHrefBase="/admin/reposts"
              {...props}
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>,
    );

    typeWebsite("https://diketik.example.com");

    expect(screen.queryByText(CLAIM_LINE)).toBeNull();
  });
});
