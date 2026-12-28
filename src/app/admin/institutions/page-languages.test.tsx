// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import AdminInstitutionsPage from "./page";

const rowFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "inst_1",
  displayName: "Komunitas Lama",
  slug: "komunitas-lama",
  verificationStatus: "verified",
  tickPath: null as string | null,
  verifiedAt: null,
  rejectedAt: null,
  rejectionReason: null as string | null,
  createdAt: "2026-10-01T03:00:00.000Z",
  adminEmail: "rina@acme.example",
  isSuspended: false,
  waitingRequestId: null as string | null,
  ...overrides,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let rows: ReturnType<typeof rowFixture>[] = [];
let listAnswer: () => Response | Promise<Response>;
let verifyAnswer: () => Response | Promise<Response>;
let identityAnswer: () => Response | Promise<Response>;
let auditAnswer: () => Response;

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/admin/institutions?")) return listAnswer();
    if (url.endsWith("/verify")) return verifyAnswer();
    if (url.endsWith("/identity")) return identityAnswer();
    return auditAnswer();
  }),
);

beforeEach(() => {
  rows = [];
  listAnswer = () => json({ institutions: rows, total: rows.length, page: 1 });
  verifyAnswer = () => json({});
  identityAnswer = () => json({});
  auditAnswer = () => json({ entries: [] });
});

afterEach(() => {
  cleanup();
});

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const showIn = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <AdminInstitutionsPage />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const showRows = async (language: AppLanguage, items: ReturnType<typeof rowFixture>[]) => {
  rows = items;
  showIn(language);
  await screen.findByRole("region", { name: language === "en" ? "Institutions" : "Institusi" });
};

const textsOf = (selector: string): (string | null)[] =>
  Array.from(document.querySelectorAll(selector)).map((element) => element.textContent);

const badgesOfRows = () =>
  Array.from(document.querySelectorAll('td[data-label="Status"]')).map((cell) =>
    Array.from(cell.querySelectorAll(".status-badge")).map((badge) => badge.textContent),
  );

const openMenu = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: `More actions for ${name}` }));
  return screen.getByRole("menu");
};

