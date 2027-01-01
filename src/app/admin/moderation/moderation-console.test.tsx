// @vitest-environment jsdom
//
// THE TWO USER-PANEL ACTIONS THAT WRITE, AND WHAT THE OPERATOR IS TOLD BEFORE THEY DO.
//
// Both actions are destructive and neither is undoable through this console: one raises an account's
// recruiter tier, the other de-identifies the account permanently. What the operator sees before
// confirming is the whole of their protection, so the confirmation text and the refusal text are
// asserted here word for word rather than matched loosely.
//
// The refusals are a TABLE, one row per code the route can answer with, because the failure this
// file exists to catch is a single map entry going missing: the console would then print
// `deidentify_last_owner: <server prose>` — the raw code — at an operator who has no idea what it
// means, and nothing else in the repo would notice.
//
// PROVIDERS, NOT HOOK MOCKS. `src/components/finance/organiser-payment-queue.test.tsx` renders a
// component that calls `useModal` and `useToast` inside the real `UIPrimitivesProvider`, and its
// header says why it mocks nothing but the router. That is the same choice here and the same reason:
// the modal's title, body and confirm label are what this file asserts, and a stubbed `useModal`
// would leave those assertions measuring the stub.

import { describe, expect, it, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { ParticipantRemovalLogItem } from "@/components/admin/competition-removal-log";
import { ModerationConsole } from "./moderation-console";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/moderation",
  useSearchParams: () => new URLSearchParams(),
}));

type ConsoleUser = {
  id: string;
  email: string;
  name: string | null;
  username: string;
  appRole: string;
  status: string;
  recruiterVerificationTier: string;
  candidateVerifiedAt: string | null;
  recruiterVerifiedAt: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  createdAt: string;
};

