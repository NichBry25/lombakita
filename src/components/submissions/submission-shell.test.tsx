// @vitest-environment jsdom

// The submission shell: the upload step while the competition is under staff review, the absence of
// any finalize step, and the closed state once the entry window ends. Rendered inside the real
// UIPrimitivesProvider so the toast is the real one.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { SubmissionShell } from "./submission-shell";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The card's description says the last upload is the one judged, so the closed line is short.
const ENTRY_LOCKED_MESSAGE = "Pengumpulan karya sudah ditutup.";
const WINDOW_CLOSED_MESSAGE = "Jendela pengumpulan karya belum dibuka atau sudah ditutup.";

const SENT_AT = "2026-11-02T10:00:00.000Z";

type ShellOverrides = {
  uploadsPaused?: boolean;
  registrationCancelled?: boolean;
  windowOpen?: boolean;
  windowClosedMessage?: string | null;
  hasEntry?: boolean;
  description?: string | null;
};

const renderShell = ({
  uploadsPaused = false,
  registrationCancelled = false,
  windowOpen = true,
  windowClosedMessage = null,
  hasEntry = true,
  description = null,
}: ShellOverrides = {}) =>
  render(
    <UIPrimitivesProvider>
      <SubmissionShell
        step={1}
        expectedUserId="user-1"
        competitionId="comp-1"
        registrationId="reg-1"
        windowOpen={windowOpen}
        windowClosedMessage={windowClosedMessage}
        registrationCancelled={registrationCancelled}
        uploadsPaused={uploadsPaused}
        initialSubmission={
          hasEntry
            ? {
                fileName: "karya.pdf",
                fileErased: false,
                version: 1,
                submittedAt: SENT_AT,
                description,
              }
            : null
        }
      />
    </UIPrimitivesProvider>,
  );