describe("the list of institutions on an English page", () => {
  it("names the page, the columns, the search and the order of the list", async () => {
    // More rows than one page holds, so the paging is drawn.
    listAnswer = () => json({ institutions: rows, total: 40, page: 1 });
    await showRows("en", [rowFixture({ tickPath: "domain" })]);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Institutions");
    expect(
      screen.getByText("The list of registered institutions and the audit trail of their status."),
    ).toBeTruthy();
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Name", "Admin", "Status", "Checkmark path", "Registered", "Actions"]);
    const search = screen.getByRole("combobox", { name: "Search institutions" });
    expect(search.getAttribute("placeholder")).toBe("Institution name or slug");
    expect(screen.getByText("Sort")).toBeTruthy();
    expect(screen.getByText("Newest to join")).toBeTruthy();
    expect(screen.getByText("All institutions")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Institution pages" })).toBeTruthy();
  });

  it("links an institution to its English page and names the controls of its row", async () => {
    await showRows("en", [rowFixture()]);

    const link = screen.getByRole("link", { name: "Open institution Komunitas Lama" });
    expect(link.getAttribute("href")).toBe("/en/institution/komunitas-lama");
    expect(screen.getByRole("button", { name: "Change the name of Komunitas Lama" })).toBeTruthy();
    const items = within(openMenu("Komunitas Lama"))
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    expect(items).toEqual(["Moderation", "View log"]);
  });

  it("keeps the plain address on an Indonesian page", async () => {
    await showRows("id", [rowFixture()]);

    const link = screen.getByRole("link", { name: "Buka institusi Komunitas Lama" });
    expect(link.getAttribute("href")).toBe("/institution/komunitas-lama");
  });

  it("names the status badges and the tick paths", async () => {
    await showRows("en", [
      rowFixture({ id: "a", tickPath: "domain" }),
      rowFixture({ id: "b", verificationStatus: "pending_verification", tickPath: "instagram" }),
      rowFixture({ id: "c", verificationStatus: "under_review", tickPath: "documents" }),
      rowFixture({ id: "d", verificationStatus: "rejected", tickPath: "staff" }),
      rowFixture({ id: "e", isSuspended: true, waitingRequestId: "request_1" }),
    ]);

    expect(badgesOfRows()).toEqual([
      ["Checkmark"],
      ["No checkmark yet"],
      ["Under review"],
      ["Rejected"],
      ["Checkmark", "Suspended", "Waiting"],
    ]);
    expect(textsOf('td[data-label="Checkmark path"]').slice(0, 4)).toEqual([
      "Organization email",
      "Social media",
      "Documents",
      "Staff decision",
    ]);
  });

  it("names the row buttons of a waiting, ticked and unticked institution", async () => {
    await showRows("en", [
      rowFixture({ id: "a", waitingRequestId: "request_1", verificationStatus: "under_review" }),
      rowFixture({ id: "b" }),
      rowFixture({ id: "c", verificationStatus: "pending_verification" }),
    ]);

    expect(screen.getByRole("link", { name: "Open" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove checkmark" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Give checkmark" })).toBeTruthy();
  });

  it("names the history of an institution, with each status and a system actor", async () => {
    const entry = (id: string, fromStatus: string, toStatus: string, actor: object) => ({
      id,
      fromStatus,
      toStatus,
      reason: null,
      createdAt: "2026-11-02T03:00:00.000Z",
      actorUserId: null,
      actorName: null,
      actorUsername: null,
      ...actor,
    });
    auditAnswer = () =>
      json({
        entries: [
          entry("1", "pending_verification", "under_review", {}),
          entry("2", "verified", "rejected", { actorUserId: "u1", actorName: "Rina Staf" }),
        ],
      });
    await showRows("en", [rowFixture()]);

    fireEvent.click(within(openMenu("Komunitas Lama")).getByRole("menuitem", { name: "View log" }));

    const history = await screen.findByRole("table", { name: "Status history of Komunitas Lama" });
    const headers = within(history)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual(["From", "To", "Reason", "Actor", "Time"]);
    const cellsOf = (label: string) =>
      Array.from(history.querySelectorAll(`td[data-label="${label}"]`)).map(
        (cell) => cell.textContent,
      );
    expect(cellsOf("From")).toEqual(["Waiting for verification", "Verified"]);
    expect(cellsOf("To")).toEqual(["Being reviewed", "Rejected"]);
    expect(cellsOf("Actor")).toEqual(["System", "Rina Staf"]);
    expect(
      within(openMenu("Komunitas Lama")).getByRole("menuitem", { name: "Close log" }),
    ).toBeTruthy();
  });

  it("says that an institution has no history", async () => {
    await showRows("en", [rowFixture()]);

    fireEvent.click(within(openMenu("Komunitas Lama")).getByRole("menuitem", { name: "View log" }));

    expect(await screen.findByText("No audit log yet.")).toBeTruthy();
  });

  const storedNotes = [
    "Ditutup karena centang institusi dicabut atau ditolak staf. Centang hanya dapat didapat lagi lewat dokumen.",
    "Nama institusi diubah.",
    "Berkas buram",
  ];
  const englishNotes = [
    "Closed because staff removed or turned down the checkmark of the institution. The checkmark can only be earned again through documents.",
    "The institution name was changed.",
    "Berkas buram",
  ];

  it.each([
    ["en", englishNotes],
    ["id", storedNotes],
  ] as const)("shows a stored note of the server in %s", async (language, expected) => {
    auditAnswer = () =>
      json({
        entries: storedNotes.map((reason, index) => ({
          id: String(index),
          fromStatus: "verified",
          toStatus: "rejected",
          reason,
          createdAt: "2026-11-02T03:00:00.000Z",
          actorUserId: null,
          actorName: null,
          actorUsername: null,
        })),
      });
    await showRows(
      language,
      storedNotes.map((note, index) => rowFixture({ id: `i${index}`, rejectionReason: note })),
    );

    expect(textsOf(".admin-rejection-reason")).toEqual(expected);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: language === "en" ? /^More actions for/ : /^Aksi lainnya untuk/,
      })[0]!,
    );
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: language === "en" ? "View log" : "Lihat log",
      }),
    );
    const reasonLabel = language === "en" ? "Reason" : "Alasan";
    await waitFor(() => expect(textsOf(`td[data-label="${reasonLabel}"]`)).toEqual(expected));
  });
});