const userFixture = (overrides: Partial<ConsoleUser> = {}): ConsoleUser => ({
  id: "user_target",
  email: "target@example.test",
  name: "Bela Rahma",
  username: "bela_rahma",
  appRole: "recruiter",
  status: "active",
  recruiterVerificationTier: "verified",
  candidateVerifiedAt: null,
  recruiterVerifiedAt: "2026-01-02T00:00:00.000Z",
  suspendedAt: null,
  suspensionReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

type ConsoleInstitution = {
  id: string;
  name: string;
  slug: string;
  verificationStatus: string;
  verifiedAt: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  createdAt: string;
};

const institutionFixture = (overrides: Partial<ConsoleInstitution> = {}): ConsoleInstitution => ({
  id: "institution_target",
  name: "Universitas Contoh",
  slug: "universitas-contoh",
  verificationStatus: "verified",
  verifiedAt: null,
  suspendedAt: null,
  suspensionReason: null,
  ownerEmail: null,
  ownerName: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

type ConsoleCompetition = {
  id: string;
  title: string;
  slug: string;
  institutionSlug: string;
  institutionName: string;
};

const competitionFixture = (overrides: Partial<ConsoleCompetition> = {}): ConsoleCompetition => ({
  id: "comp_1",
  title: "Seed Design Sprint",
  slug: "seed-closing",
  institutionSlug: "seed-academy",
  institutionName: "Seed Academy",
  ...overrides,
});

const removalFixture = (
  competitionId: string,
  participantName: string,
): ParticipantRemovalLogItem => ({
  id: `rem_${competitionId}`,
  competitionId,
  competitionTitle: "Seed Design Sprint",
  institutionSlug: "seed-academy",
  competitionSlug: "seed-closing",
  scope: "participant",
  teamName: null,
  participantName,
  hostName: "Budi Santoso",
  newCaptainName: null,
  reason: "Karya bukan buatan sendiri",
  removedAt: "2027-01-04T03:00:00.000Z",
  undoneAt: null,
});

type SentRequest = { url: string; method: string; body: unknown };

const sent: SentRequest[] = [];
let lookedUpUser: ConsoleUser = userFixture();
let lookedUpInstitution: ConsoleInstitution = institutionFixture();
let lookupResponse: (() => Response) | null = null;
let suggestedUsers: { email: string; name: string | null; username: string }[] = [];
let competitionLookupResponse: (url: string) => Response = () =>
  jsonResponse({ competition: competitionFixture() });
let removalLogResponse: (url: string) => Response = () =>
  jsonResponse({ removals: [], hasMore: false, page: 1 });
let actionResponse: () => Response = () => jsonResponse({});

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

  if (url.startsWith("/api/platform-ops/users/suggestions")) {
    return jsonResponse({ suggestions: suggestedUsers });
  }

  if (url.startsWith("/api/platform-ops/users/lookup")) {
    return lookupResponse === null ? jsonResponse({ user: lookedUpUser }) : lookupResponse();
  }

  if (url.startsWith("/api/platform-ops/institutions/lookup")) {
    return jsonResponse({ institution: lookedUpInstitution });
  }

  if (url.startsWith("/api/platform-ops/competitions/lookup")) {
    return competitionLookupResponse(url);
  }

  if (url.startsWith("/api/platform-ops/participant-removals")) {
    return removalLogResponse(url);
  }

  if (url.startsWith("/api/platform-ops/notes")) {
    return jsonResponse({ notes: [] });
  }

  return actionResponse();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  lookedUpUser = userFixture();
  lookedUpInstitution = institutionFixture();
  lookupResponse = null;
  suggestedUsers = [];
  competitionLookupResponse = () => jsonResponse({ competition: competitionFixture() });
  removalLogResponse = () => jsonResponse({ removals: [], hasMore: false, page: 1 });
  actionResponse = () => jsonResponse({});
});

// The console shows one search at a time, under the tabs Pengguna, Institusi and Lomba.
const openTab = (name: string) => {
  const tab = screen.getByRole("tab", { name });
  if (tab.getAttribute("aria-selected") !== "true") fireEvent.click(tab);
};

const showUserPanel = (): HTMLElement => {
  openTab("Pengguna");
  return document.body;
};

const showInstitutionPanel = (): HTMLElement => {
  openTab("Institusi");
  return document.body;
};

const showCompetitionPanel = (): HTMLElement => {
  openTab("Lomba");
  return document.body;
};

const searchCompetition = (institutionSlug: string, competitionSlug: string) => {
  const panel = within(showCompetitionPanel());
  fireEvent.change(panel.getByLabelText("Cari lomba berdasarkan slug institusi"), {
    target: { value: institutionSlug },
  });
  fireEvent.change(panel.getByLabelText("Cari lomba berdasarkan slug lomba"), {
    target: { value: competitionSlug },
  });
  fireEvent.click(panel.getByRole("button", { name: "Cari" }));
};

const renderConsole = () =>
  render(
    <UIPrimitivesProvider>
      <ModerationConsole />
    </UIPrimitivesProvider>,
  );

const lookUp = async (user: ConsoleUser) => {
  lookedUpUser = user;

  renderConsole();

  const panel = within(showUserPanel());
  fireEvent.change(panel.getByRole("combobox", { name: "Email atau username" }), {
    target: { value: user.email },
  });
  fireEvent.click(panel.getByRole("button", { name: "Cari" }));

  // The name renders as the `<strong>` of the result block, so it is the one text node that proves
  // the lookup resolved and the panel switched from the form to the account.
  await screen.findByText(user.name as string);
};

const toastOf = (text: string): Element | null =>
  screen.getByText(text).closest("[data-toast-type]");

const requestTo = (url: string): SentRequest | undefined => sent.find((r) => r.url === url);

const openDeidentifyDialog = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Hapus data akun" }));
  return screen.getByRole("alertdialog");
};

// Filling the two fields the de-identification action requires. The values are the ones the fixture
// holds, so a body assertion below reads as "what the operator typed" rather than as a constant.
const fillDeidentifyForm = (dialog: HTMLElement) => {
  fireEvent.change(within(dialog).getByLabelText(/^Ketik nama pengguna akun untuk konfirmasi/), {
    target: { value: "bela_rahma" },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Alasan(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: "permintaan pemilik" },
  });
};

const confirmDeidentify = async () => {
  const dialog = openDeidentifyDialog();
  fillDeidentifyForm(dialog);
  fireEvent.click(within(dialog).getByRole("button", { name: "Hapus data akun" }));

  await waitFor(() => {
    expect(requestTo("/api/platform-ops/accounts/user_target/deidentify")).toBeDefined();
  });
};

describe("the search cards", () => {
  it("runs the user lookup when the email form is submitted with Enter", async () => {
    lookedUpUser = userFixture();
    renderConsole();
    const emailField = within(showUserPanel()).getByRole("combobox", {
      name: "Email atau username",
    });
    fireEvent.change(emailField, { target: { value: lookedUpUser.email } });

    fireEvent.submit(emailField.closest("form") as HTMLFormElement);

    await screen.findByText(lookedUpUser.name as string);
    expect(emailField.closest("form")?.getAttribute("role")).toBe("search");
  });
});

const BUDI_SUGGESTION = {
  email: "budi.santoso@example.test",
  name: "Budi Santoso",
  username: "budi_s",
};
const SUGGESTIONS_URL_START = "/api/platform-ops/users/suggestions";
const LOOKUP_URL_START = "/api/platform-ops/users/lookup";

const userField = (): HTMLInputElement =>
  screen.getByRole("combobox", { name: "Email atau username" }) as HTMLInputElement;

const typeInUserField = (text: string) => {
  fireEvent.change(userField(), { target: { value: text } });
};

const requestUrlsStartingWith = (start: string): string[] =>
  sent.filter((request) => request.url.startsWith(start)).map((request) => request.url);

const waitRealMilliseconds = (milliseconds: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  });

const optionParts = (option: HTMLElement) => ({
  kind: option.querySelector(".search-suggest-kind")?.textContent,
  label: option.querySelector(".search-suggest-label")?.textContent,
  detail: option.querySelector(".search-suggest-detail")?.textContent ?? null,
});

const pickBudiFromSuggestions = async () => {
  suggestedUsers = [BUDI_SUGGESTION];
  lookedUpUser = userFixture({
    email: BUDI_SUGGESTION.email,
    name: BUDI_SUGGESTION.name,
    username: BUDI_SUGGESTION.username,
    recruiterVerificationTier: "verified",
  });
  renderConsole();
  showUserPanel();
  typeInUserField("bud");
  const [option] = await screen.findAllByRole("option");
  fireEvent.click(option as HTMLElement);
  await screen.findByText(BUDI_SUGGESTION.name);
};

