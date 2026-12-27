// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import {
  CandidateDocumentRequestPanel,
  type CandidateDocumentRequest,
} from "./candidate-document-request-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PUT_URL = "https://storage.example.test/put";
const OPEN_URL = "https://storage.example.test/signed-link";
const FUTURE_DUE = "2030-11-20T16:30:00.000Z";

const requestFixture = (
  overrides: Partial<CandidateDocumentRequest> = {},
): CandidateDocumentRequest => ({
  id: "req-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: FUTURE_DUE,
  status: "requested",
  scope: "each_member",
  displayStatus: "requested",
  isOverdue: false,
  isLate: false,
  uploadsClosedAtStart: false,
  reviewNote: null,
  files: [
    {
      id: "file-1",
      originalFileName: "kartu.pdf",
      fileSizeBytes: 1024,
      createdAt: "2026-11-20T03:00:00.000Z",
    },
  ],
  ...overrides,
});

const renderPanel = (
  language: AppLanguage,
  requests: CandidateDocumentRequest[] = [requestFixture()],
  uploadsPaused = false,
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CandidateDocumentRequestPanel
          step={1}
          expectedUserId="user-1"
          uploadsPaused={uploadsPaused}
          requests={requests}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const VIEW_NAMES: Record<AppLanguage, string> = { id: "Lihat kartu.pdf", en: "View kartu.pdf" };
const DELETE_NAMES: Record<AppLanguage, string> = {
  id: "Hapus kartu.pdf",
  en: "Delete kartu.pdf",
};
const SEND_NAMES: Record<AppLanguage, string> = { id: "Kirim", en: "Send" };

const chooseFile = (file: File) => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
};

const card = () => new File(["isi"], "ktp.pdf", { type: "application/pdf" });

type RequestName = "open" | "delete" | "upload address" | "finalize";

const ACTIONS: Record<RequestName, (language: AppLanguage) => void> = {
  open: (language) => fireEvent.click(screen.getByRole("button", { name: VIEW_NAMES[language] })),
  delete: (language) =>
    fireEvent.click(screen.getByRole("button", { name: DELETE_NAMES[language] })),
  "upload address": (language) => {
    chooseFile(card());
    fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
  },
  finalize: (language) => {
    chooseFile(card());
    fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
  },
};

