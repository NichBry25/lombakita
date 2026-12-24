// @vitest-environment jsdom

// The staff institutions page, rendered inside the real UIPrimitivesProvider so the pop-ups and the
// toasts are the real ones. fetch is the only stub: the list route and the identity route answer in
// the shapes their route tests pin.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { VERIFICATION_REFUSAL_COPY } from "@/lib/institutions/verification-refusal-copy";
import AdminInstitutionsPage from "./page";

const LIST_URL = "/api/admin/institutions?page=1&sort=newest";
const IDENTITY_URL = "/api/platform-ops/institutions/inst_1/identity";

type TickPath = "domain" | "instagram" | "documents" | "staff" | null;

const rowFixture = (overrides: { id?: string; slug?: string; tickPath?: TickPath } = {}) => ({
  id: "inst_1",
  displayName: "Komunitas Lama",
  slug: "komunitas-lama",
  verificationStatus: "verified",
  tickPath: null as TickPath,
  verifiedAt: "2026-11-01T03:00:00.000Z" as string | null,
  rejectedAt: null,
  rejectionReason: null,
  createdAt: "2026-10-01T03:00:00.000Z",
  adminEmail: "rina@acme.example",
  isSuspended: false,
  waitingRequestId: null as string | null,
  ...overrides,
});

const untickedRow = (overrides: Partial<ReturnType<typeof rowFixture>> = {}) => ({
  ...rowFixture(),
  verificationStatus: "pending_verification",
  verifiedAt: null,
  ...overrides,
});

const VERIFY_URL = "/api/admin/institutions/inst_1/verify";

const verifyRequests = (): SentRequest[] => sent.filter((request) => request.url === VERIFY_URL);

type SentRequest = { url: string; method: string; body: unknown };

const sent: SentRequest[] = [];
let rows: ReturnType<typeof rowFixture>[] = [];
let answerIdentity: () => Response | Promise<Response> = () => jsonResponse({});
let answerList: ((url: string) => { institutions: unknown[]; total: number; page: number }) | null =
  null;
let waitBeforeListAnswer: ((url: string) => Promise<void> | undefined) | null = null;
// A read of the list that does not answer: the route refuses it, or the connection fails.
let failListRead: ((url: string) => "refused" | "offline" | null) | null = null;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const refusal = (code: string, status: number) =>
  jsonResponse({ error: { code, message: "server text" } }, status);

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const rawBody = typeof init?.body === "string" ? init.body : null;
  sent.push({
    url,
    method: init?.method ?? "GET",
    body: rawBody === null ? null : JSON.parse(rawBody),
  });
  if (url.startsWith("/api/admin/institutions?")) {
    await waitBeforeListAnswer?.(url);
    const failure = failListRead?.(url);
    if (failure === "offline") throw new TypeError("Failed to fetch");
    if (failure === "refused") return refusal("internal_error", 500);
    return jsonResponse(answerList?.(url) ?? { institutions: rows, total: rows.length, page: 1 });
  }
  return answerIdentity();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  rows = [];
  answerIdentity = () => jsonResponse({});
  answerList = null;
  waitBeforeListAnswer = null;
  failListRead = null;
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const showPage = async (items: ReturnType<typeof rowFixture>[]) => {
  rows = items;
  render(
    <UIPrimitivesProvider>
      <AdminInstitutionsPage />
    </UIPrimitivesProvider>,
  );
  await screen.findByRole("columnheader", { name: "Jalur centang" });
};

const listReads = (): SentRequest[] => sent.filter((request) => request.url === LIST_URL);

const identityRequests = (): SentRequest[] =>
  sent.filter((request) => request.url === IDENTITY_URL);

const openMenuOfRow = (rowIndex: number): HTMLElement => {
  const cell = document.querySelectorAll('td[data-label="Aksi"]')[rowIndex] as HTMLElement;
  fireEvent.click(within(cell).getByRole("button", { name: /^Aksi lainnya untuk/ }));
  return screen.getByRole("menu");
};

const openRenameDialog = (displayName: string): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: `Ubah nama ${displayName}` }));
  return screen.getByRole("dialog", { name: "Ubah nama" });
};

const fieldOf = (dialog: HTMLElement, label: RegExp) =>
  within(dialog).getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;

const typeInto = (dialog: HTMLElement, label: RegExp, value: string) => {
  fireEvent.change(fieldOf(dialog, label), { target: { value } });
};

const failureOf = (dialog: HTMLElement): string | null | undefined =>
  dialog.querySelector(".modal-failure")?.textContent;

