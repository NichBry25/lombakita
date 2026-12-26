// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MotifTile } from "@/components/brand/motif-tile";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatDateIn } from "@/lib/dates/date-format";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import type { TickPageState } from "@/server/institution-verification/tick-service";
import { InstitutionVerificationShell } from "./institution-verification-shell";
import { answerStorageUploadsWithFetch, stubStorageUploads } from "@/test/fake-storage-upload";

type ShellProps = ComponentProps<typeof InstitutionVerificationShell>;

const motifTileHtml = (seedText: string): string => {
  const { container, unmount } = render(<MotifTile seedText={seedText} />);
  const html = container.querySelector(".motif-tile")!.outerHTML;
  unmount();
  return html;
};

const { mockPush, mockRefresh, mockSessionFetch } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockSessionFetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

// Only sessionFetch is replaced: readErrorCode and the session-mismatch code and sentence stay real,
// because error-copy.ts reads the last two when it is imported.
vi.mock("@/lib/session/session-fetch", async () => ({
  ...(await vi.importActual("@/lib/session/session-fetch")),
  sessionFetch: mockSessionFetch,
}));

const MATCHING_TICK_STATE: TickPageState = {
  workspaceClosure: null,
  otherWorkspaceClosure: null,
  hasPublishedPaidCompetition: false,
  organizationEmailDomain: "students.acme.example",
  websiteHost: "acme.example",
  domainsMatch: true,
};

const BASE_PROPS: ShellProps = {
  institutionSlug: "institusi-contoh",
  expectedUserId: "user-1",
  institutionId: "inst-1",
  institutionType: "university",
  displayName: "Institusi Contoh",
  logoUrl: null,
  pageUrl: "http://localhost:3000/institution/institusi-contoh",
  isVerified: false,
  rejectionReason: null,
  tickPath: null,
  verifiedAt: null,
  nameChecked: false,
  nameProofDueAt: null,
  tickState: MATCHING_TICK_STATE,
  isSuspended: false,
};

const mount = (overrides: Partial<ShellProps> = {}) =>
  render(
    <UIPrimitivesProvider>
      <InstitutionVerificationShell {...BASE_PROPS} {...overrides} />
    </UIPrimitivesProvider>,
  );

const tickStateWith = (change: Partial<TickPageState>): TickPageState => ({
  ...MATCHING_TICK_STATE,
  ...change,
});

const attachDocumentAndSubmit = async () => {
  const input = await screen.findByLabelText(/^SK pendirian(?: \* \(wajib\)| \(opsional\))?$/);
  const file = new File(["%PDF-1.4"], "sk-pendirian.pdf", { type: "application/pdf" });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
};

describe("the picker of a verification document", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions: [] }))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("is an outline button with the upload word that opens the file field of its document", async () => {
    mount();
    const input = await screen.findByLabelText(/^SK pendirian(?: \* \(wajib\)| \(opsional\))?$/);
    const opensPicker = vi.spyOn(input as HTMLInputElement, "click");

    const picker = screen.getByRole("button", { name: "Unggah berkas SK pendirian" });
    fireEvent.click(picker);

    expect(picker.getAttribute("data-variant")).toBe("outline");
    expect(picker.textContent).toBe("Unggah");
    expect(opensPicker).toHaveBeenCalledTimes(1);
  });
});