describe("the user suggestions", () => {
  it("labels the field Email atau username", () => {
    renderConsole();
    showUserPanel();

    expect(userField().getAttribute("placeholder")).toBe("nama@email.com atau username");
  });

  it("shows the email with the name and username under it", async () => {
    suggestedUsers = [
      BUDI_SUGGESTION,
      { email: "siti@example.test", name: null, username: "siti_r" },
      { email: "rina@example.test", name: "", username: "rina_k" },
    ];
    renderConsole();
    showUserPanel();

    typeInUserField("bud");
    const options = await screen.findAllByRole("option");

    expect(options.map(optionParts)).toEqual([
      { kind: "Akun", label: "budi.santoso@example.test", detail: "Budi Santoso · budi_s" },
      { kind: "Akun", label: "siti@example.test", detail: "siti_r" },
      { kind: "Akun", label: "rina@example.test", detail: "rina_k" },
    ]);
  });

  it("lists at most 10 suggestions from 3 letters, and none under 3", async () => {
    suggestedUsers = Array.from({ length: 12 }, (_, index) => ({
      email: `akun${index}@example.test`,
      name: null,
      username: `akun_${index}`,
    }));
    renderConsole();
    showUserPanel();

    typeInUserField("bu");
    await waitRealMilliseconds(350);
    const hiddenAtTwoLetters = screen.getByRole("listbox", { hidden: true }).hidden;
    const requestsAtTwoLetters = requestUrlsStartingWith(SUGGESTIONS_URL_START);
    typeInUserField("bud");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(10));

    expect({
      hiddenAtTwoLetters,
      requestsAtTwoLetters,
      requestsAtThreeLetters: requestUrlsStartingWith(SUGGESTIONS_URL_START),
    }).toEqual({
      hiddenAtTwoLetters: true,
      requestsAtTwoLetters: [],
      requestsAtThreeLetters: ["/api/platform-ops/users/suggestions?q=bud"],
    });
  });

  it("opens the picked user, not the typed text", async () => {
    await pickBudiFromSuggestions();

    await waitFor(() =>
      expect(requestUrlsStartingWith(LOOKUP_URL_START)).toEqual([
        "/api/platform-ops/users/lookup?email=budi.santoso%40example.test",
      ]),
    );
    expect(userField().value).toBe("budi.santoso@example.test");
  });

  it("looks the shown account up again after an action, not the field", async () => {
    await pickBudiFromSuggestions();
    typeInUserField("other");
    actionResponse = () => jsonResponse({ changed: true });

    fireEvent.click(screen.getByRole("button", { name: "Naikkan ke tingkat penuh" }));
    fireEvent.click(screen.getByRole("button", { name: "Naikkan" }));
    await waitFor(() => {
      expect(screen.getByText("Tingkat rekruter dinaikkan.")).toBeTruthy();
    });
    await waitFor(() => expect(requestUrlsStartingWith(LOOKUP_URL_START)).toHaveLength(2));

    const lookups = requestUrlsStartingWith(LOOKUP_URL_START);
    expect(lookups.at(-1)).toBe("/api/platform-ops/users/lookup?email=budi.santoso%40example.test");
    expect(lookups).not.toContain("/api/platform-ops/users/lookup?email=other");
  });
});

describe("what the user panel offers", () => {
  it("offers both actions on a recruiter below the target tier", async () => {
    // The positive. Every absence asserted below is worthless without it, since they would all pass
    // against a panel that rendered no actions at all.
    await lookUp(userFixture({ recruiterVerificationTier: "verified" }));

    expect(screen.getByRole("button", { name: "Naikkan ke tingkat penuh" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hapus data akun" })).toBeTruthy();
  });

  it("draws the pill of a suspended account in the closing tone", async () => {
    await lookUp(
      userFixture({
        suspendedAt: "2026-09-01T00:00:00.000Z",
        suspensionReason: "Melanggar aturan",
      }),
    );
    const pills = screen
      .getAllByText("Ditangguhkan")
      .filter((element) => element.classList.contains("status-badge"));

    expect(pills.length).toBeGreaterThan(0);
    for (const pill of pills) {
      expect(pill.getAttribute("data-status")).toBe("closing");
    }
  });

  it("offers no de-identification on an internal ops account", async () => {
    await lookUp(userFixture({ appRole: "platform_ops" }));

    expect(screen.queryByRole("button", { name: "Hapus data akun" })).toBeNull();
  });

  it("offers no de-identification on an account that was already de-identified", async () => {
    await lookUp(userFixture({ status: "deactivated" }));

    expect(screen.queryByRole("button", { name: "Hapus data akun" })).toBeNull();
  });
});

describe("elevating a recruiter to the full tier", () => {
  it("names the consequence, then sends the elevation", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "verified" }));
    actionResponse = () => jsonResponse({ changed: true });

    fireEvent.click(screen.getByRole("button", { name: "Naikkan ke tingkat penuh" }));

    expect(screen.getByText("Naikkan tingkat rekruter?")).toBeTruthy();
    expect(
      screen.getByText("Akun ini akan dapat membuat institusi dan menerbitkan lomba."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Naikkan" }));

    await waitFor(() => {
      expect(screen.getByText("Tingkat rekruter dinaikkan.")).toBeTruthy();
    });

    const request = requestTo("/api/platform-ops/accounts/user_target/recruiter-tier");

    expect(request?.method).toBe("PATCH");
    expect(request?.body).toEqual({ tier: "elevated" });
    expect(toastOf("Tingkat rekruter dinaikkan.")?.getAttribute("data-toast-type")).toBe("success");
  });

  it("tells the operator an account that was already at the tier was left alone", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "verified" }));
    actionResponse = () => jsonResponse({ changed: false });

    fireEvent.click(screen.getByRole("button", { name: "Naikkan ke tingkat penuh" }));
    fireEvent.click(screen.getByRole("button", { name: "Naikkan" }));

    await waitFor(() => {
      expect(screen.getByText("Akun ini sudah di tingkat penuh.")).toBeTruthy();
    });
  });
});