describe("the table", () => {
  it("shows the page title without a count badge", async () => {
    await showPage([rowFixture()]);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Institusi");
    expect(screen.queryByText("1 institusi")).toBeNull();
  });

  it("names the columns Admin and Aksi", async () => {
    await showPage([rowFixture()]);

    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Nama", "Admin", "Status", "Jalur centang", "Terdaftar", "Aksi"]);
    for (const oldName of ["Tindakan", "Riwayat status", "Admin email"]) {
      expect(screen.queryByRole("columnheader", { name: oldName })).toBeNull();
    }
  });

  it("shows a badge for a tick, a suspension and a waiting request, and Belum bercentang for a row with nothing decided", async () => {
    await showPage([
      rowFixture({ id: "inst_1" }),
      untickedRow({ id: "inst_2" }),
      { ...rowFixture({ id: "inst_3" }), verificationStatus: "under_review" },
      { ...rowFixture({ id: "inst_4" }), verificationStatus: "rejected" },
      { ...rowFixture({ id: "inst_5" }), isSuspended: true },
      untickedRow({ id: "inst_6", waitingRequestId: "request_6" }),
    ]);

    const badgesOfRow = Array.from(document.querySelectorAll('td[data-label="Status"]')).map(
      (cell) =>
        Array.from(cell.querySelectorAll(".status-badge")).map((badge) => badge.textContent),
    );
    expect(badgesOfRow).toEqual([
      ["Centang"],
      ["Belum bercentang"],
      ["Ditinjau"],
      ["Ditolak"],
      ["Centang", "Ditangguhkan"],
      ["Menunggu"],
    ]);
  });

  it("shows Belum bercentang for a row with nothing pending", async () => {
    await showPage([untickedRow()]);

    const cell = document.querySelector('td[data-label="Status"]') as HTMLElement;
    const badge = within(cell).getByText("Belum bercentang");
    expect(badge.getAttribute("class")).toContain("status-badge");
    expect(badge.hasAttribute("data-status")).toBe(false);
  });

  it("shows no Belum bercentang beside another badge", async () => {
    await showPage([
      untickedRow({ id: "inst_1", waitingRequestId: "request_1" }),
      untickedRow({ id: "inst_2", isSuspended: true }),
    ]);

    const cells = Array.from(document.querySelectorAll('td[data-label="Status"]'));
    for (const cell of cells) {
      expect(within(cell as HTMLElement).queryByText("Belum bercentang")).toBeNull();
    }
    expect(cells.map((cell) => cell.textContent)).toEqual(["Menunggu", "Ditangguhkan"]);
  });

  it("shows the actor's name in the status log, Sistem for no actor and the username for a nameless actor", async () => {
    await showPage([rowFixture()]);
    const entryOf = (id: string, actor: Record<string, string | null>) => ({
      id,
      fromStatus: "pending_verification",
      toStatus: "verified",
      reason: null,
      createdAt: "2026-11-02T03:00:00.000Z",
      ...actor,
    });
    answerIdentity = () =>
      jsonResponse({
        entries: [
          entryOf("audit_1", {
            actorUserId: "user_1",
            actorName: "Rina Staf",
            actorUsername: "rina",
          }),
          entryOf("audit_2", { actorUserId: null, actorName: null, actorUsername: null }),
          entryOf("audit_3", { actorUserId: "user_3", actorName: null, actorUsername: "seed_ops" }),
        ],
      });

    fireEvent.click(within(openMenuOfRow(0)).getByRole("menuitem", { name: "Lihat log" }));

    const history = await screen.findByRole("table", { name: "Riwayat status Komunitas Lama" });
    const actors = Array.from(history.querySelectorAll('td[data-label="Aktor"]')).map(
      (cell) => cell.textContent,
    );
    expect(actors).toEqual(["Rina Staf", "Sistem", "seed_ops"]);
  });

  it("builds the log of an institution as stacked, with its first column as the name", async () => {
    await showPage([rowFixture()]);
    answerIdentity = () =>
      jsonResponse({
        entries: [
          {
            id: "audit_1",
            fromStatus: "pending_verification",
            toStatus: "verified",
            reason: null,
            createdAt: "2026-11-02T03:00:00.000Z",
            actorUserId: null,
            actorName: null,
            actorUsername: null,
          },
        ],
      });

    fireEvent.click(within(openMenuOfRow(0)).getByRole("menuitem", { name: "Lihat log" }));

    const history = await screen.findByRole("table", { name: "Riwayat status Komunitas Lama" });
    const frame = history.closest(".ui-table-frame");
    expect(frame?.getAttribute("data-stacked")).toBe("true");
    expect(frame?.getAttribute("data-flat")).toBe("true");
    expect(history.querySelector('td[data-kind="name"]')?.getAttribute("data-label")).toBe("Dari");
  });

  it("opens and closes the log from the menu", async () => {
    await showPage([rowFixture()]);
    answerIdentity = () =>
      jsonResponse({
        entries: [
          {
            id: "audit_1",
            actorUserId: "user_1",
            fromStatus: "pending_verification",
            toStatus: "under_review",
            reason: null,
            createdAt: "2026-11-02T03:00:00.000Z",
          },
        ],
      });

    fireEvent.click(within(openMenuOfRow(0)).getByRole("menuitem", { name: "Lihat log" }));

    const history = await screen.findByRole("table", { name: "Riwayat status Komunitas Lama" });
    expect(within(history).getByText("Menunggu Verifikasi")).toBeTruthy();

    fireEvent.click(within(openMenuOfRow(0)).getByRole("menuitem", { name: "Tutup log" }));

    await waitFor(() => {
      expect(screen.queryByRole("table", { name: "Riwayat status Komunitas Lama" })).toBeNull();
    });
  });

  it("links the name to the institution's page", async () => {
    await showPage([rowFixture()]);

    const link = screen.getByRole("link", { name: "Buka institusi Komunitas Lama" });

    expect(link.getAttribute("href")).toBe("/institution/komunitas-lama");
  });

  it("gives the waiting pill the closing tone", async () => {
    await showPage([untickedRow({ waitingRequestId: "request_1" })]);

    const pill = document.querySelector('td[data-label="Status"] .status-badge');

    expect(pill?.textContent).toBe("Menunggu");
    expect(pill?.getAttribute("data-status")).toBe("closing");
  });

  it("lists the short words in the filter", async () => {
    await showPage([rowFixture()]);

    fireEvent.click(document.getElementById("institution-status-filter") as HTMLElement);

    const optionNames = screen.getAllByRole("option").map((option) => option.textContent);
    expect(optionNames).toEqual([
      "Semua Institusi",
      "Belum bercentang",
      "Ditinjau",
      "Terverifikasi",
      "Ditolak",
    ]);
  });
});