describe("the submission shell while the competition is under staff review", () => {
  it("pauses the upload step while the competition is under review", () => {
    renderShell({ uploadsPaused: true });

    expect(screen.getByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeTruthy();
    expect(screen.getByText("karya.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
  });

  it("offers the upload step when uploads are not paused", () => {
    renderShell({ uploadsPaused: false });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
    expect(screen.getByRole("button", { name: "Kirim" })).toBeTruthy();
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
    const { container } = renderShell({ uploadsPaused: false });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "karya-baru.pdf", { type: "application/pdf" });

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

    const refusal = await screen.findByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE);
    expect(refusal.closest("[data-toast-type]")?.getAttribute("data-toast-type")).toBe("error");
  });

  it("says nothing of the pause on a cancelled registration", () => {
    renderShell({ uploadsPaused: true, registrationCancelled: true });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
  });
});

describe("the submission shell has no finalize step", () => {
  const states: Array<[string, ShellOverrides]> = [
    ["an open window with an entry", {}],
    ["an open window without an entry", { hasEntry: false }],
    ["a paused competition", { uploadsPaused: true }],
    ["a cancelled registration", { registrationCancelled: true }],
    ["a closed window with an entry", { windowOpen: false }],
    ["a closed window without an entry", { windowOpen: false, hasEntry: false }],
  ];

  it.each(states)("shows no finalize text and no finalize button for %s", (_label, overrides) => {
    const { container } = renderShell(overrides);

    expect(container.textContent).not.toMatch(/finalisasi/i);
    expect(screen.queryByRole("button", { name: /finalisasi/i })).toBeNull();
  });
});

describe("the submission shell once the entry window is closed", () => {
  it("tells the participant the last upload is the one that is judged when an entry exists", () => {
    renderShell({ windowOpen: false });

    expect(screen.getByText(ENTRY_LOCKED_MESSAGE)).toBeTruthy();
    expect(screen.getByText("karya.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim" })).toBeNull();
  });

  it("keeps the plain closed text when there is no entry", () => {
    renderShell({ windowOpen: false, hasEntry: false });

    expect(screen.getByText(WINDOW_CLOSED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(ENTRY_LOCKED_MESSAGE)).toBeNull();
  });
});

describe("the dated closed note of the submission shell", () => {
  const OPENS_SENTENCE = "Pengumpulan karya dibuka pada 2 Januari 2027 pukul 17.00.";
  const CLOSED_SENTENCE = "Pengumpulan karya ditutup pada 2 Januari 2027 pukul 17.00.";

  it("says when the window opens, for a card with no entry", () => {
    renderShell({ windowOpen: false, hasEntry: false, windowClosedMessage: OPENS_SENTENCE });

    expect(screen.getByText(OPENS_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(WINDOW_CLOSED_MESSAGE)).toBeNull();
  });

  it("says when the window closed, for a card that holds an entry", () => {
    renderShell({ windowOpen: false, hasEntry: true, windowClosedMessage: CLOSED_SENTENCE });

    expect(screen.getByText(CLOSED_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(ENTRY_LOCKED_MESSAGE)).toBeNull();
  });

  it("keeps today's sentence without a date", () => {
    renderShell({ windowOpen: false, hasEntry: false, windowClosedMessage: null });

    expect(screen.getByText(WINDOW_CLOSED_MESSAGE)).toBeTruthy();
  });

  it("keeps the entry sentence without a date", () => {
    renderShell({ windowOpen: false, hasEntry: true, windowClosedMessage: null });

    expect(screen.getByText(ENTRY_LOCKED_MESSAGE)).toBeTruthy();
  });

  it("shows no dated sentence while the window is open", () => {
    renderShell({ windowOpen: true, windowClosedMessage: OPENS_SENTENCE });

    expect(screen.queryByText(OPENS_SENTENCE)).toBeNull();
  });
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the submission description", () => {
  it("saves a changed description of the current file with PATCH and Simpan", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        submission: {
          fileName: "karya.pdf",
          version: 1,
          submittedAt: SENT_AT,
          description: "Video demo: https://contoh.id/demo",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderShell({ description: null });

    expect(screen.queryByRole("button", { name: "Simpan" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Deskripsi/), {
      target: { value: "  Video demo: https://contoh.id/demo  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await screen.findByText("Deskripsi tersimpan.");
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("/api/v1/competitions/comp-1/registrations/reg-1/submission");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({
      description: "Video demo: https://contoh.id/demo",
      version: 1,
      submittedAt: SENT_AT,
      shownDescription: null,
    });
  });

  it("sends a cleared description as null", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        submission: { fileName: "karya.pdf", version: 1, submittedAt: SENT_AT },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderShell({ description: "Lama" });

    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await screen.findByText("Deskripsi tersimpan.");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      description: null,
      version: 1,
      submittedAt: SENT_AT,
      shownDescription: "Lama",
    });
  });

  it("keeps the typed description when the submission has changed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(409, { error: { code: "submission_changed_since_seen" } })),
    );
    renderShell({ description: "Lama" });
    const box = screen.getByLabelText(/Deskripsi/) as HTMLTextAreaElement;

    fireEvent.change(box, { target: { value: "Catatan saya" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await screen.findByText(
      "Karya ini sudah berubah. Salin deskripsi Anda, lalu muat ulang halaman.",
    );
    expect(box.value).toBe("Catatan saya");
  });

  it("after a saved edit the next edit names the saved text", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        submission: {
          fileName: "karya.pdf",
          version: 1,
          submittedAt: SENT_AT,
          description: "Baru",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderShell({ description: "Lama" });
    const box = screen.getByLabelText(/Deskripsi/);

    fireEvent.change(box, { target: { value: "Baru" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await screen.findByText("Deskripsi tersimpan.");
    fireEvent.change(box, { target: { value: "Lagi" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      description: "Lagi",
      shownDescription: "Baru",
    });
  });

  it("shows the description with its http link and markup as text once the window is closed", () => {
    renderShell({
      windowOpen: false,
      description: "Lihat https://contoh.id/demo <b>tebal</b> javascript:alert(1)",
    });

    const link = screen.getByRole("link", { name: "https://contoh.id/demo" });
    expect(link.getAttribute("href")).toBe("https://contoh.id/demo");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow ugc");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText(/<b>tebal<\/b>/)).toBeTruthy();
    expect(screen.queryByLabelText(/Deskripsi/)).toBeNull();
  });
});

describe("the description of an upload", () => {
  // Answers the requests of one upload and of the edits after it, and gives back the bodies sent.
  const sendingAFile = (description: string | null, answeredDescription: string | null) => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      url.endsWith("/upload-url")
        ? jsonResponse(200, {
            uploadUrl: "https://storage.example.test/put",
            fileKey: "entry-key-2",
            contentType: "application/pdf",
          })
        : jsonResponse(200, {
            submission: {
              fileName: "karya-baru.pdf",
              version: 2,
              submittedAt: SENT_AT,
              description: answeredDescription,
            },
          }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const uploads = stubStorageUploads();
    const { container } = renderShell({ description });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "karya-baru.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    const box = screen.getByLabelText(/Deskripsi/) as HTMLTextAreaElement;

    const send = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
      await vi.waitFor(() => expect(uploads).toHaveLength(1));
    };
    const finish = async () => {
      act(() => uploads[0]!.answer(200));
      await screen.findByText("Berkas terunggah.");
    };
    const bodyOfRequest = (index: number) =>
      JSON.parse(String(fetchMock.mock.calls[index]![1]?.body));
    const recordedBody = () => bodyOfRequest(1);
    // The edit is the request after the address and the record step of the upload.
    const editedBody = () => bodyOfRequest(2);

    return { box, send, finish, recordedBody, editedBody, fetchMock };
  };

  it("an upload with an untouched box sends no text", async () => {
    const { send, finish, recordedBody } = sendingAFile("Lama", "Lama");

    await send();
    await finish();

    expect(recordedBody()).toEqual({
      fileKey: "entry-key-2",
      fileName: "karya-baru.pdf",
      fileSizeBytes: 8,
    });
  });

  it.each([
    ["a changed text", "Lama", "  Baru  ", "Baru"],
    ["a cleared box", "Lama", "   ", null],
    ["a first text", null, "Baru", "Baru"],
  ])("sends %s with what the page showed", async (_case, shown, typed, sent) => {
    const { box, send, finish, recordedBody } = sendingAFile(shown, sent);

    fireEvent.change(box, { target: { value: typed } });
    await send();
    await finish();

    expect(recordedBody()).toMatchObject({ description: sent, shownDescription: shown });
  });

  it("the box takes the text of the answer after an upload", async () => {
    const { box, send, finish } = sendingAFile("Lama", "Dari rekan");

    await send();
    await finish();

    expect(box.value).toBe("Dari rekan");
  });

  it("typed text stays when it changed while the file was sent", async () => {
    const { box, send, finish, editedBody, fetchMock } = sendingAFile("Lama", "Dari rekan");

    await send();
    fireEvent.change(box, { target: { value: "Diketik saat mengirim" } });
    await finish();

    expect(box.value).toBe("Diketik saat mengirim");

    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(409, { error: { code: "submission_changed_since_seen" } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await screen.findByText(
      "Karya ini sudah berubah. Salin deskripsi Anda, lalu muat ulang halaman.",
    );

    expect(editedBody()).toEqual({
      description: "Diketik saat mengirim",
      version: 2,
      submittedAt: SENT_AT,
      shownDescription: "Lama",
    });
    expect(box.value).toBe("Diketik saat mengirim");
  });

  it("after an upload with a changed text the next edit names the saved text", async () => {
    const { box, send, finish, editedBody } = sendingAFile("Lama", "Baru");

    fireEvent.change(box, { target: { value: "Baru" } });
    await send();
    fireEvent.change(box, { target: { value: "Lagi" } });
    await finish();
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await screen.findByText("Deskripsi tersimpan.");

    expect(editedBody()).toMatchObject({ description: "Lagi", shownDescription: "Baru" });
  });
});

describe("the participant's own file", () => {
  it("puts the file name and the view action in the same file row", () => {
    renderShell({ windowOpen: false });

    const viewButton = screen.getByRole("button", { name: "Lihat berkas karya.pdf" });
    const row = viewButton.closest(".file-row");
    expect(row?.querySelector(".file-row-name")?.textContent).toBe("karya.pdf");
    expect(row?.querySelector(".file-row-actions")?.contains(viewButton)).toBe(true);
  });

  it("opens the file the server links in a new tab", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { url: "https://r2.example/karya" }));
    const openMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("open", openMock);
    renderShell({ windowOpen: false });

    fireEvent.click(screen.getByRole("button", { name: "Lihat berkas karya.pdf" }));

    await vi.waitFor(() =>
      expect(openMock).toHaveBeenCalledWith(
        "https://r2.example/karya",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    const [calledUrl] = fetchMock.mock.calls[0] as unknown as [string];
    expect(calledUrl).toBe("/api/v1/competitions/comp-1/registrations/reg-1/submission/file");
  });
});

describe("the progress of sending a karya", () => {
  const startSending = async () => {
    const jsonAnswer = (body: unknown) => new Response(JSON.stringify(body));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/upload-url")
          ? jsonAnswer({
              uploadUrl: "https://storage.example.test/put",
              fileKey: "entry-key-2",
              contentType: "application/pdf",
            })
          : jsonAnswer({
              submission: { fileName: "karya-baru.pdf", version: 2, submittedAt: SENT_AT },
            }),
      ),
    );
    const uploads = stubStorageUploads();
    const { container } = renderShell();
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "karya-baru.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    const send = screen.getByRole("button", { name: "Kirim" });
    fireEvent.click(send);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    return { upload: uploads[0]!, send };
  };

  it.each([
    [200, "Berkas terunggah."],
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

describe("asking for the upload address of a submission", () => {
  const sendAFile = (container: HTMLElement) => {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["0123456789"], "karya-baru.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
    return file;
  };

  it("names the size of the very file that goes to storage", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            uploadUrl: "https://storage.example.test/put",
            fileKey: "entry-key-2",
            contentType: "application/pdf",
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const uploads = stubStorageUploads();

    const file = sendAFile(renderShell().container);
    await vi.waitFor(() => expect(uploads).toHaveLength(1));

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      fileName: "karya-baru.pdf",
      sizeBytes: 10,
    });
    expect(uploads[0]!.body).toBe(file);
  });

  it("says to load the page again when the request is refused as incomplete", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "submission_invalid_payload" } }), {
            status: 400,
          }),
      ),
    );

    sendAFile(renderShell().container);

    expect(
      await screen.findByText("Muat ulang halaman, lalu unggah berkas sekali lagi."),
    ).toBeTruthy();
  });
});
