// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  RepostForm,
  type RepostFormStatus,
  type RepostPoster,
} from "@/components/reposts/repost-form";
import { STALE_CATEGORY_CLOSE_MESSAGE } from "@/components/reposts/repost-category-card";
import { toRefusal } from "@/components/reposts/repost-form-refusal";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyCategory,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/reposts/baru",
  useRouter: () => ({ push: routerPush, refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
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

const categoryCards = () => screen.getAllByRole("article");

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

  it("marks a cabang field the publish needs as wajib and one it does not need as opsional", () => {
    renderForm();
    const card = within(categoryCards()[0]!);

    expect(card.getByLabelText(labelWithMarker("Nama cabang", "wajib"))).toBeTruthy();
    expect(card.getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib"))).toBeTruthy();
    expect(card.getByText(/^Audiens/).textContent).toContain("(wajib)");
    expect(card.getByText(/^Biaya pendaftaran/).textContent).toContain("(wajib)");
    expect(card.getByText(/^Topik/).textContent).toContain("(wajib)");

    expect(card.getByLabelText(labelWithMarker("Jam penutupan", "opsional"))).toBeTruthy();
    expect(
      card.getByLabelText(labelWithMarker("Batas pengumpulan karya", "opsional")),
    ).toBeTruthy();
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

  it("adds a card for each press of Tambah cabang, up to 20, and then offers no more", () => {
    renderForm();

    for (let added = 1; added < 20; added += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));
    }

    expect(categoryCards()).toHaveLength(20);
    expect(screen.queryByRole("button", { name: "Tambah cabang" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hapus cabang 20" })).toBeTruthy();
  });

  it("removes a card once there are two", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));

    fireEvent.click(screen.getByRole("button", { name: "Hapus cabang 2" }));

    expect(categoryCards()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Hapus cabang/ })).toBeNull();
  });

  it("moves a card down and keeps what was typed in it", () => {
    renderForm();
    fireEvent.change(screen.getByLabelText(labelWithMarker("Nama cabang", "wajib")), {
      target: { value: "Cabang pertama" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));

    fireEvent.click(screen.getByRole("button", { name: "Turunkan cabang 1" }));

    const titles = screen
      .getAllByLabelText(labelWithMarker("Nama cabang", "wajib"))
      .map((input) => (input as HTMLInputElement).value);
    expect(titles).toEqual(["", "Cabang pertama"]);
  });

  it("starts the first card's title as the Lomba title until someone types in it", () => {
    renderForm();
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
    const untilClose = () => screen.getAllByLabelText("sampai pendaftaran ditutup");

    expect(untilClose()).toHaveLength(1);
    expect((untilClose()[0] as HTMLInputElement).checked).toBe(true);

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
    const lomba = screen.getByLabelText(/^Deskripsi \(opsional\)/) as HTMLTextAreaElement;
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
      categories: [{ ...emptyCategory("Poster"), registrationEndDate: dateOffsetFromToday(-3) }],
    });

    expect(screen.getByText(STALE_CATEGORY_CLOSE_MESSAGE)).toBeTruthy();
  });

  it("does not show for a close today or later, and follows the date typed", () => {
    renderForm({
      categories: [{ ...emptyCategory("Poster"), registrationEndDate: dateOffsetFromToday(0) }],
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

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/admin/reposts/repost-1"));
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
    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));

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
}) => {
  const { poster = posterOf(), status = "new", values = {} } = options;
  return render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          competitionId={status === "new" ? null : "repost-1"}
          status={status}
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Desain Poster", ...values }}
          apiBasePath="/api/v1/reposts"
          listHref="/repost"
          editHrefBase="/repost"
          poster={poster}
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
    fireEvent.click(screen.getByRole("button", { name: "Hapus draf" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus draf" }),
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

  it("sends no postAsInstitutionId while the first option is chosen", async () => {
    fetchMock.mockResolvedValue(okResponse());
    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }) });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0)).not.toHaveProperty("postAsInstitutionId");
  });

  it("the select is absent without workspaces and on a saved draft", () => {
    renderPosterForm({ poster: posterOf({ postAsOptions: [] }), status: "new" });
    expect(screen.queryByRole("combobox", { name: /^Posting sebagai/ })).toBeNull();
    cleanup();

    renderPosterForm({ poster: posterOf({ postAsOptions: [WORKSPACE] }), status: "draft" });
    expect(screen.queryByRole("combobox", { name: /^Posting sebagai/ })).toBeNull();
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
    expect(within(dialog).getByRole("heading", { name: "Turunkan repost" })).toBeTruthy();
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

    const refusal = await toRefusal(response, "Gagal menyimpan.");

    expect(refusal.message).toBe("Kamu tidak punya akses untuk mengubah repost ini.");
  });
});