describe("the actions of a directory row", () => {
  const controlNamesOf = (rowIndex: number): string[] => {
    const cell = document.querySelectorAll('td[data-label="Aksi"]')[rowIndex] as HTMLElement;
    return within(cell)
      .queryAllByRole("button")
      .concat(within(cell).queryAllByRole("link"))
      .map((control) => control.textContent || control.getAttribute("aria-label") || "");
  };

  const mainActionOf = (rowIndex: number): string | undefined => {
    const cell = document.querySelectorAll('td[data-label="Aksi"]')[rowIndex] as HTMLElement;
    return cell.querySelector(".institution-main-action")?.textContent ?? undefined;
  };

  const menuItemNamesOf = (rowIndex: number): string[] => {
    const menu = openMenuOfRow(rowIndex);
    const names = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent ?? "");
    fireEvent.keyDown(menu, { key: "Escape" });
    return names;
  };

  it("shows one main button, the pen and the menu in every row", async () => {
    await showPage([
      untickedRow({ id: "inst_1" }),
      rowFixture({ id: "inst_2" }),
      untickedRow({ id: "inst_3", waitingRequestId: "request_3" }),
      { ...rowFixture({ id: "inst_4" }), waitingRequestId: "request_4" },
    ]);

    for (const rowIndex of [0, 1, 2, 3]) {
      expect(controlNamesOf(rowIndex)).toHaveLength(3);
    }
    expect([0, 1, 2, 3].map(mainActionOf)).toEqual([
      "Beri centang",
      "Cabut centang",
      "Buka",
      "Buka",
    ]);
    expect(menuItemNamesOf(0)).toEqual(["Moderasi", "Lihat log"]);
    expect(menuItemNamesOf(1)).toEqual(["Moderasi", "Lihat log"]);
    expect(menuItemNamesOf(2)).toEqual(["Moderasi", "Lihat log"]);
    expect(menuItemNamesOf(3)).toEqual(["Moderasi", "Lihat log", "Cabut centang"]);
  });

  it("opens Moderasi and Lihat log from the menu", async () => {
    await showPage([untickedRow({ waitingRequestId: "request_1" })]);

    const menu = openMenuOfRow(0);

    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Moderasi", "Lihat log"]);
    expect(items[0]?.getAttribute("href")).toBe(
      "/admin/moderation?cari=institusi&slug=komunitas-lama",
    );
  });

  it("links the waiting request in the Centang queue", async () => {
    await showPage([untickedRow({ waitingRequestId: "request_1" })]);

    expect(screen.getByRole("link", { name: "Buka" }).getAttribute("href")).toBe(
      "/admin/host-checks/centang/permintaan?institusi=komunitas-lama",
    );
  });
});