describe("de-identifying an account", () => {
  it("asks for nothing on the page and puts the two fields in the pop-up as separate labelled controls", async () => {
    await lookUp(userFixture());

    expect(screen.queryByLabelText(/^Ketik nama pengguna akun untuk konfirmasi/)).toBeNull();

    const dialog = openDeidentifyDialog();
    const form = dialog.querySelector("#deidentify-form") as HTMLElement;
    const fields = [...form.querySelectorAll(".form-field")];

    expect(fields).toHaveLength(2);

    const ids = fields.map((field) => {
      const label = field.querySelector("label") as HTMLLabelElement;
      const input = field.querySelector("input") as HTMLInputElement;

      expect(label.htmlFor).toBe(input.id);
      expect(input.id).not.toBe("");

      return input.id;
    });

    // Distinct ids: a shared one makes the second label describe the first field's input.
    expect(new Set(ids).size).toBe(2);
  });

  it("carries the consequence, the typed confirmation and the reason into the request", async () => {
    await lookUp(userFixture());
    actionResponse = () => jsonResponse({ objectsDeleted: 7 });

    const dialog = openDeidentifyDialog();

    expect(within(dialog).getByText("Hapus data akun Bela Rahma?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Akun @bela_rahma akan dihapus. Nama, email, profil, dan berkas pribadi akun ini dihapus permanen, dan akun tidak dapat masuk lagi. Catatan pendaftaran, hasil lomba, keuangan, dan audit tetap disimpan. Bukti transfer dan rekening tujuan pada catatan pembayaran tetap disimpan apa adanya dan dapat memuat data pribadi. Institusi yang hanya dikelola akun ini dianonimkan dan ditangguhkan. Gambar QRIS institusi itu dihapus, kecuali jika ada catatan pembayaran yang memakainya tanpa rekening bank lengkap. Jika status tepercaya akun ini dicabut staf dan belum dipulihkan, catatan berkode dari email dan nomor ponselnya serta domain organisasinya disimpan selama 2 tahun sejak pencabutan. Tindakan ini tidak dapat dibatalkan.",
      ),
    ).toBeTruthy();

    fillDeidentifyForm(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Hapus data akun" }));

    await waitFor(() => {
      expect(screen.getByText("Data akun dihapus. 7 berkas dihapus.")).toBeTruthy();
    });

    const request = requestTo("/api/platform-ops/accounts/user_target/deidentify");

    expect(request?.method).toBe("POST");
    expect(request?.body).toEqual({ confirmUsername: "bela_rahma", reason: "permintaan pemilik" });
    expect(toastOf("Data akun dihapus. 7 berkas dihapus.")?.getAttribute("data-toast-type")).toBe(
      "success",
    );
  });

  it("keeps Hapus data akun off until the typed username matches exactly", async () => {
    await lookUp(userFixture());

    const dialog = openDeidentifyDialog();
    const confirmField = within(dialog).getByLabelText(
      /^Ketik nama pengguna akun untuk konfirmasi/,
    );
    const mainButton = () =>
      within(dialog).getByRole("button", { name: "Hapus data akun" }) as HTMLButtonElement;
    const offAtStart = mainButton().disabled;
    fireEvent.change(confirmField, { target: { value: "Bela_rahma" } });
    const offOnCaseMismatch = mainButton().disabled;
    fireEvent.change(confirmField, { target: { value: "bela_rahma" } });
    const offOnMatch = mainButton().disabled;

    expect({ offAtStart, offOnCaseMismatch, offOnMatch }).toEqual({
      offAtStart: true,
      offOnCaseMismatch: true,
      offOnMatch: false,
    });
  });

  it("names the looked-up account in the confirmation, whatever was typed", async () => {
    await lookUp(userFixture());

    const dialog = openDeidentifyDialog();
    fireEvent.change(within(dialog).getByLabelText(/^Ketik nama pengguna akun untuk konfirmasi/), {
      target: { value: "someone_else" },
    });

    expect(
      within(dialog).getByText(/^Akun @bela_rahma akan dihapus\. Nama, email, profil/),
    ).toBeTruthy();
    expect(within(dialog).getByText("bela_rahma")).toBeTruthy();
  });
});

// THE REFUSAL TABLE.
//
// `message` is the server's own prose packed into the error envelope. It is deliberately NOT equal to
// the expected toast on the codes that have fixed copy: a row that sent the sentence it then
// asserts would pass against a console that echoed whatever arrived, which is the behaviour the map
// exists to replace. The codes whose sentence only the server knows are the exception and are
// marked as such: their message IS the toast.
const DEIDENTIFY_REFUSALS: {
  code: string;
  status: number;
  message: string;
  toast: string;
  fromServerMessage?: true;
}[] = [
  {
    code: "deidentify_reason_required",
    status: 400,
    message: "reason must not be empty",
    toast: "Alasan wajib diisi.",
  },
  {
    code: "deidentify_confirmation_mismatch",
    status: 400,
    message: "typed confirmation does not match",
    toast: "Nama pengguna konfirmasi tidak cocok.",
  },
  {
    code: "deidentify_account_not_found",
    status: 404,
    message: "Account not found",
    toast: "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  },
  {
    code: "deidentify_invalid_payload",
    status: 400,
    message: "Request body must be valid JSON",
    toast: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  },
  {
    code: "deidentify_reason_too_long",
    status: 400,
    message: "reason must be at most 500 characters",
    toast: "Alasan terlalu panjang (maksimal 500 karakter).",
  },
  {
    code: "deidentify_commit_failed",
    status: 500,
    message: "objects deleted but the account update did not commit",
    toast: "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
  },
  {
    code: "deidentify_target_is_operator",
    status: 403,
    message: "target holds platform_ops",
    toast: "Akun operator tidak dapat dihapus lewat tindakan ini.",
  },
  {
    code: "operator_actor_is_target",
    status: 403,
    message: "the acting account is the target",
    toast: "Anda tidak dapat menghapus akun Anda sendiri.",
  },
  {
    code: "deidentify_already_done",
    status: 409,
    message: "no objects remain",
    toast: "Data akun ini sudah dihapus sebelumnya.",
  },
  {
    code: "deidentify_storage_unavailable",
    status: 503,
    message: "R2 is not configured",
    toast: "Penyimpanan berkas tidak tersedia. Coba lagi nanti.",
  },
  {
    code: "deidentify_storage_failed",
    status: 502,
    message: "delete threw after 3 objects",
    toast: "Sebagian berkas gagal dihapus. Jalankan lagi untuk menyelesaikan.",
  },
  {
    code: "deidentify_rehearsal_failed",
    status: 500,
    message: "23505 on users_username_unique",
    toast: "Penghapusan tidak dapat diproses. Tidak ada data yang diubah. Laporkan ke tim teknis.",
  },
  {
    code: "deidentify_retry",
    status: 503,
    message:
      "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
    toast: "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_last_owner",
    status: 409,
    message:
      "Akun ini pemilik terakhir institusi: seed-academy, lk-univ. Pindahkan kepemilikan terlebih dahulu.",
    toast:
      "Akun ini pemilik terakhir institusi: seed-academy, lk-univ. Pindahkan kepemilikan terlebih dahulu.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_team_captain",
    status: 409,
    message:
      "Akun ini kapten dari 2 tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.",
    toast:
      "Akun ini kapten dari 2 tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_sole_institution_has_transfer_awaiting_review",
    status: 409,
    message:
      "Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: hadiah-pasti. Periksa buktinya dulu.",
    toast:
      "Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: hadiah-pasti. Periksa buktinya dulu.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_sole_institution_has_open_payment",
    status: 409,
    message:
      "Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: hadiah-pasti. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.",
    toast:
      "Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: hadiah-pasti. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_sole_institution_has_open_invitation",
    status: 409,
    message:
      "Institusi yang hanya dikelola akun ini masih punya undangan terbuka: hadiah-pasti, lomba-budi. Batalkan undangannya dulu.",
    toast:
      "Institusi yang hanya dikelola akun ini masih punya undangan terbuka: hadiah-pasti, lomba-budi. Batalkan undangannya dulu.",
    fromServerMessage: true,
  },
  {
    code: "deidentify_institution_named_after_username",
    status: 409,
    message: "Ganti nama dan alamat institusi budi, lomba-budi dulu.",
    toast: "Ganti nama dan alamat institusi budi, lomba-budi dulu.",
    fromServerMessage: true,
  },
];

describe("what the console tells the operator when the server refuses", () => {
  it.each(DEIDENTIFY_REFUSALS)(
    "shows the $code refusal in the operator's words",
    async ({ code, status, message, toast, fromServerMessage }) => {
      await lookUp(userFixture());
      actionResponse = () => jsonResponse({ error: { code, message } }, status);

      await confirmDeidentify();

      await waitFor(() => {
        expect(screen.getByText(toast)).toBeTruthy();
      });
      // The refusal stays inside the confirm pop-up, which is still open for another try.
      const confirmDialog = screen.getByRole("alertdialog");
      expect(within(confirmDialog).getByRole("alert").textContent).toContain(toast);

      // The other half of the same claim: on the codes that have copy, the message the server packed
      // beside the code is not what the operator reads. Only the rows marked fromServerMessage are
      // allowed to pass the server's prose through.
      const fallback = `${code}: ${message}`;

      if (fromServerMessage !== true && toast !== fallback) {
        expect(screen.queryByText(fallback)).toBeNull();
      }
    },
  );
});

// THE TWO REFUSALS THAT ARRIVE THROUGH `readError`, WHICH THE TABLE ABOVE DOES NOT REACH.
//
// The table drives the de-identification action, whose refusals are read by `readDeidentifyError`.
// The lookups and the suspend and reinstate actions are read by `readError` and its own map, and a
// code missing from that map prints as `code: server prose`. As in the table above, `message` is
// deliberately not the sentence the operator is expected to read.
describe("what the console tells the operator when a lookup or an institution action is refused", () => {
  it("says no user matches the email, in the operator's words", async () => {
    lookupResponse = () =>
      jsonResponse(
        { error: { code: "user_not_found", message: "No user matches that email" } },
        404,
      );
    renderConsole();

    const panel = within(showUserPanel());
    fireEvent.change(panel.getByRole("combobox", { name: "Email atau username" }), {
      target: { value: "nobody@example.test" },
    });
    fireEvent.click(panel.getByRole("button", { name: "Cari" }));

    await waitFor(() => {
      expect(screen.getByText("Tidak ada pengguna dengan email itu.")).toBeTruthy();
    });
    expect(toastOf("Tidak ada pengguna dengan email itu.")?.getAttribute("data-toast-type")).toBe(
      "error",
    );
    expect(screen.queryByText("user_not_found: No user matches that email")).toBeNull();
  });

  it("says an institution with no active owner is not reinstated, in the operator's words", async () => {
    lookedUpInstitution = institutionFixture({
      suspendedAt: "2026-09-01T00:00:00.000Z",
      suspensionReason: "Pemilik akun meminta penghapusan data",
    });
    actionResponse = () =>
      jsonResponse(
        {
          error: {
            code: "institution_has_no_owner",
            message: "zero active owner memberships remain",
          },
        },
        409,
      );
    renderConsole();

    const panel = within(showInstitutionPanel());
    fireEvent.change(panel.getByLabelText("Cari institusi berdasarkan slug atau nama"), {
      target: { value: "universitas-contoh" },
    });
    fireEvent.click(panel.getByRole("button", { name: "Cari" }));
    await screen.findByText("Universitas Contoh");

    fireEvent.change(panel.getByLabelText("Alasan Pulihkan"), { target: { value: "pemulihan" } });
    fireEvent.click(panel.getByRole("button", { name: "Pulihkan" }));

    const copy = "Institusi ini tidak memiliki pemilik aktif, sehingga tidak dapat dipulihkan.";

    await waitFor(() => {
      expect(screen.getByText(copy)).toBeTruthy();
    });
    expect(toastOf(copy)?.getAttribute("data-toast-type")).toBe("error");
    expect(
      screen.queryByText("institution_has_no_owner: zero active owner memberships remain"),
    ).toBeNull();
  });
});

const describedTextOf = (button: HTMLElement): string | null => {
  const describedBy = button.getAttribute("aria-describedby");
  if (!describedBy) return null;
  return document.getElementById(describedBy)?.textContent ?? null;
};

describe("what staff read before they suspend or restore an institution", () => {
  const SUSPEND_LINE =
    "Semua lomba institusi ini yang masih berjalan ikut dibekukan. Peserta disarankan untuk tidak transfer terlebih dahulu.";
  const RESTORE_LINE = "Lomba yang dibekukan tetap beku sampai staf membukanya satu per satu.";

  const openInstitution = async (institution: ConsoleInstitution) => {
    lookedUpInstitution = institution;
    renderConsole();
    const panel = within(showInstitutionPanel());
    fireEvent.change(panel.getByLabelText("Cari institusi berdasarkan slug atau nama"), {
      target: { value: "universitas-contoh" },
    });
    fireEvent.click(panel.getByRole("button", { name: "Cari" }));
    await screen.findByText("Universitas Contoh");
    return panel;
  };

  it.each([
    { button: "Tangguhkan", suspendedAt: null, line: SUSPEND_LINE, otherLine: RESTORE_LINE },
    {
      button: "Pulihkan",
      suspendedAt: "2026-09-01T00:00:00.000Z",
      line: RESTORE_LINE,
      otherLine: SUSPEND_LINE,
    },
  ])("says it above the field of $button", async ({ button, suspendedAt, line, otherLine }) => {
    const panel = await openInstitution(institutionFixture({ suspendedAt }));

    const action = panel.getByRole("button", { name: button });
    expect(describedTextOf(action)).toBe(line);
    const field = panel.getByLabelText(`Alasan ${button}`);
    const shownLine = panel.getByText(line);
    expect(shownLine.compareDocumentPosition(field)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(panel.queryByText(otherLine)).toBeNull();
  });

  it("says nothing of it on the form of a user", async () => {
    await lookUp(userFixture());

    const action = screen.getByRole("button", { name: "Tangguhkan" });
    expect(action.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByText(SUSPEND_LINE)).toBeNull();
    expect(screen.queryByText(RESTORE_LINE)).toBeNull();
  });
});

// REMOVING A HOST'S TRUST. The removal is the one action of this panel whose reason the host reads,
// in the inbox and by email, so the pop-up says so and the reason is sent trimmed.
const REMOVAL_URL = "/api/platform-ops/accounts/user_target/host-trust-removal";

const openRemovalDialog = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Cabut status tepercaya" }));
  return screen.getByRole("alertdialog");
};

const typeRemovalReason = (dialog: HTMLElement, reason: string) => {
  fireEvent.change(within(dialog).getByLabelText(/^Alasan(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: reason },
  });
};

describe("removing a host's trust", () => {
  it("offers the trust removal on a trusted account, and not the raise", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));

    expect(screen.getByRole("button", { name: "Cabut status tepercaya" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Naikkan ke tingkat penuh" })).toBeNull();
  });

  it("keeps the word Tepercaya for screen readers while showing the tick", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));

    const mark = document.querySelector('.moderation-meta [data-status="verified"]');
    expect(mark?.querySelector("svg")).not.toBeNull();
    const word = mark?.querySelector(".sr-only");
    expect(word?.textContent).toBe("Tepercaya");
    expect(mark?.textContent).toBe("Tepercaya");
  });

  it("offers no trust removal on an account that is not trusted", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "minimal" }));

    expect(screen.getByRole("button", { name: "Hapus data akun" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cabut status tepercaya" })).toBeNull();
  });

  it("offers no trust removal on a trusted account that was de-identified", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated", status: "deactivated" }));

    expect(screen.queryByRole("button", { name: "Cabut status tepercaya" })).toBeNull();
  });

  it("names the account and the consequence, says the host reads the reason, and sends it trimmed", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));
    actionResponse = () => jsonResponse({ accountId: "user_target", tier: "minimal" });

    const dialog = openRemovalDialog();

    expect(within(dialog).getByText("Cabut status tepercaya @bela_rahma?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Lomba yang sudah tayang tetap tayang. Lomba berikutnya dari akun ini diperiksa staf sebelum tayang.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("Penyelenggara membaca alasan ini di kotak masuk dan email mereka."),
    ).toBeTruthy();

    typeRemovalReason(dialog, "  Kontak palsu  ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cabut" }));

    await waitFor(() => {
      expect(screen.getByText("Status tepercaya dicabut.")).toBeTruthy();
    });

    const request = requestTo(REMOVAL_URL);

    expect(request?.method).toBe("POST");
    expect(request?.body).toEqual({ reason: "Kontak palsu" });
    expect(toastOf("Status tepercaya dicabut.")?.getAttribute("data-toast-type")).toBe("success");
  });

  it("shows the field error and sends nothing when the reason is blank", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));

    const dialog = openRemovalDialog();
    typeRemovalReason(dialog, "   ");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cabut" }));

    expect(await within(dialog).findByText("Alasan wajib diisi.")).toBeTruthy();
    expect(requestTo(REMOVAL_URL)).toBeUndefined();
  });

  it("opens the trust removal as an alert pop-up with focus on the reason field", async () => {
    await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));

    const dialog = openRemovalDialog();

    expect(dialog.getAttribute("role")).toBe("alertdialog");
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByLabelText(/^Alasan(?: \* \(wajib\)| \(opsional\))?$/),
      );
    });
  });
});