describe("InstitutionVerificationShell submit", () => {
  beforeEach(() => {
    // The history GET is a plain fetch; a fresh Response per call, because a body is read once.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions: [] }))),
    );
    answerStorageUploadsWithFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the pending sentence and refreshes the page when a submission is already pending", async () => {
    mockSessionFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "verification_submission_already_pending" } }), {
        status: 409,
      }),
    );
    mount();

    await attachDocumentAndSubmit();

    expect(
      await screen.findByText("Pengajuan verifikasi untuk institusi ini masih menunggu tinjauan."),
    ).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockSessionFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "verification_document_type_not_required",
      "Ada dokumen yang tidak dibutuhkan untuk tipe institusi ini. Muat ulang halaman lalu kirim lagi.",
    ],
    [
      "verification_document_type_repeated",
      "Satu jenis dokumen terkirim lebih dari sekali. Muat ulang halaman lalu kirim lagi.",
    ],
    [
      "verification_document_file_type_not_allowed",
      "Format berkas tidak didukung. Gunakan PDF, JPG, JPEG, PNG, atau WEBP.",
    ],
  ])("shows its own sentence for the refusal %s", async (code, sentence) => {
    mockSessionFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code, message: "server text" } }), { status: 422 }),
    );
    mount();

    await attachDocumentAndSubmit();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["no type", ""],
    ["a generic type", "application/octet-stream"],
  ])(
    "takes the type from the file name, for the request and the upload, when the browser gives %s",
    async (_label, type) => {
      mockSessionFetch.mockResolvedValue(
        new Response(
          JSON.stringify({
            documents: [
              {
                documentType: "sk_pendirian",
                uploadUrl: "https://storage.example/put",
                r2Key: "k",
              },
            ],
          }),
          { status: 201 },
        ),
      );
      mount();
      const input = await screen.findByLabelText(/^SK pendirian(?: \* \(wajib\)| \(opsional\))?$/);
      expect(input.getAttribute("accept")).toBe(".pdf,.jpg,.jpeg,.png,.webp");

      const file = new File(["%PDF-1.4"], "sk.pdf", { type });
      fireEvent.change(input, { target: { files: [file] } });
      fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
          "https://storage.example/put",
          expect.objectContaining({ headers: { "Content-Type": "application/pdf" } }),
        ),
      );
      const sent = JSON.parse(String(mockSessionFetch.mock.calls[0]![2].body));
      expect(sent.documents[0].contentType).toBe("application/pdf");
    },
  );

  it("shows the fallback sentence when the refusal body is not JSON", async () => {
    mockSessionFetch.mockResolvedValue(new Response("Internal Server Error", { status: 500 }));
    mount();

    await attachDocumentAndSubmit();

    expect(await screen.findByText("Pengajuan gagal dikirim. Coba lagi.")).toBeTruthy();
  });

  it("shows the connection sentence when the request itself fails", async () => {
    mockSessionFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    mount();

    await attachDocumentAndSubmit();

    expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
    expect(screen.getByRole("alertdialog", { name: "Pengajuan gagal" })).toBeTruthy();
  });
});

const PAGE_SUB_LINE = "Centang menunjukkan bahwa institusi ini benar milik organisasinya.";
const PAGE_NOTE =
  "Lomba gratis tetap bisa tayang tanpa centang. Lomba berbayar membutuhkan centang. Cara mendapatkan centang";
const EMAIL_ORGANISATION_TEXT =
  "Cocok bila domain email organisasi Anda sama dengan domain situs web institusi ini.";
const MATCHING_STATE_LINE =
  "Email organisasi Anda: students.acme.example. Situs web: acme.example.";
const NO_ORGANIZATION_EMAIL_LINE = "Konfirmasi email organisasi Anda dulu di Dasbor penyelenggara.";
const NO_WEBSITE_LINE = "Isi situs web resmi di pengaturan profil institusi.";
const INSTAGRAM_HINT =
  "Pasang tautan ini di bio akun media sosial resmi organisasi Anda (Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads), atau di halaman tautan seperti Linktree atau lynk.id yang ada di bio itu. Tautan ke beranda Lombakita tidak dihitung.";
const PAGE_URL = "http://localhost:3000/institution/institusi-contoh";
const PENDING_REQUEST_LINE =
  "Permintaan Anda sedang diperiksa staf. Perkiraan 1x24 jam pada hari kerja.";
const NAME_CHECK_PENDING_LINE =
  "Nama institusi diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.";
const DOMAIN_TICKED_TOAST = "Domain cocok. Institusi ini kini mendapat centang.";
const INSTAGRAM_SENT_TOAST =
  "Tautan terkirim. Staf akan memeriksanya dalam 1x24 jam pada hari kerja.";
const STAFF_HISTORY_SENTENCE =
  "Institusi ini diverifikasi langsung oleh tim platform, tanpa pengajuan dokumen.";
const EMPTY_HISTORY_SENTENCE = "Riwayat peninjauan dokumen institusi akan muncul di sini.";

const REFUSAL_NO_ORGANIZATION_EMAIL = "Konfirmasi email organisasi Anda dulu.";
const REFUSAL_NO_WEBSITE = "Isi situs web resmi institusi dulu.";
const REFUSAL_DOMAIN_MISMATCH =
  "Domain email organisasi Anda tidak sama dengan domain situs web institusi ini.";
const REFUSAL_OWNER_TRUST_REMOVED =
  "Status tepercaya akun Anda dicabut staf, jadi centang tidak dapat didapat lewat email organisasi.";
const REFUSAL_LIVE_PAID =
  "Institusi ini punya lomba berbayar yang sedang tayang, jadi centang hanya bisa didapat lagi lewat dokumen agar staf memeriksa namanya.";
const REFUSAL_NAME_PROOF_NEEDS_DOCUMENTS =
  "Selama bukti nama berjalan, nama institusi hanya dapat dibuktikan lewat dokumen. Kirim dokumen sebelum batas waktunya.";
const REFUSAL_TICK_ALREADY_HELD =
  "Institusi ini sudah memiliki centang. Kirim dokumen bila staf meminta bukti nama.";