describe("the Beri centang dialog", () => {
  const openDialog = (): HTMLElement => {
    fireEvent.click(screen.getByRole("button", { name: "Beri centang" }));
    return screen.getByRole("dialog", { name: "Beri centang Komunitas Lama?" });
  };

  it("sends nothing without a reason and says the reason is required", async () => {
    await showPage([untickedRow()]);
    const dialog = openDialog();

    typeInto(dialog, /^Alasan memberi centang/, "   ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Beri centang" }));

    expect(await within(dialog).findByText("Alasan memberi centang wajib diisi.")).toBeTruthy();
    expect(fieldOf(dialog, /^Alasan memberi centang/).getAttribute("aria-invalid")).toBe("true");
    expect(verifyRequests()).toEqual([]);
  });

  it("gives the tick with the trimmed reason, says so and reads the list again", async () => {
    await showPage([untickedRow()]);
    const dialog = openDialog();

    typeInto(dialog, /^Alasan memberi centang/, "  Dikenal tim.  ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Beri centang" }));

    await waitFor(() => {
      expect(verifyRequests()).toEqual([
        {
          url: VERIFY_URL,
          method: "PATCH",
          body: { targetStatus: "verified", reason: "Dikenal tim." },
        },
      ]);
    });
    await waitFor(() => {
      const toast = screen.getByText("Centang diberikan.").closest("[data-toast-type]");
      expect(toast?.getAttribute("data-toast-type")).toBe("success");
    });
    await waitFor(() => {
      expect(listReads()).toHaveLength(2);
    });
  });

  it("says in the dialog that a request waits when the server refuses for that", async () => {
    await showPage([untickedRow()]);
    answerIdentity = () => refusal("institution_tick_request_waiting", 409);
    const dialog = openDialog();

    typeInto(dialog, /^Alasan memberi centang/, "Dikenal tim.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Beri centang" }));

    await waitFor(() => {
      expect(failureOf(dialog)).toBe(
        "Permintaan centang institusi ini masih menunggu. Putuskan permintaan itu di antrean Centang.",
      );
    });
    expect(listReads()).toHaveLength(1);
  });
});

describe("the Cabut centang dialog", () => {
  it("asks before removing a tick, removes it with its reason, and sends nothing without one", async () => {
    await showPage([rowFixture()]);
    fireEvent.click(screen.getByRole("button", { name: "Cabut centang" }));
    const dialog = screen.getByRole("dialog", { name: "Cabut centang Komunitas Lama?" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cabut centang" }));
    expect(await within(dialog).findByText("Alasan pencabutan wajib diisi.")).toBeTruthy();
    expect(verifyRequests()).toEqual([]);

    typeInto(dialog, /^Alasan pencabutan/, "Nama dipakai pihak lain.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cabut centang" }));

    await waitFor(() => {
      expect(verifyRequests()).toEqual([
        {
          url: VERIFY_URL,
          method: "PATCH",
          body: { targetStatus: "rejected", reason: "Nama dipakai pihak lain." },
        },
      ]);
    });
  });
});

describe("the name in the tick dialogs", () => {
  it("shows the name once in the remove dialog, in its title", async () => {
    await showPage([rowFixture()]);
    fireEvent.click(screen.getByRole("button", { name: "Cabut centang" }));
    const dialog = screen.getByRole("dialog", { name: "Cabut centang Komunitas Lama?" });

    expect(within(dialog).getAllByText(/Komunitas Lama/)).toHaveLength(1);
  });

  it("shows the name once in the give dialog, in its title", async () => {
    await showPage([untickedRow()]);
    fireEvent.click(screen.getByRole("button", { name: "Beri centang" }));
    const dialog = screen.getByRole("dialog", { name: "Beri centang Komunitas Lama?" });

    expect(within(dialog).getAllByText(/Komunitas Lama/)).toHaveLength(1);
  });
});

describe("the tick path column", () => {
  it("shows how each workspace won its tick", async () => {
    await showPage([
      rowFixture({ id: "inst_1", tickPath: "domain" }),
      rowFixture({ id: "inst_2", tickPath: "instagram" }),
      rowFixture({ id: "inst_3", tickPath: "documents" }),
      rowFixture({ id: "inst_4", tickPath: "staff" }),
      rowFixture({ id: "inst_5", tickPath: null }),
    ]);

    const cells = Array.from(document.querySelectorAll('td[data-label="Jalur centang"]'));
    expect(cells).toHaveLength(5);
    expect(cells.slice(0, 4).map((cell) => cell.textContent)).toEqual([
      "Email organisasi",
      "Media sosial",
      "Dokumen",
      "Keputusan staf",
    ]);
    expect(cells[4]?.getAttribute("data-empty")).toBe("true");
  });
});

describe("the rename pen", () => {
  it("names each rename pen after its institution", async () => {
    await showPage([
      rowFixture({ id: "inst_1" }),
      { ...rowFixture({ id: "inst_2", slug: "komunitas-baru" }), displayName: "Komunitas Baru" },
    ]);

    const firstPen = screen.getByRole("button", { name: "Ubah nama Komunitas Lama" });
    const secondPen = screen.getByRole("button", { name: "Ubah nama Komunitas Baru" });
    expect(firstPen.textContent).toBe("");
    expect(secondPen.textContent).toBe("");
  });
});