// One row per code the removal route answers with. As in the tables above, `message` is never the
// sentence the operator is expected to read.
const REMOVAL_REFUSALS: { code: string; status: number; message: string; copy: string }[] = [
  {
    code: "host_trust_reason_required",
    status: 400,
    message: "A trust removal carries a reason of 1 to 1000 characters",
    copy: "Alasan wajib diisi, maksimal 1000 karakter.",
  },
  {
    code: "host_trust_account_not_found",
    status: 404,
    message: "Account not found",
    copy: "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  },
  {
    code: "host_trust_not_trusted",
    status: 409,
    message: "The account is not a trusted host",
    copy: "Akun ini sudah tidak tepercaya. Muat ulang halaman untuk melihat status terbaru.",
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
    message: "A platform-ops account cannot remove its own host trust",
    copy: "Anda tidak dapat melakukan tindakan ini pada akun Anda sendiri.",
  },
  {
    code: "forbidden",
    status: 403,
    message: "no",
    copy: "Anda tidak punya akses untuk tindakan ini.",
  },
];

describe("what the console tells the operator when the trust removal is refused", () => {
  it.each(REMOVAL_REFUSALS)(
    "shows the $code refusal in the operator's words",
    async ({ code, status, message, copy }) => {
      await lookUp(userFixture({ recruiterVerificationTier: "elevated" }));
      actionResponse = () => jsonResponse({ error: { code, message } }, status);

      const dialog = openRemovalDialog();
      typeRemovalReason(dialog, "Kontak palsu");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cabut" }));

      await waitFor(() => {
        expect(within(dialog).getByRole("alert").textContent).toContain(copy);
      });
      expect(screen.queryByText(message)).toBeNull();
    },
  );
});

// The raise reads the host role from recruiterVerifiedAt, as the service does. A host who signed up
// as a participant keeps the app role candidate, and a removed host is raised back from here.
describe("raising a host whose trust staff removed", () => {
  it("offers the raise to a host who signed up as a participant and sends it", async () => {
    await lookUp(
      userFixture({
        appRole: "candidate",
        recruiterVerificationTier: "minimal",
        recruiterVerifiedAt: "2026-01-02T00:00:00.000Z",
      }),
    );
    actionResponse = () => jsonResponse({ changed: true });

    fireEvent.click(screen.getByRole("button", { name: "Naikkan ke tingkat penuh" }));
    fireEvent.click(screen.getByRole("button", { name: "Naikkan" }));

    await waitFor(() => {
      expect(screen.getByText("Tingkat rekruter dinaikkan.")).toBeTruthy();
    });

    const request = requestTo("/api/platform-ops/accounts/user_target/recruiter-tier");

    expect(request?.method).toBe("PATCH");
    expect(request?.body).toEqual({ tier: "elevated" });
  });

  it("offers no raise to an account that never took the host step", async () => {
    await lookUp(
      userFixture({
        appRole: "candidate",
        recruiterVerificationTier: "unverified",
        recruiterVerifiedAt: null,
      }),
    );

    expect(screen.getByRole("button", { name: "Hapus data akun" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Naikkan ke tingkat penuh" })).toBeNull();
  });
});

describe("the competition panel", () => {
  it("finds a competition by its two slugs and shows its removals", async () => {
    removalLogResponse = () =>
      jsonResponse({
        removals: [removalFixture("comp_1", "Rina Wulandari")],
        hasMore: false,
        page: 1,
      });
    renderConsole();

    searchCompetition("seed-academy", "seed-closing");

    expect(await screen.findByRole("heading", { name: "Rina Wulandari" })).toBeTruthy();
    expect(
      requestTo(
        "/api/platform-ops/competitions/lookup?institution=seed-academy&competition=seed-closing",
      ),
    ).toBeDefined();
    expect(
      requestTo("/api/platform-ops/participant-removals?competitionId=comp_1&page=1"),
    ).toBeDefined();
    expect(screen.getAllByText("Seed Design Sprint")).toHaveLength(1);
    expect(screen.getByText(/Seed Academy/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Penghapusan peserta" })).toBeTruthy();
  });

  it("says so when no competition matches", async () => {
    competitionLookupResponse = () =>
      jsonResponse(
        { error: { code: "competition_not_found", message: "No competition matches those slugs" } },
        404,
      );
    renderConsole();

    searchCompetition("seed-academy", "nope");

    await waitFor(() => {
      expect(screen.getByText("Tidak ada lomba dengan slug itu.")).toBeTruthy();
    });
    expect(
      sent.some((request) => request.url.startsWith("/api/platform-ops/participant-removals")),
    ).toBe(false);
  });

  it("a second search replaces the first competition's log", async () => {
    competitionLookupResponse = (url) =>
      url.includes("competition=second")
        ? jsonResponse({
            competition: competitionFixture({
              id: "comp_2",
              title: "Second Sprint",
              slug: "second",
            }),
          })
        : jsonResponse({ competition: competitionFixture() });
    removalLogResponse = (url) =>
      url.includes("competitionId=comp_2")
        ? jsonResponse({
            removals: [removalFixture("comp_2", "Andi Pratama")],
            hasMore: false,
            page: 1,
          })
        : jsonResponse({
            removals: [removalFixture("comp_1", "Rina Wulandari")],
            hasMore: false,
            page: 1,
          });
    renderConsole();

    searchCompetition("seed-academy", "seed-closing");
    await screen.findByRole("heading", { name: "Rina Wulandari" });
    searchCompetition("seed-academy", "second");

    expect(await screen.findByRole("heading", { name: "Andi Pratama" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Rina Wulandari" })).toBeNull();
  });
});

describe("the search tabs", () => {
  it("shows the result of the open tab only, and keeps it when the operator comes back", async () => {
    await lookUp(userFixture());

    openTab("Institusi");
    expect(screen.queryByText("Bela Rahma")).toBeNull();
    expect(screen.getByLabelText("Cari institusi berdasarkan slug atau nama")).toBeTruthy();

    openTab("Pengguna");
    expect(screen.getByText("Bela Rahma")).toBeTruthy();
    expect(
      (screen.getByRole("combobox", { name: "Email atau username" }) as HTMLInputElement).value,
    ).toBe("target@example.test");
  });
});

describe("the console opened on one institution", () => {
  it("looks the institution up by the slug of the address and shows it", async () => {
    lookedUpInstitution = institutionFixture();
    render(
      <UIPrimitivesProvider>
        <ModerationConsole initialTabId="institusi" initialInstitutionSlug="komunitas-lama" />
      </UIPrimitivesProvider>,
    );

    await waitFor(() =>
      expect(sent.map((request) => request.url)).toContain(
        "/api/platform-ops/institutions/lookup?slug=komunitas-lama",
      ),
    );
    const field = screen.getByLabelText("Cari institusi berdasarkan slug atau nama");
    expect((field as HTMLInputElement).value).toBe("komunitas-lama");
    expect(await screen.findByText(lookedUpInstitution.name)).toBeTruthy();
  });

  it("looks nothing up without a slug in the address", async () => {
    render(
      <UIPrimitivesProvider>
        <ModerationConsole initialTabId="institusi" />
      </UIPrimitivesProvider>,
    );

    await screen.findByLabelText("Cari institusi berdasarkan slug atau nama");
    expect(sent.filter((request) => request.url.includes("/institutions/lookup"))).toEqual([]);
  });
});