const REFUSAL_INSTAGRAM_INVALID =
  "Tautan belum benar. Gunakan tautan profil Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads.";
const REFUSAL_NOT_APPLICABLE =
  "Institusi pribadi mendapat centang lewat email organisasi atau media sosial.";

const CLOSURE_LINES = [
  "Centang institusi ini dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.",
  "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.",
  "Centang institusi lain milik Anda dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.",
  "Centang institusi lain milik Anda hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.",
  "Centang institusi ini dicabut atau ditolak staf. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
  "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
  "Centang institusi lain milik Anda dicabut atau ditolak staf. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
  "Centang institusi lain milik Anda hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
] as const;

const INSTAGRAM_LABEL = /^Tautan profil media sosial(?: \* \(wajib\)| \(opsional\))?$/;
const SUBMIT_PATH = "/api/v1/institutions/institusi-contoh/verification/submit";
const DOMAIN_PATH = "/api/v1/institutions/institusi-contoh/tick/domain";
const HISTORY_PATH = "/api/v1/institutions/institusi-contoh/verification/submissions";

const PENDING_SUBMISSION = {
  id: "sub-1",
  targetInstitutionType: "university",
  proposedDisplayName: null,
  status: "pending_review",
  submittedAt: "2026-11-01T00:00:00.000Z",
  reviewedAt: null,
  reviewerNotes: null,
  documentCount: 0,
};

const stubHistory = (submissions: unknown[] = []) => {
  const historyStub = vi
    .fn()
    .mockImplementation(async () => new Response(JSON.stringify({ submissions })));
  vi.stubGlobal("fetch", historyStub);
  return historyStub;
};

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const waitForPathCards = () => screen.findByRole("heading", { name: "Dokumen" });

const openFailureDialog = () => screen.findByRole("alertdialog", { name: "Pengajuan gagal" });

describe("the tile in the verification page header", () => {
  const headerOf = () => document.querySelector(".tile-header")!;

  it("shows the institution's logo when it has one", () => {
    mount({ logoUrl: "https://files.test/logo.png" });

    expect(headerOf().querySelector('img[src="https://files.test/logo.png"]')).not.toBeNull();
    expect(headerOf().querySelector(".motif-tile")).toBeNull();
  });

  it("shows the motif tile when the institution has no logo", () => {
    mount({ logoUrl: null });

    expect(headerOf().querySelector(".motif-tile")).not.toBeNull();
    expect(headerOf().querySelector("img")).toBeNull();
  });

  it("seeds the motif tile with the institution's name and not with the page title", () => {
    mount({ logoUrl: null });

    const shownTile = headerOf().querySelector(".motif-tile")!.outerHTML;

    expect(shownTile).toBe(motifTileHtml("Institusi Contoh"));
    expect(shownTile).not.toBe(motifTileHtml("Centang terverifikasi"));
  });

  it("gives way to the motif tile when the logo fails to load", () => {
    mount({ logoUrl: "https://files.test/expired.png" });

    fireEvent.error(headerOf().querySelector("img")!);

    expect(headerOf().querySelector("img")).toBeNull();
    expect(headerOf().querySelector(".motif-tile")).not.toBeNull();
  });
});