describe("the suggestions, empty states and failures on an English page", () => {
  it("names the kind of a suggestion and counts what a search keeps", async () => {
    await showRows("en", [rowFixture()]);
    const search = screen.getByRole("combobox", { name: "Search institutions" });
    fireEvent.change(search, { target: { value: "Komunitas" } });

    const option = await screen.findByRole("option", { name: /Komunitas Lama/ });
    expect(option.textContent).toBe("InstitutionKomunitas Lamakomunitas-lama");
    fireEvent.submit(search.closest("form") as HTMLFormElement);

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("1 institution for “Komunitas”Show all"),
    );
  });

  it("counts several institutions in the plural", async () => {
    await showRows("en", [rowFixture({ id: "a" }), rowFixture({ id: "b" })]);
    const search = screen.getByRole("combobox", { name: "Search institutions" });
    fireEvent.change(search, { target: { value: "Komunitas" } });

    fireEvent.submit(search.closest("form") as HTMLFormElement);

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("2 institutions for “Komunitas”Show all"),
    );
  });

  it("names the loading state", () => {
    listAnswer = () => new Promise<Response>(() => {});
    showIn("en");

    expect(document.querySelector(".content-section")?.getAttribute("aria-label")).toBe(
      "Loading institutions",
    );
  });

  it("says that there is no institution", async () => {
    showIn("en");

    expect(await screen.findByText("No institutions yet")).toBeTruthy();
    expect(screen.getByText("Institutions that register appear here.")).toBeTruthy();
  });

  it("says that nothing matches and offers to clear the filters", async () => {
    showIn("en");
    await screen.findByText("No institutions yet");
    const search = screen.getByRole("combobox", { name: "Search institutions" });
    fireEvent.change(search, { target: { value: "zzz" } });
    fireEvent.submit(search.closest("form") as HTMLFormElement);

    expect(await screen.findByText("No matching institutions yet")).toBeTruthy();
    expect(
      screen.getByText("Change the search or the status filter to see other institutions."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });

  it.each([
    [
      "a refused read",
      () => json({}, 403),
      "Access denied. This page is only for the Platform Operations team.",
    ],
    ["a failed read", () => json({}, 500), "Could not load the institution data."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Something went wrong while loading the data.",
    ],
  ])("says so after %s", async (_name, answer, message) => {
    listAnswer = answer;
    showIn("en");

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText("The institution list cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });
});

const openTickDialog = async (language: AppLanguage, buttonName: string) => {
  fireEvent.click(await screen.findByRole("button", { name: buttonName }));
  return screen.getByRole("dialog");
};

const typeReason = (dialog: HTMLElement) => {
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Alasan uji" } });
};

const failureOf = (dialog: HTMLElement) => dialog.querySelector(".modal-failure")?.textContent;

describe("the tick pop-up on an English page", () => {
  it.each([
    [
      "give",
      { verificationStatus: "pending_verification" },
      "Give checkmark",
      "Give Komunitas Lama the checkmark?",
      "Reason for giving the checkmark",
      "A reason for giving the checkmark is required.",
      "Checkmark given.",
    ],
    [
      "remove",
      { verificationStatus: "verified" },
      "Remove checkmark",
      "Remove the checkmark from Komunitas Lama?",
      "Reason for removal",
      "A reason for removal is required.",
      "Checkmark removed.",
    ],
  ])(
    "asks for the reason of %s and confirms it",
    async (_decision, overrides, button, title, reasonLabel, missing, success) => {
      await showRows("en", [rowFixture(overrides)]);
      const dialog = await openTickDialog("en", button);

      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      expect(within(dialog).getByText(reasonLabel)).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
      expect(await within(dialog).findByText(missing)).toBeTruthy();

      typeReason(dialog);
      fireEvent.click(within(dialog).getByRole("button", { name: button }));

      expect(await screen.findByText(success)).toBeTruthy();
    },
  );

  it("warns what removing the checkmark does", async () => {
    await showRows("en", [rowFixture()]);
    const dialog = await openTickDialog("en", "Remove checkmark");

    expect(dialog.textContent).toContain(
      "This institution will lose its verified status, and its owner can send new documents. Competitions that are already published stay published. Use a suspension if this institution has to stop operating.",
    );
  });

  it("says that the request did not reach the server", async () => {
    verifyAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    await showRows("en", [rowFixture()]);
    const dialog = await openTickDialog("en", "Remove checkmark");
    typeReason(dialog);

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove checkmark" }));

    await waitFor(() =>
      expect(failureOf(dialog)).toBe("Could not send the request because of a connection problem."),
    );
  });
});

const openRenameDialog = async (language: AppLanguage) => {
  const name = language === "en" ? "Change the name of" : "Ubah nama";
  fireEvent.click(await screen.findByRole("button", { name: `${name} Komunitas Lama` }));
  return screen.getByRole("dialog", { name: language === "en" ? "Change name" : "Ubah nama" });
};

const submitRename = (dialog: HTMLElement, language: AppLanguage) => {
  fireEvent.change(within(dialog).getAllByRole("textbox")[2]!, { target: { value: "Uji" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: language === "en" ? "Save" : "Simpan" }),
  );
};

describe("the rename pop-up on an English page", () => {
  it("names its fields and buttons and asks for a reason", async () => {
    await showRows("en", [rowFixture()]);
    const dialog = await openRenameDialog("en");

    for (const label of ["Name", "Address", "Reason"]) {
      expect(within(dialog).getByText(label)).toBeTruthy();
    }
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("A reason is required.")).toBeTruthy();
  });

  it("confirms a saved change", async () => {
    await showRows("en", [rowFixture()]);
    const dialog = await openRenameDialog("en");

    submitRename(dialog, "en");

    expect(await screen.findByText("Changes saved.")).toBeTruthy();
  });
});

const conflictId =
  "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.";
const conflictEn =
  "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.";
const staffClosureId =
  "Centang institusi ini dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.";
const staffClosureEn =
  "The checkmark of this institution was removed or turned down by staff, so the checkmark can only be earned again through documents.";
const automaticClosureId =
  "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.";
const automaticClosureEn =
  "The checkmark of this institution was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time, so the checkmark can only be earned again through documents.";
const payloadId = "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";
const payloadEn = "The request cannot be processed. Reload the page, then try again.";
const notFoundId = "Institusi tidak ditemukan. Muat ulang halaman lalu coba lagi.";
const notFoundEn = "The institution was not found. Reload the page, then try again.";

// code, cause, Indonesian, English
const verificationRefusals: Array<[string, string | undefined, string, string]> = [
  [
    "operator_actor_conflicted",
    undefined,
    "Anda tidak dapat memutuskan verifikasi institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot decide the verification of this institution because your account has requested its verification, been invited to it or been a member of it.",
  ],
  [
    "operator_actor_not_found",
    undefined,
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    undefined,
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    undefined,
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  ["invalid_payload", undefined, payloadId, payloadEn],
  ["verification_invalid_payload", undefined, payloadId, payloadEn],
  ["verification_reason_required", undefined, "Alasan wajib diisi.", "A reason is required."],
  [
    "institution_tick_request_waiting",
    undefined,
    "Permintaan centang institusi ini masih menunggu. Putuskan permintaan itu di antrean Centang.",
    "A checkmark request of this institution is still waiting. Decide that request in the Checkmark queue.",
  ],
  ["verification_not_found", undefined, notFoundId, notFoundEn],
  ["institution_not_found", undefined, notFoundId, notFoundEn],
  [
    "institution_verification_not_applicable",
    undefined,
    "Institusi personal tidak memiliki verifikasi dokumen untuk ditinjau.",
    "A personal institution has no document verification to review.",
  ],
  [
    "verification_invalid_transition",
    undefined,
    "Status verifikasi ini tidak dapat diubah ke pilihan tersebut. Muat ulang halaman untuk melihat status terbaru.",
    "This verification status cannot be changed to that choice. Reload the page to see the latest status.",
  ],
  [
    "verification_transition_conflict",
    undefined,
    "Status verifikasi sudah berubah. Muat ulang halaman lalu coba lagi.",
    "The verification status has already changed. Reload the page, then try again.",
  ],
  [
    "submission_not_found",
    undefined,
    "Pengajuan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "The request was not found. Reload the page, then try again.",
  ],
  [
    "submission_already_reviewed",
    undefined,
    "Pengajuan ini sudah ditinjau. Muat ulang halaman untuk melihat hasilnya.",
    "This request has already been reviewed. Reload the page to see the result.",
  ],
  ["institution_tick_closed_needs_documents", "staff", staffClosureId, staffClosureEn],
  ["institution_tick_closed_needs_documents", "automatic", automaticClosureId, automaticClosureEn],
  ["institution_tick_path_a_closed", "staff", staffClosureId, staffClosureEn],
  ["institution_tick_path_a_closed", "automatic", automaticClosureId, automaticClosureEn],
  [
    "institution_tick_live_paid_competition",
    undefined,
    "Institusi ini punya lomba berbayar yang sedang tayang, jadi centang hanya bisa didapat lagi lewat dokumen agar staf memeriksa namanya.",
    "This institution has a published paid competition, so the checkmark can only be earned again through documents, so that staff check its name.",
  ],
  [
    "institution_name_proof_needs_documents",
    undefined,
    "Selama bukti nama berjalan, nama institusi hanya dapat dibuktikan lewat dokumen. Kirim dokumen sebelum batas waktunya.",
    "While a name proof is running, the name of the institution can only be proven through documents. Send the documents before the deadline.",
  ],
  [
    "institution_name_check_reason_required",
    undefined,
    "Tulis alasan menerima nama ini, karena bukti nama sedang berjalan.",
    "Write the reason for accepting this name, because a name proof is running.",
  ],
  [
    "institution_name_check_not_applicable",
    undefined,
    "Institusi ini tidak lagi perlu diperiksa namanya. Muat ulang halaman untuk melihat antrean terbaru.",
    "The name of this institution no longer needs to be checked. Reload the page to see the latest queue.",
  ],
  [
    "institution_name_proof_running",
    undefined,
    "Bukti nama institusi ini sudah berjalan. Muat ulang halaman untuk melihat antrean terbaru.",
    "The name proof of this institution is already running. Reload the page to see the latest queue.",
  ],
  [
    "institution_name_check_reason_invalid",
    undefined,
    "Isi alasan, maksimal 1000 karakter.",
    "Enter a reason, up to 1,000 characters.",
  ],
  [
    "a_code_with_no_sentence",
    undefined,
    "Centang gagal dicabut. Coba lagi.",
    "Could not remove the checkmark. Try again.",
  ],
  // A sentence any route can send reads in the language of the page.
  [
    "rate_limited",
    undefined,
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    "Too many requests. Try again in a few minutes.",
  ],
  [
    "unauthenticated",
    undefined,
    "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
    "Your session has ended. Sign in again, then try again.",
  ],
  [
    "account_suspended",
    undefined,
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "account_state_unavailable",
    undefined,
    "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
    "The status of your account cannot be checked yet. Try again in a moment.",
  ],
  [
    "forbidden",
    undefined,
    "Anda tidak punya akses untuk tindakan ini.",
    "You do not have access to this action.",
  ],
  [
    "mfa_enrolment_required",
    undefined,
    "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Turn on two-step verification first to continue.",
  ],
  [
    "mfa_challenge_required",
    undefined,
    "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Complete two-step verification first to continue.",
  ],
];

const renameRefusals: Array<[string, string, string]> = [
  ["institution_rename_reason_required", "Alasan wajib diisi.", "A reason is required."],
  ["institution_invalid_payload", payloadId, payloadEn],
  [
    "institution_invalid_value",
    "Periksa nama dan alamat lalu coba lagi.",
    "Check the name and the address, then try again.",
  ],
  [
    "institution_slug_reserved",
    "Alamat ini tidak dapat digunakan. Pilih alamat lain.",
    "This address cannot be used. Choose another address.",
  ],
  [
    "institution_display_name_reserved",
    "Nama ini tidak dapat digunakan. Pilih nama lain.",
    "This name cannot be used. Choose another name.",
  ],
  [
    "institution_slug_conflicts_with_username",
    "Alamat ini sudah dipakai sebagai username. Pilih alamat lain.",
    "This address is already used as a username. Choose another address.",
  ],
  ["operator_actor_conflicted", conflictId, conflictEn],
  [
    "operator_actor_not_found",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "a_code_with_no_sentence",
    "Nama gagal diubah. Coba lagi.",
    "Could not change the name. Try again.",
  ],
];

const pageIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <AdminInstitutionsPage />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const readCount = () => vi.mocked(fetch).mock.calls.length;

describe("a change of the language on the list of institutions", () => {
  it("reads nothing again, keeps the log open and shows the new language", async () => {
    rows = [rowFixture()];
    const { rerender } = render(pageIn("en"));
    await screen.findByRole("region", { name: "Institutions" });
    const search = screen.getByRole("combobox", { name: "Search institutions" });
    fireEvent.change(search, { target: { value: "Komunitas" } });
    await screen.findByRole("option", { name: /Komunitas Lama/ });
    fireEvent.click(within(openMenu("Komunitas Lama")).getByRole("menuitem", { name: "View log" }));
    await screen.findByText("No audit log yet.");
    const readsBefore = readCount();

    rerender(pageIn("id"));
    // Longer than the pause after typing, so a read of the suggestions would have been sent.
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));

    expect(readCount()).toBe(readsBefore);
    expect(screen.getByText("Belum ada log audit.")).toBeTruthy();
    expect(screen.getByRole("option", { name: /Komunitas Lama/ }).textContent).toBe(
      "InstitusiKomunitas Lamakomunitas-lama",
    );
  });

  it("says a failure of a read in the language of the moment it fails", async () => {
    let answerList: (response: Response) => void = () => {};
    listAnswer = () =>
      new Promise<Response>((resolve) => {
        answerList = resolve;
      });
    const { rerender } = render(pageIn("en"));

    rerender(pageIn("id"));
    await act(async () => answerList(json({}, 500)));

    expect(await screen.findByText("Gagal memuat data institusi.")).toBeTruthy();
  });
});

const bothLanguages = (indonesian: string, english: string) =>
  [
    ["id", indonesian],
    ["en", english],
  ] as const;

describe("every refusal in both languages", () => {
  const namedRefusals = verificationRefusals.map(
    ([code, cause, indonesian, english]) =>
      [
        cause === undefined ? code : `${code} by ${cause}`,
        code,
        cause,
        indonesian,
        english,
      ] as const,
  );

  it.each(namedRefusals)(
    "says the refusal %s of a tick decision",
    async (_name, code, cause, indonesian, english) => {
      const details = cause === undefined ? undefined : { cause };
      verifyAnswer = () => json({ error: { code, details } }, 409);

      for (const [language, sentence] of bothLanguages(indonesian, english)) {
        const button = language === "en" ? "Remove checkmark" : "Cabut centang";
        await showRows(language, [rowFixture()]);
        const dialog = await openTickDialog(language, button);
        typeReason(dialog);
        fireEvent.click(within(dialog).getByRole("button", { name: button }));
        await waitFor(() => expect(failureOf(dialog)).toBe(sentence));
        cleanup();
      }
    },
  );

  it.each(renameRefusals)("says the refusal %s of a rename", async (code, indonesian, english) => {
    identityAnswer = () => json({ error: { code } }, 409);

    for (const [language, sentence] of bothLanguages(indonesian, english)) {
      await showRows(language, [rowFixture()]);
      const dialog = await openRenameDialog(language);
      submitRename(dialog, language);
      await waitFor(() => expect(failureOf(dialog)).toBe(sentence));
      cleanup();
    }
  });
});

describe("a refusal that any route can send, on a rename", () => {
  it("is said in English", async () => {
    identityAnswer = () => json({ error: { code: "unauthenticated" } }, 401);
    await showRows("en", [rowFixture()]);
    const dialog = await openRenameDialog("en");

    submitRename(dialog, "en");

    await waitFor(() =>
      expect(failureOf(dialog)).toBe("Your session has ended. Sign in again, then try again."),
    );
  });
});

describe("a deleted institution and account on the list of institutions", () => {
  const deletedRow = () => rowFixture({ displayName: "Institusi dihapus" });

  it.each([
    ["id", "Institusi dihapus", "Buka institusi", "Ubah nama", "Aksi lainnya untuk"],
    ["en", "Deleted institution", "Open institution", "Change the name of", "More actions for"],
  ] as const)(
    "names the row and its controls in %s",
    async (language, shownName, openLead, renameLead, moreLead) => {
      await showRows(language, [deletedRow()]);

      const link = screen.getByRole("link", { name: `${openLead} ${shownName}` });
      expect(link.textContent).toBe(shownName);
      expect(screen.getByRole("button", { name: `${renameLead} ${shownName}` })).toBeTruthy();
      expect(screen.getByRole("button", { name: `${moreLead} ${shownName}` })).toBeTruthy();
    },
  );

  it.each([
    ["id", "Cabut centang", "Cabut centang Institusi dihapus?"],
    ["en", "Remove checkmark", "Remove the checkmark from Deleted institution?"],
  ] as const)("names it in the tick pop-up in %s", async (language, buttonName, title) => {
    await showRows(language, [deletedRow()]);

    fireEvent.click(screen.getByRole("button", { name: buttonName }));

    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
  });

  const answerHistoryByDeletedAccount = () => {
    const entry = {
      id: "1",
      fromStatus: "verified",
      toStatus: "rejected",
      reason: null,
      createdAt: "2026-11-02T03:00:00.000Z",
      actorUserId: "u1",
      actorName: "Akun dihapus",
      actorUsername: null,
    };
    auditAnswer = () => json({ entries: [entry] });
  };

  const openHistory = (menuName: string | RegExp, logName: string) => {
    fireEvent.click(screen.getByRole("button", { name: menuName }));
    fireEvent.click(screen.getByRole("menuitem", { name: logName }));
  };

  it.each([
    ["id", /^Aksi lainnya untuk /, "Lihat log", "Riwayat status Institusi dihapus"],
    ["en", /^More actions for /, "View log", "Status history of Deleted institution"],
  ] as const)("names it over its history in %s", async (language, menuName, logName, tableName) => {
    answerHistoryByDeletedAccount();
    await showRows(language, [deletedRow()]);

    openHistory(menuName, logName);

    expect(await screen.findByRole("table", { name: tableName })).toBeTruthy();
  });

  it.each([
    [
      "id",
      "Aksi lainnya untuk Komunitas Lama",
      "Lihat log",
      "Riwayat status Komunitas Lama",
      "Akun dihapus",
    ],
    [
      "en",
      "More actions for Komunitas Lama",
      "View log",
      "Status history of Komunitas Lama",
      "Deleted account",
    ],
  ] as const)(
    "names a deleted actor in the history in %s",
    async (language, menuName, logName, tableName, actorName) => {
      answerHistoryByDeletedAccount();
      await showRows(language, [rowFixture()]);

      openHistory(menuName, logName);

      const history = await screen.findByRole("table", { name: tableName });
      const actorCells = Array.from(history.querySelectorAll("tbody td")).map(
        (cell) => cell.textContent,
      );
      expect(actorCells).toContain(actorName);
    },
  );

  it.each([
    ["id", "Cari institusi", "Institusi dihapus"],
    ["en", "Search institutions", "Deleted institution"],
  ] as const)("names it in a suggestion in %s", async (language, searchName, shownName) => {
    await showRows(language, [deletedRow()]);

    const search = screen.getByRole("combobox", { name: searchName });
    fireEvent.change(search, { target: { value: "dele" } });

    const option = await screen.findByRole("option", { name: new RegExp(shownName) });
    expect(option.textContent).toContain(shownName);
  });

  const addressesAsked = (): string[] => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

  it.each([
    [
      "id",
      "Cari institusi",
      "Cari",
      "Institusi dihapus",
      "1 institusi untuk “Institusi dihapus”Tampilkan semua",
    ],
    [
      "en",
      "Search institutions",
      "Search",
      "Deleted institution",
      "1 institution for “Deleted institution”Show all",
    ],
  ] as const)(
    "searches a picked suggestion by the stored name in %s",
    async (language, searchName, buttonName, shownName, countLine) => {
      await showRows(language, [deletedRow()]);
      const search = screen.getByRole("combobox", { name: searchName }) as HTMLInputElement;
      fireEvent.change(search, { target: { value: "dele" } });
      fireEvent.click(await screen.findByRole("option", { name: new RegExp(shownName) }));
      vi.mocked(fetch).mockClear();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));

      await waitFor(() =>
        expect(addressesAsked()).toContain(
          "/api/admin/institutions?page=1&sort=newest&q=Institusi+dihapus",
        ),
      );
      expect(search.value).toBe(shownName);
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe(countLine));
    },
  );

  it.each([
    ["id", "Cari institusi", "Cari"],
    ["en", "Search institutions", "Search"],
  ] as const)(
    "searches any other text as typed in %s",
    async (language, searchName, buttonName) => {
      await showRows(language, [deletedRow()]);
      const search = screen.getByRole("combobox", { name: searchName });
      fireEvent.change(search, { target: { value: "Komunitas Lama" } });
      vi.mocked(fetch).mockClear();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));

      await waitFor(() =>
        expect(addressesAsked()).toContain(
          "/api/admin/institutions?page=1&sort=newest&q=Komunitas+Lama",
        ),
      );
    },
  );
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

