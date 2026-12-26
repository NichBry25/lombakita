// @vitest-environment jsdom

// The candidate's document panel while the competition is under staff review: uploads and removals
// are withheld and the files already sent stay listed. Rendered inside the real
// UIPrimitivesProvider so the toast is the real one.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import {
  CandidateDocumentRequestPanel,
  type CandidateDocumentRequest,
} from "./candidate-document-request-panel";
import { stubStorageUploads } from "@/test/fake-storage-upload";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const OVERDUE_SENTENCE =
  "Batas waktu sudah lewat. Anda masih dapat mengunggah, tetapi penyelenggara sudah dapat mengambil keputusan.";

const requestFixture = (overrides: Partial<CandidateDocumentRequest> = {}) => ({
  id: "req-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
  status: "requested" as const,
  scope: "each_member" as const,
  displayStatus: "requested" as const,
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

const renderPanel = (uploadsPaused: boolean, overrides: Partial<CandidateDocumentRequest> = {}) =>
  render(
    <UIPrimitivesProvider>
      <CandidateDocumentRequestPanel
        step={1}
        expectedUserId="user-1"
        uploadsPaused={uploadsPaused}
        requests={[requestFixture(overrides)]}
      />
    </UIPrimitivesProvider>,
  );

const TEAM_REQUEST_SENTENCE =
  "Dokumen untuk seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau menghapus berkasnya.";

describe("the document panel scope line", () => {
  it("a team request says the whole team can act on it", () => {
    renderPanel(false, { scope: "once_per_team" });
    expect(screen.getByText(TEAM_REQUEST_SENTENCE)).toBeTruthy();
  });

  it("an each-member request does not say it", () => {
    renderPanel(false, { scope: "each_member" });
    expect(screen.queryByText(TEAM_REQUEST_SENTENCE)).toBeNull();
  });
});

describe("the document panel while the competition is under staff review", () => {
  it("pauses uploads and file removal while the competition is under review", () => {
    renderPanel(true, { isOverdue: true });

    expect(screen.getAllByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toHaveLength(1);
    expect(screen.getByText("kartu.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unggah" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus kartu.pdf" })).toBeNull();
    expect(screen.queryByText(OVERDUE_SENTENCE)).toBeNull();
  });

  it("offers upload and removal when uploads are not paused", () => {
    renderPanel(false);

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
    expect(screen.getByRole("button", { name: "Kirim" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unggah" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hapus kartu.pdf" })).toBeTruthy();
  });

  it("closes an open request whose event has started and says why", () => {
    renderPanel(false, { uploadsClosedAtStart: true, isOverdue: true });

    expect(screen.getAllByText("Unggahan dokumen ditutup saat acara dimulai.")).toHaveLength(1);
    expect(screen.getByText("kartu.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unggah" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus kartu.pdf" })).toBeNull();
    expect(screen.queryByText(OVERDUE_SENTENCE)).toBeNull();
  });

  it("names an upload refused because the competition is under review", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "competition_frozen" } }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    renderPanel(false);
    const input = document.getElementById("document-request-req-1-file") as HTMLInputElement;
    const file = new File(["isi"], "ktp.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

    const refusal = await screen.findByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE);
    expect(refusal.closest("[data-toast-type]")?.getAttribute("data-toast-type")).toBe("error");
  });
});

describe("the candidate's own document files", () => {
  it("puts the file name and the view action in the same file row", () => {
    renderPanel(true);

    const viewButton = screen.getByRole("button", { name: "Lihat kartu.pdf" });
    const row = viewButton.closest(".file-row");
    expect(row?.querySelector(".file-row-name")?.textContent).toBe("kartu.pdf");
    expect(row?.querySelector(".file-row-actions")?.contains(viewButton)).toBe(true);
  });

  it("shows the file from the text link Lihat with the eye icon", () => {
    renderPanel(true);

    const viewButton = screen.getByRole("button", { name: "Lihat kartu.pdf" });

    expect(viewButton.getAttribute("data-variant")).toBe("link");
    expect(viewButton.textContent).toBe("Lihat");
  });

  it("marks a file name wider than its row as hidden after the visible part", () => {
    const longName = `${"surat-keterangan-aktif-kuliah-".repeat(6)}semester-ganjil.pdf`;
    renderPanel(false, {
      files: [
        {
          id: "file-1",
          originalFileName: longName,
          fileSizeBytes: 1024,
          createdAt: "2026-11-20T03:00:00.000Z",
        },
      ],
    });
    const nameRow = screen.getByText(longName);
    Object.defineProperty(nameRow, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(nameRow, "clientWidth", { configurable: true, value: 240 });

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    expect(nameRow.classList.contains("file-row-name")).toBe(true);
    expect(nameRow.getAttribute("data-more-after")).toBe("true");
  });

  it("offers Lihat even while uploads are paused, and opens the linked file in a new tab", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ url: "https://r2.example/kartu" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const openMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("open", openMock);
    renderPanel(true);

    fireEvent.click(screen.getByRole("button", { name: "Lihat kartu.pdf" }));

    await vi.waitFor(() =>
      expect(openMock).toHaveBeenCalledWith(
        "https://r2.example/kartu",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    const [calledUrl] = fetchMock.mock.calls[0] as unknown as [string];
    expect(calledUrl).toBe("/api/v1/me/document-requests/req-1/files/file-1");
  });
});

describe("the progress of sending a document", () => {
  const startSending = async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/files")
          ? new Response(
              JSON.stringify({ uploadUrl: "https://storage.example.test/put", r2Key: "doc-1" }),
            )
          : new Response("{}"),
      ),
    );
    const uploads = stubStorageUploads();
    renderPanel(false);
    const input = document.getElementById("document-request-req-1-file") as HTMLInputElement;
    const file = new File(["isi"], "ktp.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    const send = screen.getByRole("button", { name: "Kirim" });
    fireEvent.click(send);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    return { upload: uploads[0]!, send, file };
  };

  it("names the size of the very file that goes to storage", async () => {
    const { upload, file } = await startSending();
    const [, init] = vi.mocked(fetch).mock.calls[0]!;

    expect(JSON.parse(String(init?.body))).toEqual({
      originalFileName: "ktp.pdf",
      contentType: "application/pdf",
      fileSizeBytes: 3,
    });
    expect(upload.body).toBe(file);
  });

  it.each([
    [200, "Dokumen berhasil diunggah."],
    [403, "Unggahan ke penyimpanan gagal. Coba lagi."],
  ])("shows one bar until the upload answered %i is over", async (status, sentence) => {
    const { upload, send } = await startSending();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(send.getAttribute("aria-busy")).toBe("true");

    act(() => upload.answer(status));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("a request for the upload address that is refused as incomplete", () => {
  it("says to load the page again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "document_request_invalid_value" } }), {
            status: 400,
          }),
      ),
    );
    const { container } = renderPanel(false);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "kartu.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

    expect(
      await screen.findByText("Muat ulang halaman, lalu unggah berkas sekali lagi."),
    ).toBeTruthy();
  });
});