describe("the rename dialog", () => {
  it("renames a workspace through the identity route with the reason", async () => {
    await showPage([rowFixture()]);
    answerIdentity = () =>
      jsonResponse({
        institution: {
          institutionId: "inst_1",
          displayName: "Komunitas Baru",
          slug: "komunitas-baru",
        },
      });

    const dialog = openRenameDialog("Komunitas Lama");
    expect(fieldOf(dialog, /^Nama\b/).value).toBe("Komunitas Lama");
    expect(fieldOf(dialog, /^Alamat/).value).toBe("komunitas-lama");
    typeInto(dialog, /^Nama\b/, "Komunitas Baru");
    typeInto(dialog, /^Alamat/, "komunitas-baru");
    typeInto(dialog, /^Alasan/, "  Nama resmi dari akta.  ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan" }));

    await waitFor(() => {
      expect(identityRequests()).toEqual([
        {
          url: IDENTITY_URL,
          method: "PATCH",
          body: {
            displayName: "Komunitas Baru",
            slug: "komunitas-baru",
            reason: "Nama resmi dari akta.",
          },
        },
      ]);
    });
    await waitFor(() => {
      const toast = screen.getByText("Perubahan disimpan.").closest("[data-toast-type]");
      expect(toast?.getAttribute("data-toast-type")).toBe("success");
    });
    await waitFor(() => {
      expect(listReads()).toHaveLength(2);
    });
  });

  it("asks for a reason before renaming and shows each refusal of the identity route", async () => {
    await showPage([rowFixture()]);
    const dialog = openRenameDialog("Komunitas Lama");

    typeInto(dialog, /^Alasan/, "   ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan" }));
    expect(await within(dialog).findByText("Alasan wajib diisi.")).toBeTruthy();
    expect(fieldOf(dialog, /^Alasan/).getAttribute("aria-invalid")).toBe("true");
    expect(identityRequests()).toEqual([]);

    typeInto(dialog, /^Alasan/, "Nama resmi dari akta.");
    const answers: [Response, string][] = [
      [refusal("institution_rename_reason_required", 400), "Alasan wajib diisi."],
      [refusal("institution_invalid_value", 400), "Periksa nama dan alamat lalu coba lagi."],
      [
        refusal("institution_slug_reserved", 422),
        "Alamat ini tidak dapat digunakan. Pilih alamat lain.",
      ],
      [
        refusal("institution_display_name_reserved", 422),
        "Nama ini tidak dapat digunakan. Pilih nama lain.",
      ],
      [
        refusal("institution_slug_conflicts_with_username", 409),
        "Alamat ini sudah dipakai sebagai username. Pilih alamat lain.",
      ],
      [
        refusal("operator_actor_conflicted", 403),
        "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
      ],
      [
        refusal("verification_transition_conflict", 409),
        VERIFICATION_REFUSAL_COPY.verification_transition_conflict ?? "",
      ],
      [refusal("unknown_code", 500), "Nama gagal diubah. Coba lagi."],
    ];
    for (const [answer, text] of answers) {
      answerIdentity = () => answer.clone();
      fireEvent.click(within(dialog).getByRole("button", { name: "Simpan" }));
      await waitFor(() => {
        expect(failureOf(dialog)).toBe(text);
      });
    }

    answerIdentity = () => {
      throw new Error("offline");
    };
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan" }));
    await waitFor(() => {
      expect(failureOf(dialog)).toBe(NETWORK_ERROR_MESSAGE);
    });
    expect(listReads()).toHaveLength(1);
  });
});

describe("the search and the order of the list", () => {
  const listUrls = () =>
    sent.map((request) => request.url).filter((url) => url.startsWith("/api/admin/institutions?"));
  const field = () => screen.getByRole("combobox", { name: "Cari institusi" });

  it("asks the route for the typed words, for a picked institution by its slug, and in the chosen order", async () => {
    await showPage([rowFixture()]);

    fireEvent.change(field(), { target: { value: "komunitas lama" } });
    fireEvent.submit(field().closest("form") as HTMLFormElement);
    await waitFor(() =>
      expect(listUrls()).toContain("/api/admin/institutions?page=1&sort=newest&q=komunitas+lama"),
    );
    fireEvent.focus(field());
    const suggestion = await screen.findByRole("option", { name: /Komunitas Lama/ });
    fireEvent.click(suggestion);
    await waitFor(() =>
      expect(listUrls()).toContain(
        "/api/admin/institutions?page=1&sort=newest&slug=komunitas-lama",
      ),
    );
    fireEvent.click(document.getElementById("institution-sort") as HTMLElement);
    fireEvent.click(screen.getByRole("option", { name: "Nama (A–Z)" }));

    await waitFor(() =>
      expect(listUrls()).toContain("/api/admin/institutions?page=1&sort=name&slug=komunitas-lama"),
    );
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "1 institusi untuk “Komunitas Lama”Tampilkan semua",
      ),
    );
  });
});