describe("the owner tick page", () => {
  beforeEach(() => {
    stubHistory();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("an unticked workspace shows the heading, the lead and the three path cards", async () => {
    mount();

    expect(screen.getByRole("heading", { name: "Centang terverifikasi" })).toBeTruthy();
    expect(screen.getByText(PAGE_SUB_LINE)).toBeTruthy();
    expect(
      screen.getByText(
        (_content, element) =>
          element?.classList.contains("feedback-body") === true &&
          element.textContent === PAGE_NOTE,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cara mendapatkan centang" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Email organisasi" })).toBeTruthy();
    expect(await waitForPathCards()).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Media sosial resmi" })).toBeTruthy();
    expect(screen.getByText(EMAIL_ORGANISATION_TEXT)).toBeTruthy();
    expect(screen.getByText(MATCHING_STATE_LINE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cocokkan domain" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kirim untuk diperiksa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kirim" })).toBeTruthy();
    expect(screen.getByLabelText(INSTAGRAM_LABEL)).toBeTruthy();
    expect(screen.getByText(INSTAGRAM_HINT)).toBeTruthy();
    expect(screen.getByText(PAGE_URL)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salin tautan" })).toBeTruthy();
  });

  it("links the tick section of the guide under the page lead", async () => {
    mount();

    const link = screen.getByRole("link", { name: "Cara mendapatkan centang" });
    expect(link.getAttribute("href")).toBe("/panduan#centang");
    await waitForPathCards();
  });

  it("the Email organisasi card shows what blocks it, in the order the domain route refuses", async () => {
    const blockedCases: Array<{ tickState: TickPageState; shows: string[]; hides?: string[] }> = [
      { tickState: tickStateWith({ workspaceClosure: "staff" }), shows: [CLOSURE_LINES[0]] },
      {
        tickState: tickStateWith({ workspaceClosure: "staff", organizationEmailDomain: null }),
        shows: [CLOSURE_LINES[0]],
        hides: [NO_ORGANIZATION_EMAIL_LINE],
      },
      {
        tickState: tickStateWith({ otherWorkspaceClosure: "automatic" }),
        shows: [CLOSURE_LINES[3]],
      },
      {
        tickState: tickStateWith({ hasPublishedPaidCompetition: true }),
        shows: [REFUSAL_LIVE_PAID],
      },
      {
        tickState: tickStateWith({ organizationEmailDomain: null }),
        shows: [NO_ORGANIZATION_EMAIL_LINE],
      },
      { tickState: tickStateWith({ websiteHost: null }), shows: [NO_WEBSITE_LINE] },
      {
        tickState: tickStateWith({ websiteHost: "other.example", domainsMatch: false }),
        shows: [
          "Email organisasi Anda: students.acme.example. Situs web: other.example.",
          REFUSAL_DOMAIN_MISMATCH,
        ],
      },
    ];

    for (const blockedCase of blockedCases) {
      const view = mount({ tickState: blockedCase.tickState });
      await waitForPathCards();

      for (const sentence of blockedCase.shows) {
        expect(screen.getAllByText(sentence).length).toBeGreaterThan(0);
      }
      for (const sentence of blockedCase.hides ?? []) {
        expect(screen.queryByText(sentence)).toBeNull();
      }
      expect(screen.queryByRole("button", { name: "Cocokkan domain" })).toBeNull();
      view.unmount();
    }
  });

  it("a closure line names its cause, its workspace and the workspace kind", async () => {
    const closureCases = [
      { institutionType: "university", key: "workspaceClosure", cause: "staff", line: 0 },
      { institutionType: "university", key: "workspaceClosure", cause: "automatic", line: 1 },
      { institutionType: "university", key: "otherWorkspaceClosure", cause: "staff", line: 2 },
      { institutionType: "university", key: "otherWorkspaceClosure", cause: "automatic", line: 3 },
      { institutionType: "personal", key: "workspaceClosure", cause: "staff", line: 4 },
      { institutionType: "personal", key: "workspaceClosure", cause: "automatic", line: 5 },
      { institutionType: "personal", key: "otherWorkspaceClosure", cause: "staff", line: 6 },
      { institutionType: "personal", key: "otherWorkspaceClosure", cause: "automatic", line: 7 },
    ] as const;

    for (const closureCase of closureCases) {
      const view = mount({
        institutionType: closureCase.institutionType,
        tickState: tickStateWith({ [closureCase.key]: closureCase.cause }),
      });
      await waitForPathCards();

      const line = CLOSURE_LINES[closureCase.line];
      if (closureCase.key === "workspaceClosure") {
        expect(screen.getAllByText(line)).toHaveLength(2);
        expect(screen.queryByRole("button", { name: "Kirim untuk diperiksa" })).toBeNull();
      } else {
        expect(screen.getAllByText(line)).toHaveLength(1);
        expect(screen.getByRole("button", { name: "Kirim untuk diperiksa" })).toBeTruthy();
      }
      view.unmount();
    }
  });

  it("pressing Cocokkan domain sends the Path A request for the expected user and reloads the page", async () => {
    mockSessionFetch.mockResolvedValue(
      jsonAnswer(200, {
        institution: { id: "inst-1", verificationStatus: "verified", tickPath: "domain" },
      }),
    );
    mount();

    fireEvent.click(screen.getByRole("button", { name: "Cocokkan domain" }));

    expect(await screen.findByText(DOMAIN_TICKED_TOAST)).toBeTruthy();
    expect(mockSessionFetch).toHaveBeenCalledTimes(1);
    expect(mockSessionFetch).toHaveBeenCalledWith("user-1", DOMAIN_PATH, { method: "POST" });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("a refused Path A press shows its sentence", async () => {
    const closedOn = (cause: string, closedInstitutionId: string) => ({
      error: {
        code: "institution_tick_path_a_closed",
        details: { cause, closedInstitutionId },
      },
    });
    const refusalCases: Array<{
      answer: () => Promise<Response>;
      sentence: string;
      refreshes: number;
    }> = [
      {
        answer: async () =>
          jsonAnswer(422, { error: { code: "institution_tick_no_organization_email" } }),
        sentence: REFUSAL_NO_ORGANIZATION_EMAIL,
        refreshes: 1,
      },
      {
        answer: async () => jsonAnswer(422, { error: { code: "institution_tick_no_website" } }),
        sentence: REFUSAL_NO_WEBSITE,
        refreshes: 1,
      },
      {
        answer: async () =>
          jsonAnswer(422, { error: { code: "institution_tick_domain_mismatch" } }),
        sentence: REFUSAL_DOMAIN_MISMATCH,
        refreshes: 1,
      },
      {
        answer: async () =>
          jsonAnswer(403, { error: { code: "institution_tick_owner_trust_removed" } }),
        sentence: REFUSAL_OWNER_TRUST_REMOVED,
        refreshes: 0,
      },
      {
        answer: async () =>
          jsonAnswer(409, { error: { code: "institution_tick_live_paid_competition" } }),
        sentence: REFUSAL_LIVE_PAID,
        refreshes: 1,
      },
      {
        answer: async () => jsonAnswer(409, closedOn("staff", "inst-1")),
        sentence: CLOSURE_LINES[0],
        refreshes: 1,
      },
      {
        answer: async () => jsonAnswer(409, closedOn("automatic", "inst-2")),
        sentence: CLOSURE_LINES[3],
        refreshes: 1,
      },
      {
        answer: async () => new Response("Internal Server Error", { status: 500 }),
        sentence: "Pengajuan gagal dikirim. Coba lagi.",
        refreshes: 0,
      },
      {
        answer: async () => {
          throw new TypeError("Failed to fetch");
        },
        sentence: NETWORK_ERROR_MESSAGE,
        refreshes: 0,
      },
    ];

    for (const refusalCase of refusalCases) {
      mockRefresh.mockClear();
      mockSessionFetch.mockImplementation(refusalCase.answer);
      const view = mount();

      fireEvent.click(await screen.findByRole("button", { name: "Cocokkan domain" }));

      const dialog = await openFailureDialog();
      expect(within(dialog).getByText(refusalCase.sentence)).toBeTruthy();
      expect(mockRefresh).toHaveBeenCalledTimes(refusalCase.refreshes);
      view.unmount();
    }
  });

  it("sending the Instagram link sends an instagram request for the expected user", async () => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(201, { submissionId: "sub-1", documents: [] }));
    const historyStub = stubHistory();
    mount();

    fireEvent.change(await screen.findByLabelText(INSTAGRAM_LABEL), {
      target: { value: "https://instagram.com/acme.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kirim untuk diperiksa" }));

    expect(await screen.findByText(INSTAGRAM_SENT_TOAST)).toBeTruthy();
    expect(mockSessionFetch).toHaveBeenCalledTimes(1);
    const [userId, url, init] = mockSessionFetch.mock.calls[0]!;
    expect(userId).toBe("user-1");
    expect(url).toBe(SUBMIT_PATH);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      path: "instagram",
      instagramUrl: "https://instagram.com/acme.org",
    });
    await waitFor(() => expect(historyStub).toHaveBeenCalledTimes(2));
    expect(historyStub.mock.calls.map(([historyUrl]) => historyUrl)).toEqual([
      HISTORY_PATH,
      HISTORY_PATH,
    ]);
  });

  it("a refused Instagram link shows its sentence", async () => {
    const refusalCases: Array<{
      status: number;
      body: unknown;
      sentence: string;
      refreshes: number;
    }> = [
      {
        status: 400,
        body: { error: { code: "institution_tick_instagram_invalid" } },
        sentence: REFUSAL_INSTAGRAM_INVALID,
        refreshes: 0,
      },
      {
        status: 409,
        body: {
          error: {
            code: "institution_tick_closed_needs_documents",
            details: { cause: "staff", closedInstitutionId: "inst-1" },
          },
        },
        sentence: CLOSURE_LINES[0],
        refreshes: 1,
      },
      {
        status: 409,
        body: { error: { code: "institution_name_proof_needs_documents" } },
        sentence: REFUSAL_NAME_PROOF_NEEDS_DOCUMENTS,
        refreshes: 1,
      },
      {
        status: 409,
        body: { error: { code: "institution_tick_already_held" } },
        sentence: REFUSAL_TICK_ALREADY_HELD,
        refreshes: 1,
      },
    ];

    for (const refusalCase of refusalCases) {
      mockRefresh.mockClear();
      mockSessionFetch.mockResolvedValue(jsonAnswer(refusalCase.status, refusalCase.body));
      const view = mount();

      fireEvent.change(await screen.findByLabelText(INSTAGRAM_LABEL), {
        target: { value: "https://instagram.com/acme.org" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Kirim untuk diperiksa" }));

      const dialog = await openFailureDialog();
      expect(within(dialog).getByText(refusalCase.sentence)).toBeTruthy();
      expect(mockRefresh).toHaveBeenCalledTimes(refusalCase.refreshes);
      view.unmount();
    }
  });

  it("a ticked workspace says how it won the tick", async () => {
    const tickedLines = {
      domain: "Institusi ini terverifikasi lewat email organisasi.",
      instagram: "Institusi ini terverifikasi lewat media sosial.",
      documents: "Institusi ini terverifikasi lewat dokumen.",
      staff: "Institusi ini terverifikasi lewat keputusan staf.",
    } as const;

    for (const tickPath of ["domain", "instagram", "documents", "staff"] as const) {
      const view = mount({ isVerified: true, tickPath });

      expect(screen.getByText(tickedLines[tickPath])).toBeTruthy();
      await screen.findByText("Belum ada pengajuan");
      expect(screen.queryByRole("heading", { name: "Media sosial resmi" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Dokumen" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Email organisasi" })).toBeNull();
      view.unmount();
    }
  });

  it("a Path A tick shows the name check, or the running proof with its date", async () => {
    const pendingView = mount({ isVerified: true, tickPath: "domain" });
    await screen.findByText("Belum ada pengajuan");
    expect(screen.getByText(NAME_CHECK_PENDING_LINE)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Dokumen" })).toBeNull();
    pendingView.unmount();

    const checkedView = mount({ isVerified: true, tickPath: "domain", nameChecked: true });
    await screen.findByText("Belum ada pengajuan");
    expect(screen.queryByText(NAME_CHECK_PENDING_LINE)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Dokumen" })).toBeNull();
    checkedView.unmount();

    mount({
      isVerified: true,
      tickPath: "domain",
      nameProofDueAt: "2026-12-31T00:00:00.000Z",
    });
    await waitForPathCards();
    const dueDate = formatDateIn(new Date("2026-12-31T00:00:00.000Z"), "longDate", undefined);
    const proofLine = `Staf meminta bukti bahwa institusi ini berhak memakai nama Institusi Contoh. Kirim dokumen sebagai bukti sebelum ${dueDate}. Tanpa bukti, centang dicabut otomatis.`;
    expect(
      screen.getByText(
        (_, element) => element?.tagName === "P" && element.textContent === proofLine,
      ),
    ).toBeTruthy();
    expect(screen.getByText(REFUSAL_TICK_ALREADY_HELD)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim untuk diperiksa" })).toBeNull();
    expect(screen.getByRole("button", { name: "Kirim" })).toBeTruthy();
  });

  it("the held-tick sentence is a plain note, and a line that blocks the social link stays a warning", async () => {
    const held = mount({
      isVerified: true,
      tickPath: "domain",
      nameProofDueAt: "2026-12-31T00:00:00.000Z",
    });
    await waitForPathCards();

    const heldLine = screen.getByText(REFUSAL_TICK_ALREADY_HELD);
    expect(heldLine.className).toBe("muted-copy");
    expect(heldLine.closest(".card-notice")).toBeNull();
    held.unmount();

    mount({ tickState: tickStateWith({ hasPublishedPaidCompetition: true }) });
    await waitForPathCards();

    const socialCard = screen
      .getByRole("heading", { name: "Media sosial resmi" })
      .closest("section");
    const blockLine = within(socialCard as HTMLElement).getByText(REFUSAL_LIVE_PAID);
    expect(blockLine.closest(".card-notice")).not.toBeNull();
  });

  it("a Path A tick with a running name proof shows the held-tick sentence in place of the Instagram form", async () => {
    mount({ isVerified: true, tickPath: "domain", nameProofDueAt: "2026-12-31T00:00:00.000Z" });
    await waitForPathCards();

    expect(screen.getByRole("heading", { name: "Media sosial resmi" })).toBeTruthy();
    expect(screen.getByText(REFUSAL_TICK_ALREADY_HELD)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim untuk diperiksa" })).toBeNull();
    expect(screen.queryByLabelText(INSTAGRAM_LABEL)).toBeNull();
    expect(screen.getByRole("button", { name: "Kirim" })).toBeTruthy();
  });

  it("a pending request shows the staff check line and holds the Instagram and document forms", async () => {
    stubHistory([PENDING_SUBMISSION]);
    mount();

    expect(await screen.findByText(PENDING_REQUEST_LINE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim untuk diperiksa" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cocokkan domain" })).toBeTruthy();
  });

  it("a personal workspace sends no documents", async () => {
    mount({ institutionType: "personal" });

    expect(await screen.findByText(REFUSAL_NOT_APPLICABLE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
    expect(screen.getByRole("button", { name: "Kirim untuk diperiksa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cocokkan domain" })).toBeTruthy();
  });

  it("the empty history names the platform team only for a staff tick", async () => {
    const staffView = mount({ isVerified: true, tickPath: "staff" });
    expect(await screen.findByText(STAFF_HISTORY_SENTENCE)).toBeTruthy();
    staffView.unmount();

    mount({ isVerified: true, tickPath: "domain" });
    expect(await screen.findByText(EMPTY_HISTORY_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(STAFF_HISTORY_SENTENCE)).toBeNull();
  });
});

describe("the staff row of the history", () => {
  const STAFF_ROW_TEXT = "Diverifikasi oleh staf Lombakita";
  const VERIFIED_AT = "2026-11-05T03:00:00.000Z";
  const historyCount = () =>
    screen
      .getByRole("heading", { name: "Riwayat verifikasi" })
      .closest(".page-card-head")
      ?.querySelector("[data-pill='count']")?.textContent;

  beforeEach(() => {
    stubHistory();
  });

  it("stands the history table on the page under its heading, not inside a card", async () => {
    mount({ isVerified: true, tickPath: "staff", verifiedAt: VERIFIED_AT });

    const table = (await screen.findByText(STAFF_ROW_TEXT)).closest("table") as HTMLElement;
    const section = table.closest("section") as HTMLElement;
    expect(section.classList.contains("ui-page-section")).toBe(true);
    expect(section.classList.contains("page-card")).toBe(false);
    expect(within(section).getByRole("heading", { name: "Riwayat verifikasi" })).toBeTruthy();
  });

  it("shows one row Diverifikasi oleh staf Lombakita with its date for a staff tick and counts 1", async () => {
    mount({ isVerified: true, tickPath: "staff", verifiedAt: VERIFIED_AT });

    const row = (await screen.findByText(STAFF_ROW_TEXT)).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("2026");
    expect(historyCount()).toBe("1");
    expect(screen.queryByText("Belum ada pengajuan")).toBeNull();
  });

  it("keeps the empty state of a staff tick that has no stored date", async () => {
    mount({ isVerified: true, tickPath: "staff", verifiedAt: null });

    expect(await screen.findByText(STAFF_HISTORY_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(STAFF_ROW_TEXT)).toBeNull();
    expect(historyCount()).toBe("0");
  });

  it("shows no staff row for a tick of another path even with a stored date", async () => {
    mount({ isVerified: true, tickPath: "domain", verifiedAt: VERIFIED_AT });

    expect(await screen.findByText(EMPTY_HISTORY_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(STAFF_ROW_TEXT)).toBeNull();
  });

  it("adds the staff row to the submissions of the history and counts both", async () => {
    stubHistory([PENDING_SUBMISSION]);

    mount({ isVerified: true, tickPath: "staff", verifiedAt: VERIFIED_AT });

    expect(await screen.findByText(STAFF_ROW_TEXT)).toBeTruthy();
    await waitFor(() => expect(historyCount()).toBe("2"));
    expect(screen.getByText("Menunggu ditinjau")).toBeTruthy();
  });
});

describe("the suspended workspace notice", () => {
  it("tells the owner the workspace is suspended", () => {
    mount({ isVerified: true, tickPath: "staff", isSuspended: true });

    expect(screen.getByText("Institusi ditangguhkan")).toBeTruthy();
  });

  it("says nothing about suspension for a workspace that runs normally", () => {
    mount({ isVerified: true, tickPath: "staff" });

    expect(screen.queryByText("Institusi ditangguhkan")).toBeNull();
  });
});

describe("the verification history on a phone", () => {
  it("shows the verification history as cards on a phone", async () => {
    stubHistory([PENDING_SUBMISSION]);

    mount({ isVerified: false });

    await screen.findByRole("heading", { name: "Riwayat verifikasi" });
    await waitFor(() => {
      expect(document.querySelector(".ui-table-frame")?.getAttribute("data-stacked")).toBe("true");
    });
  });
});

describe("the progress of the verification documents", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions: [] }))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const startSendingTwoDocuments = async () => {
    const documents = ["npwp", "nib"].map((documentType) => ({
      documentType,
      uploadUrl: `https://storage.example/${documentType}`,
      r2Key: documentType,
    }));
    mockSessionFetch.mockResolvedValue(
      new Response(JSON.stringify({ documents }), { status: 201 }),
    );
    const uploads = stubStorageUploads();
    mount({ institutionType: "company" });
    await screen.findByRole("button", { name: "Kirim" });
    const inputs = ["doc-npwp", "doc-nib"].map((inputId) => document.getElementById(inputId)!);
    inputs.forEach((input, index) => {
      const file = new File([new Uint8Array([30, 70][index]!)], `dokumen-${index}.pdf`, {
        type: "application/pdf",
      });
      fireEvent.change(input, { target: { files: [file] } });
    });
    const send = screen.getByRole("button", { name: "Kirim" });
    fireEvent.click(send);
    await waitFor(() => expect(uploads).toHaveLength(1));
    return { uploads, send };
  };

  const percentShown = () => screen.getByRole("progressbar").getAttribute("aria-valuenow");

  it("names the size of each very file that goes to storage", async () => {
    const { uploads } = await startSendingTwoDocuments();
    const sent = JSON.parse(String(mockSessionFetch.mock.calls[0]![2].body));

    act(() => uploads[0]!.answer(200));
    await waitFor(() => expect(uploads).toHaveLength(2));

    expect(sent.documents.map((entry: { fileSizeBytes: number }) => entry.fileSizeBytes)).toEqual(
      uploads.map((upload) => upload.body!.size),
    );
    expect(
      sent.documents.map((entry: { originalFileName: string }) => entry.originalFileName),
    ).toEqual(uploads.map((upload) => upload.body!.name));
  });

  it("shows one bar over the bytes of all the documents until they are sent", async () => {
    const { uploads, send } = await startSendingTwoDocuments();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(send.getAttribute("aria-busy")).toBe("true");

    act(() => uploads[0]!.sendBytes(30));
    expect(percentShown()).toBe("30");

    act(() => uploads[0]!.answer(200));
    await waitFor(() => expect(uploads).toHaveLength(2));
    act(() => uploads[1]!.sendBytes(70));
    expect(percentShown()).toBe("100");

    act(() => uploads[1]!.answer(200));
    expect(
      await screen.findByText(
        "Dokumen berhasil dikirim. Kami akan meninjau dalam 1 sampai 3 hari kerja.",
      ),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("shows no bar after a refused upload and names the document", async () => {
    const { uploads } = await startSendingTwoDocuments();

    act(() => uploads[0]!.answer(403));
    await waitFor(() => expect(uploads).toHaveLength(2));
    act(() => uploads[1]!.answer(200));

    expect(
      await screen.findByText(/^Pengajuan dibuat, tetapi dokumen berikut gagal diunggah: NPWP/),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });
});

describe("the size limit of a verification document", () => {
  const LIMIT_BYTES = 50 * 1024 * 1024;

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions: [] }))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const sendADocumentOfSize = async (sizeBytes: number) => {
    mount();
    const input = await screen.findByLabelText(/^SK pendirian(?: \* \(wajib\)| \(opsional\))?$/);
    const file = new File(["%PDF-1.4"], "sk-pendirian.pdf", { type: "application/pdf" });
    Object.defineProperty(file, "size", { value: sizeBytes });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
  };

  it("sends nothing for a document one byte above 50 MB and says why", async () => {
    mockSessionFetch.mockResolvedValue(new Response("{}", { status: 400 }));

    await sendADocumentOfSize(LIMIT_BYTES + 1);
    await act(async () => {});

    expect(mockSessionFetch).not.toHaveBeenCalled();
    expect(await screen.findByText("Ukuran berkas melebihi 50 MB.")).toBeTruthy();
    expect(screen.getByRole("alertdialog", { name: "Pengajuan gagal" })).toBeTruthy();
  });

  it("sends a document of exactly 50 MB", async () => {
    mockSessionFetch.mockResolvedValue(
      new Response(JSON.stringify({ documents: [] }), { status: 201 }),
    );

    await sendADocumentOfSize(LIMIT_BYTES);

    await waitFor(() => expect(mockSessionFetch).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(String(mockSessionFetch.mock.calls[0]![2].body));
    expect(sent.documents[0].fileSizeBytes).toBe(LIMIT_BYTES);
  });

  it.each([
    ["verification_document_too_large", "Ukuran berkas melebihi 50 MB."],
    ["invalid_payload", "Muat ulang halaman, lalu unggah berkas sekali lagi."],
  ])("says what to do when the request is refused with %s", async (code, sentence) => {
    mockSessionFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: { code } }), { status: 422 }),
    );

    await sendADocumentOfSize(1024);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("choosing an empty verification document", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions: [] }))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("refuses it before any request", async () => {
    mockSessionFetch.mockResolvedValue(new Response("{}", { status: 400 }));
    mount();
    const input = await screen.findByLabelText(/^SK pendirian(?: \* \(wajib\)| \(opsional\))?$/);
    const file = new File([], "sk-pendirian.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
    await act(async () => {});

    expect(mockSessionFetch).not.toHaveBeenCalled();
    const dialog = await openFailureDialog();
    expect(dialog.textContent).toContain("Berkas kosong. Pilih berkas lain.");
  });
});