describe("the note on which language to write in, on the list of institutions", () => {
  it("describes the reason of removing the checkmark, beside its error", async () => {
    await showRows("en", [rowFixture()]);
    const dialog = await openTickDialog("en", "Remove checkmark");
    expect(within(dialog).getByRole("textbox", { description: LANGUAGE_NOTE })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove checkmark" }));

    const description = `${LANGUAGE_NOTE} A reason for removal is required.`;
    expect(await within(dialog).findByRole("textbox", { description })).toBeTruthy();
  });

  it("leaves the reason of removing the checkmark without it in Indonesian", async () => {
    await showRows("id", [rowFixture()]);

    const dialog = await openTickDialog("id", "Cabut centang");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
  });

  it("is not on the reason of giving the checkmark", async () => {
    await showRows("en", [rowFixture({ verificationStatus: "pending_verification" })]);

    const dialog = await openTickDialog("en", "Give checkmark");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
  });

  it("describes the reason of a rename, and neither the name nor the address", async () => {
    await showRows("en", [rowFixture()]);

    const dialog = await openRenameDialog("en");

    const [name, address, reason] = within(dialog).getAllByRole("textbox");
    const description = `${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description })).toBe(reason);
    expect(within(dialog).getAllByText(LANGUAGE_NOTE)).toHaveLength(1);
    expect(name!.getAttribute("aria-describedby")).toBeNull();
    expect(address!.getAttribute("aria-describedby")).toBeNull();
  });

  it("leaves the reason of a rename without it on an Indonesian page", async () => {
    await showRows("id", [rowFixture()]);

    const dialog = await openRenameDialog("id");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
  });
});