describe("the pages of the list", () => {
  const pageOneRows = Array.from({ length: 20 }, (_, index) => ({
    ...rowFixture({ id: `inst_p1_${index}`, slug: `satu-${index}` }),
    displayName: `Satu ${index}`,
  }));
  const pageOf = (url: string): string | null =>
    new URL(url, "http://localhost").searchParams.get("page");

  it("shows page 1 when the last row of page 2 goes away", async () => {
    let lastRowGone = false;
    answerList = (url) => {
      if (pageOf(url) === "2") {
        return lastRowGone
          ? { institutions: [], total: 20, page: 2 }
          : { institutions: [untickedRow({ id: "inst_1" })], total: 21, page: 2 };
      }
      return { institutions: pageOneRows, total: lastRowGone ? 20 : 21, page: 1 };
    };
    await showPage([]);
    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
    await screen.findByRole("button", { name: "Beri centang" });
    expect(screen.getByText("21–21 dari 21")).toBeTruthy();

    lastRowGone = true;
    fireEvent.click(screen.getByRole("button", { name: "Beri centang" }));
    typeInto(
      screen.getByRole("dialog", { name: "Beri centang Komunitas Lama?" }),
      /^Alasan memberi centang/,
      "Dikenal tim.",
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Beri centang Komunitas Lama?" })).getByRole(
        "button",
        { name: "Beri centang" },
      ),
    );

    expect(await screen.findByText("Satu 0")).toBeTruthy();
    expect(screen.getByText("1–20 dari 20")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Beri centang" })).toBeNull();
    const reads = sent
      .map((request) => request.url)
      .filter((url) => url.startsWith("/api/admin/institutions?"))
      .map(pageOf);
    expect(reads).toEqual(["1", "2", "2", "1"]);
  });

  it("opens page 1 with the new rows when the rows choice changes on page 2", async () => {
    answerList = (url) => ({
      institutions: pageOf(url) === "2" ? [untickedRow()] : pageOneRows.slice(0, 5),
      total: 21,
      page: Number(pageOf(url)),
    });
    await showPage([]);
    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
    await screen.findByRole("button", { name: "Beri centang" });

    fireEvent.click(screen.getByRole("combobox", { name: /Baris per halaman/ }));
    fireEvent.click(screen.getByRole("option", { name: "5 baris" }));

    await waitFor(() =>
      expect(sent.map((request) => request.url).at(-1)).toBe(
        "/api/admin/institutions?page=1&sort=newest&baris=5",
      ),
    );
  });

  describe("while a page is being read", () => {
    const holdPages = (pages: string[]): ((page: string) => void) => {
      const releases = new Map<string, () => void>();
      const held = new Map<string, Promise<void>>();
      for (const page of pages) {
        held.set(page, new Promise<void>((resolve) => releases.set(page, resolve)));
      }
      waitBeforeListAnswer = (url) => held.get(pageOf(url) ?? "");
      return (page) => releases.get(page)?.();
    };

    const heldPage = (page: string) => {
      const release = holdPages([page]);
      return () => release(page);
    };

    const settleLateAnswers = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

    const rowNamed = (page: string): string => `Lembaga halaman ${page}`;

    const answerWithOneRowOfEachPage = () => {
      answerList = (url) => {
        const page = pageOf(url) ?? "1";
        const row = { ...rowFixture({ id: `inst_pg${page}`, slug: `hal-${page}` }) };
        return {
          institutions: [{ ...row, displayName: rowNamed(page) }],
          total: 60,
          page: Number(page),
        };
      };
    };

    const pressNextTwice = async () => {
      fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
      await waitFor(() => expect(readPages()).toEqual(["1", "2"]));
      fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
      await waitFor(() => expect(readPages()).toEqual(["1", "2", "3"]));
    };

    // The search box asks for its suggestions at /api/admin/institutions with sort=name, after a
    // delay, so on a slow machine that request is sent while a test is already running. Only the
    // list asks with sort=newest.
    const isListRead = (url: string): boolean =>
      url.startsWith("/api/admin/institutions?") &&
      new URL(url, "http://localhost").searchParams.get("sort") === "newest";

    const readPages = (): (string | null)[] =>
      sent
        .map((request) => request.url)
        .filter(isListRead)
        .map(pageOf);

    it("keeps the paging bar, with the arrow that was pressed focused, until the answer comes", async () => {
      answerList = (url) => ({
        institutions: pageOneRows,
        total: 60,
        page: Number(pageOf(url)),
      });
      await showPage([]);
      const next = screen.getByRole("button", { name: /Selanjutnya/ });
      next.focus();
      const release = heldPage("2");

      fireEvent.click(next);
      await waitFor(() => expect(readPages()).toEqual(["1", "2"]));

      expect(screen.getByText("Halaman 2 dari 3")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Selanjutnya/ })).toBe(next);
      expect(document.activeElement).toBe(next);

      release();
      await waitFor(() => expect(screen.queryByLabelText("Memuat institusi")).toBeNull());
      expect(screen.getByText("Halaman 2 dari 3")).toBeTruthy();
      expect(document.activeElement).toBe(next);
    });

    it("steps back to the last page only after the answer shows the page is past it", async () => {
      let rowGone = false;
      answerList = (url) => {
        if (pageOf(url) === "2") {
          rowGone = true;
          return { institutions: [], total: 20, page: 2 };
        }
        return { institutions: pageOneRows, total: rowGone ? 20 : 21, page: 1 };
      };
      await showPage([]);
      const release = heldPage("2");

      fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
      await waitFor(() => expect(readPages()).toEqual(["1", "2"]));

      expect(screen.getByText("Halaman 2 dari 2")).toBeTruthy();
      expect(screen.getByText("21–21 dari 21")).toBeTruthy();
      expect(readPages()).toEqual(["1", "2"]);

      release();
      await waitFor(() => expect(readPages()).toEqual(["1", "2", "1"]));
      expect(await screen.findByText("1–20 dari 20")).toBeTruthy();
    });

    it("never draws an empty state on the step back from an empty page", async () => {
      let lastRowGone = false;
      answerList = (url) => {
        if (pageOf(url) === "2") {
          lastRowGone = true;
          return { institutions: [], total: 20, page: 2 };
        }
        return { institutions: pageOneRows, total: lastRowGone ? 20 : 21, page: 1 };
      };
      await showPage([]);
      let drewEmptyState = false;
      const observer = new MutationObserver(() => {
        if (screen.queryByText(/^Belum ada institusi/)) drewEmptyState = true;
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      const release = heldPage("1");

      try {
        fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
        await waitFor(() => expect(readPages()).toEqual(["1", "2", "1"]));
        expect(screen.getByLabelText("Memuat institusi")).toBeTruthy();
        expect(screen.queryByText(/^Belum ada institusi/)).toBeNull();
        release();
        expect(await screen.findByText("Satu 0")).toBeTruthy();
      } finally {
        observer.disconnect();
      }

      expect(drewEmptyState).toBe(false);
    });

    it("shows the rows of page 3 under page 3 when the answer of page 2 comes after it", async () => {
      answerWithOneRowOfEachPage();
      await showPage([]);
      const release = holdPages(["2"]);

      await pressNextTwice();
      expect(await screen.findByText(rowNamed("3"))).toBeTruthy();
      release("2");
      await settleLateAnswers();

      expect(screen.getByText(rowNamed("3"))).toBeTruthy();
      expect(screen.queryByText(rowNamed("2"))).toBeNull();
      expect(screen.getByText("Halaman 3 dari 3")).toBeTruthy();
      expect(screen.queryByLabelText("Memuat institusi")).toBeNull();
    });

    it("keeps the waiting state until the newest read answers, whatever an older read has answered", async () => {
      answerWithOneRowOfEachPage();
      await showPage([]);
      const release = holdPages(["2", "3"]);

      await pressNextTwice();
      release("2");
      await settleLateAnswers();

      expect(screen.getByLabelText("Memuat institusi")).toBeTruthy();
      expect(screen.queryByText(rowNamed("2"))).toBeNull();
      expect(screen.queryByText(rowNamed("3"))).toBeNull();

      release("3");

      expect(await screen.findByText(rowNamed("3"))).toBeTruthy();
      expect(screen.queryByLabelText("Memuat institusi")).toBeNull();
      expect(screen.queryByText(rowNamed("2"))).toBeNull();
    });

    const FAILED_TITLE = "Daftar institusi belum dapat dimuat";
    const READ_REFUSED_MESSAGE = "Gagal memuat data institusi.";
    const READ_OFFLINE_MESSAGE = "Terjadi kesalahan saat memuat data.";

    const renderPage = () =>
      render(
        <UIPrimitivesProvider>
          <AdminInstitutionsPage />
        </UIPrimitivesProvider>,
      );

    it("ends the waiting and offers Muat ulang when page 2 comes back empty and the read of page 1 fails, and Muat ulang shows the rows", async () => {
      let lastRowGone = false;
      let pageOneFails = false;
      answerList = (url) => {
        if (pageOf(url) === "2") {
          lastRowGone = true;
          pageOneFails = true;
          return { institutions: [], total: 20, page: 2 };
        }
        return { institutions: pageOneRows, total: lastRowGone ? 20 : 21, page: 1 };
      };
      failListRead = (url) => (pageOf(url) === "1" && pageOneFails ? "refused" : null);
      await showPage([]);

      fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));

      expect(await screen.findByText(FAILED_TITLE)).toBeTruthy();
      expect(screen.getByText(READ_REFUSED_MESSAGE)).toBeTruthy();
      expect(screen.queryByLabelText("Memuat institusi")).toBeNull();
      expect(screen.queryByText("Satu 0")).toBeNull();
      expect(readPages()).toEqual(["1", "2", "1"]);

      pageOneFails = false;
      fireEvent.click(screen.getByRole("button", { name: "Muat ulang" }));

      expect(await screen.findByText("Satu 0")).toBeTruthy();
      expect(screen.queryByText(FAILED_TITLE)).toBeNull();
      expect(screen.getByText("1–20 dari 20")).toBeTruthy();
      expect(readPages()).toEqual(["1", "2", "1", "1"]);
    });

    it("shows the failed block and no waiting shape for an empty answer inside the range with a total above 0", async () => {
      answerList = () => ({ institutions: [], total: 5, page: 1 });
      renderPage();

      expect(await screen.findByText(FAILED_TITLE)).toBeTruthy();
      await settleLateAnswers();

      expect(screen.queryByLabelText("Memuat institusi")).toBeNull();
      expect(screen.queryByText(/^Belum ada institusi/)).toBeNull();
      expect(screen.getByRole("button", { name: "Muat ulang" })).toBeTruthy();
      expect(readPages()).toEqual(["1"]);
    });

    it("never draws the failed block and keeps the paging bar on the step back from an empty page", async () => {
      let lastRowGone = false;
      answerList = (url) => {
        if (pageOf(url) === "2") {
          lastRowGone = true;
          return { institutions: [], total: 20, page: 2 };
        }
        return { institutions: pageOneRows, total: lastRowGone ? 20 : 21, page: 1 };
      };
      await showPage([]);
      let drewFailedBlock = false;
      let lostPagingBar = false;
      const observer = new MutationObserver(() => {
        if (screen.queryByText(FAILED_TITLE)) drewFailedBlock = true;
        if (!screen.queryByRole("combobox", { name: /Baris per halaman/ })) lostPagingBar = true;
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      const release = heldPage("1");

      try {
        fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
        await waitFor(() => expect(readPages()).toEqual(["1", "2", "1"]));
        expect(screen.getByLabelText("Memuat institusi")).toBeTruthy();
        expect(screen.queryByText(FAILED_TITLE)).toBeNull();
        expect(screen.getByRole("combobox", { name: /Baris per halaman/ })).toBeTruthy();
        release();
        expect(await screen.findByText("Satu 0")).toBeTruthy();
      } finally {
        observer.disconnect();
      }

      expect(drewFailedBlock).toBe(false);
      expect(lostPagingBar).toBe(false);
    });

    it.each([
      ["an answer that is not ok", "refused", READ_REFUSED_MESSAGE],
      ["a read that throws", "offline", READ_OFFLINE_MESSAGE],
    ] as const)(
      "shows no message and changes nothing when an older read fails after the newest read answered, for %s",
      async (_kind, failure, message) => {
        answerWithOneRowOfEachPage();
        await showPage([]);
        failListRead = (url) => (pageOf(url) === "2" ? failure : null);
        const release = holdPages(["2"]);

        await pressNextTwice();
        expect(await screen.findByText(rowNamed("3"))).toBeTruthy();
        release("2");
        await settleLateAnswers();

        expect(screen.queryByText(message)).toBeNull();
        expect(screen.queryByText(FAILED_TITLE)).toBeNull();
        expect(screen.queryByLabelText("Memuat institusi")).toBeNull();
        expect(screen.getByText(rowNamed("3"))).toBeTruthy();
        expect(screen.getByText("Halaman 3 dari 3")).toBeTruthy();
      },
    );

    const stepBackFromEmptyPageWithoutAnEmptyState = async (narrowTheList: () => void) => {
      let lastRowGone = false;
      answerList = (url) => {
        if (pageOf(url) === "2") {
          lastRowGone = true;
          return { institutions: [], total: 20, page: 2 };
        }
        return { institutions: pageOneRows, total: lastRowGone ? 20 : 21, page: 1 };
      };
      await showPage([]);
      narrowTheList();
      await waitFor(() => expect(readPages()).toEqual(["1", "1"]));
      await waitFor(() => expect(screen.queryByLabelText("Memuat institusi")).toBeNull());
      let drewNoMatchState = false;
      const observer = new MutationObserver(() => {
        if (screen.queryByText("Belum ada institusi yang cocok")) drewNoMatchState = true;
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      const release = heldPage("1");

      try {
        fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/ }));
        await waitFor(() => expect(readPages()).toEqual(["1", "1", "2", "1"]));
        expect(screen.getByLabelText("Memuat institusi")).toBeTruthy();
        expect(screen.queryByText("Belum ada institusi yang cocok")).toBeNull();
        release();
        expect(await screen.findByRole("link", { name: "Buka institusi Satu 0" })).toBeTruthy();
      } finally {
        observer.disconnect();
      }

      expect(drewNoMatchState).toBe(false);
    };

    it("never draws Belum ada institusi yang cocok on the step back from an empty page under a search", async () => {
      await stepBackFromEmptyPageWithoutAnEmptyState(() => {
        const field = screen.getByRole("combobox", { name: "Cari institusi" });
        fireEvent.change(field, { target: { value: "satu" } });
        fireEvent.submit(field.closest("form") as HTMLFormElement);
      });
    });

    it("never draws Belum ada institusi yang cocok on the step back from an empty page under a status filter", async () => {
      await stepBackFromEmptyPageWithoutAnEmptyState(() => {
        fireEvent.click(document.getElementById("institution-status-filter") as HTMLElement);
        fireEvent.click(screen.getByRole("option", { name: "Terverifikasi" }));
      });
    });
  });
});