// The requests before the refused one succeed.
const refuseRequest = (request: RequestName, code: string) => {
  const refusal = () => new Response(JSON.stringify({ error: { code } }), { status: 409 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === PUT_URL) return new Response(null, { status: 200 });
      if (url.endsWith("/files") && request === "finalize") {
        return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "doc-key-1" }));
      }
      return refusal();
    }),
  );
  answerStorageUploadsWithFetch();
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every refusal in both languages", () => {
  const REQUESTS: RequestName[] = ["open", "delete", "upload address", "finalize"];

  // The sentences every request shares, as [code, Indonesian, English].
  const SHARED_REFUSALS = [
    [
      "document_uploads_closed",
      "Unggahan dokumen ditutup saat acara dimulai.",
      "Document uploads closed when the event started.",
    ],
    [
      "document_registration_cancelled",
      "Pendaftaran ini sudah dibatalkan.",
      "This registration has been canceled.",
    ],
    [
      "forbidden",
      "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      "Your account is not a candidate account. Sign in with a candidate account to continue.",
    ],
    [
      "document_request_file_type_not_allowed",
      "Format tidak didukung. Unggah PDF, JPG, PNG, atau WebP.",
      "This format is not supported. Upload a PDF, JPG, PNG or WebP.",
    ],
    [
      "document_request_file_invalid",
      "Berkas ditolak saat verifikasi. Coba berkas lain.",
      "The file was rejected during the check. Try another file.",
    ],
    [
      "document_request_file_too_large",
      "Ukuran berkas melebihi batas 10 MB.",
      "The file is larger than the limit of 10 MB.",
    ],
    [
      "document_request_not_found",
      "Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      "The request was not found. Reload the page, then try again.",
    ],
    [
      "document_request_wrong_status",
      "Status permintaan ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      "The status of this request has changed. Reload the page, then try again.",
    ],
    [
      "document_request_storage_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "competition_frozen",
      "Unggahan dijeda selama pemeriksaan. Berkas yang sudah Anda kirim tetap tersimpan.",
      "Uploads are paused during the check. The files you have already sent stay saved.",
    ],
  ] as const;

  // As [request, code, Indonesian, English].
  const REFUSALS: ReadonlyArray<readonly [RequestName, string, string, string]> = [
    ...REQUESTS.flatMap((request) => SHARED_REFUSALS.map((row) => [request, ...row] as const)),
    [
      "upload address",
      "document_request_invalid_value",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    ...(["open", "delete", "finalize"] as const).map(
      (request) =>
        [
          request,
          "document_request_invalid_value",
          "Data berkas tidak lengkap. Unggah berkas lagi lalu kirim ulang.",
          "The file details are incomplete. Choose the file again, then send it.",
        ] as const,
    ),
    [
      "upload address",
      "rate_limited",
      "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      "Too many upload requests. Try again in a few minutes.",
    ],
    [
      "finalize",
      "document_request_file_not_found",
      "Berkas belum selesai terunggah. Unggah ulang berkas Anda.",
      "The file has not finished uploading. Upload your file again.",
    ],
    [
      "delete",
      "document_request_file_not_found",
      "Dokumen tidak ditemukan. Muat ulang halaman.",
      "The document was not found. Reload the page.",
    ],
    [
      "open",
      "a_code_without_a_sentence",
      "Gagal membuka berkas. Coba lagi.",
      "Could not open the file. Try again.",
    ],
    [
      "delete",
      "a_code_without_a_sentence",
      "Gagal menghapus dokumen. Coba lagi.",
      "Could not delete the document. Try again.",
    ],
    [
      "upload address",
      "a_code_without_a_sentence",
      "Gagal menyiapkan unggahan. Coba lagi.",
      "Could not prepare the upload. Try again.",
    ],
    [
      "finalize",
      "a_code_without_a_sentence",
      "Gagal menyimpan dokumen. Coba lagi.",
      "Could not save the document. Try again.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([request, code, indonesian, english]) => [
    ["id", request, code, indonesian] as const,
    ["en", request, code, english] as const,
  ]);

  it.each(CASES)(
    "says in %s what the %s answered with %s",
    async (language, request, code, sentence) => {
      refuseRequest(request, code);
      renderPanel(language);

      ACTIONS[request](language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

const badgeTexts = () =>
  Array.from(document.querySelectorAll(".status-badge"), (badge) => badge.textContent);

const dueTimeText = () => document.querySelector(".document-table-time")?.textContent;

describe("the document card in English", () => {
  it("names the card, its columns, the due time and the upload row", () => {
    renderPanel("en", [requestFixture({ files: [] })]);

    expect(screen.getByRole("heading", { name: "Requested documents" })).toBeTruthy();
    expect(
      screen.getByText(
        "The organizer asks for documents to make sure that you meet the rules of the competition. Your registration stays active during this process.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((column) => column.textContent)).toEqual([
      "Document",
      "Deadline",
      "File",
      "Status",
    ]);
    expect(dueTimeText()).toBe("at 23:30");
    expect(screen.getByLabelText("No file yet")).toBeTruthy();
    expect(screen.getByText("Attach a document", { exact: false })).toBeTruthy();
    expect(screen.getByText("PDF, JPG, PNG or WebP (max. 10 MB).")).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("offers a file with its two actions", () => {
    renderPanel("en");

    expect(screen.getByRole("button", { name: "View kartu.pdf" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Delete kartu.pdf" })).toBeTruthy();
  });

  it("names each status", () => {
    const statuses = [
      "requested",
      "unfulfilled",
      "submitted",
      "accepted",
      "rejected",
      "cancelled",
    ] as const;

    renderPanel(
      "en",
      statuses.map((displayStatus) =>
        requestFixture({ id: `req-${displayStatus}`, displayStatus, files: [] }),
      ),
    );

    expect(badgeTexts()).toEqual([
      "Requested",
      "Not provided",
      "Waiting for review",
      "Accepted",
      "Rejected",
      "Canceled",
    ]);
  });

  it("says that a document was sent after the deadline", () => {
    renderPanel("en", [
      requestFixture({ status: "submitted", displayStatus: "submitted", isLate: true }),
    ]);

    expect(screen.getByText("Sent after the deadline")).toBeTruthy();
  });

  it("says that the deadline of an overdue request has passed", () => {
    renderPanel("en", [requestFixture({ displayStatus: "unfulfilled", isOverdue: true })]);

    expect(
      screen.getByText(
        "The deadline has passed. You can still upload, but the organizer can already make a decision.",
      ),
    ).toBeTruthy();
  });

  it("says that a document is for the whole team", () => {
    renderPanel("en", [requestFixture({ scope: "once_per_team" })]);

    expect(
      screen.getByText(
        "A document for the whole team. Every team member can upload, replace or delete its files.",
      ),
    ).toBeTruthy();
  });

  it("gives the reason of a rejection as typed", () => {
    renderPanel("en", [
      requestFixture({ status: "rejected", displayStatus: "rejected", reviewNote: "Buram" }),
    ]);

    expect(screen.getByText("Document rejected. Reason: Buram")).toBeTruthy();
  });

  it("gives the reason of a new upload as typed", () => {
    renderPanel("en", [requestFixture({ reviewNote: "Buram" })]);

    expect(screen.getByText("Needs to be uploaded again. Reason: Buram")).toBeTruthy();
  });

  it("says that uploads closed when the event started", () => {
    renderPanel("en", [requestFixture({ uploadsClosedAtStart: true })]);

    expect(screen.getByText("Document uploads closed when the event started.")).toBeTruthy();
  });

  it("says that uploads are paused", () => {
    renderPanel("en", [requestFixture()], true);

    expect(
      screen.getByText(
        "Uploads are paused during the check. The files you have already sent stay saved.",
      ),
    ).toBeTruthy();
  });

  it.each([
    [
      "a file of a wrong type",
      new File(["isi"], "berkas.zip"),
      "This format is not supported. Upload a PDF, JPG, PNG or WebP.",
    ],
    ["an empty file", new File([], "ktp.pdf"), "The file is empty."],
  ])("refuses %s as it is chosen", async (_case, file, sentence) => {
    renderPanel("en");

    chooseFile(file);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("the due time of a document in Indonesian", () => {
  it("is written after pukul with a dot", () => {
    renderPanel("id");

    expect(dueTimeText()).toBe("pukul 23.30");
  });
});

describe("what a candidate does on the document card in English", () => {
  const answerEveryRequest = () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === PUT_URL) return new Response(null, { status: 200 });
        if (url.endsWith("/files")) {
          return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "doc-key-1" }));
        }
        return new Response("{}");
      }),
    );
    answerStorageUploadsWithFetch();
  };

  it("says that the document is uploaded", async () => {
    answerEveryRequest();
    renderPanel("en");

    ACTIONS.finalize("en");

    expect(await screen.findByText("Document uploaded.")).toBeTruthy();
  });

  it("says that a file is deleted", async () => {
    answerEveryRequest();
    renderPanel("en");

    ACTIONS.delete("en");

    expect(await screen.findByText("kartu.pdf deleted.")).toBeTruthy();
  });

  it("opens the file the server links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ url: OPEN_URL }))),
    );
    const openMock = vi.fn();
    vi.stubGlobal("open", openMock);
    renderPanel("en");

    ACTIONS.open("en");

    await vi.waitFor(() =>
      expect(openMock).toHaveBeenCalledWith(OPEN_URL, "_blank", "noopener,noreferrer"),
    );
  });

  it.each([
    ["upload address", "The upload failed because of a connection problem."],
    ["open", "Could not open the file because of a connection problem."],
    ["delete", "Could not delete the document because of a connection problem."],
  ] as const)("says that the connection broke at the %s", async (request, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    renderPanel("en");

    ACTIONS[request]("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says that the upload to storage failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === PUT_URL) return new Response(null, { status: 403 });
        return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "doc-key-1" }));
      }),
    );
    answerStorageUploadsWithFetch();
    renderPanel("en");

    ACTIONS.finalize("en");

    expect(await screen.findByText("The upload failed. Try again.")).toBeTruthy();
  });
});

describe("a refusal that any route can send, on a document request", () => {
  it.each(["open", "delete", "upload address", "finalize"] as const)(
    "of %s is said in English",
    async (request) => {
      refuseRequest(request, "unauthenticated");
      renderPanel("en");

      ACTIONS[request]("en");

      expect(
        await screen.findByText("Your session has ended. Sign in again, then try again."),
      ).toBeTruthy();
    },
  );
});
