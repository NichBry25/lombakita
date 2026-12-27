// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { RepostReadingControl } from "./repost-reading-control";
import type { RepostFormValues } from "./repost-form-values";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const refusedWith = (code: string) =>
  jsonAnswer(400, { error: { code, message: "Kalimat dari server." } });

const emptyReading = {
  proposal: {},
  checks: [],
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: false,
  websiteRead: false,
  websiteSkipReason: null,
};

const uploadGrant = { uploadUrl: "https://storage.example.test/put", fileKey: "reading/1.pdf" };

const READ_BUTTON = { id: "Isian AI", en: "AI Fill" };

const mount = (language: AppLanguage = "en") =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <RepostReadingControl
          apiBasePath="/api/v1/reposts"
          resolveCompetitionId={async () => "repost-1"}
          expectedUserId="user-1"
          caption=""
          currentValues={{} as RepostFormValues}
          isOrganizerNameLocked={false}
          onUseValues={vi.fn()}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const read = (language: AppLanguage = "en") =>
  fireEvent.click(screen.getByRole("button", { name: READ_BUTTON[language] }));

const chooseFile = (name: string, type: string, size?: number) => {
  const file = new File(["%PDF-1.4"], name, { type });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [file] } });
};

const answerEveryRequestWith = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer()),
  );

describe("AI Fill of a repost on an English page", () => {
  it("names its sources, its button and what is sent in English", () => {
    mount();

    expect(screen.getByRole("heading", { name: "Guidebook and competition website" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByLabelText(/Competition website link/)).toBeTruthy();
    expect(screen.getByText("The document you upload is read with AI.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "AI Fill" })).toBeTruthy();
    const privacyLink = screen.getByRole("link", { name: "Read the privacy policy" });
    expect(privacyLink.getAttribute("href")).toBe("/kebijakan-privasi#info-lomba-pihak-lain");
    expect(privacyLink.closest("p")?.textContent).toBe(
      "The caption, poster images, document and website text are sent to Anthropic to be read. The caption, document and website text are not stored. Read the privacy policy",
    );
  });

  it.each([
    [
      "notes.txt",
      "text/plain",
      undefined,
      "The document must be in one of these formats: PDF or DOCX.",
    ],
    ["guide.pdf", "application/pdf", 10 * 1024 * 1024 + 1, "The document is larger than 10 MB."],
  ])("refuses the chosen file %s in English", (name, type, size, sentence) => {
    mount();

    chooseFile(name, type, size);

    expect(screen.getByRole("alert").textContent).toBe(sentence);
  });

  it("says in English that the post is being read", async () => {
    let answer: (response: Response) => void = () => {};
    answerEveryRequestWith(() => new Promise<Response>((resolve) => (answer = resolve)));
    mount();

    read();

    expect((await screen.findByRole("status")).textContent).toContain(
      "Reading the post. This can take up to one minute.",
    );
    await act(async () => answer(jsonAnswer(200, emptyReading)));
  });

  it("says in English that nothing was found and why the website was not read", async () => {
    const reading = { ...emptyReading, websiteSkipReason: "website_no_text" };
    answerEveryRequestWith(() => jsonAnswer(200, reading));
    mount();

    read();

    expect(
      await screen.findByText(
        "Nothing could be taken from this post. Fill in the fields manually. Could not read the website: the page contains no text.",
      ),
    ).toBeTruthy();
  });

  it("says in English that the request could not be sent", async () => {
    answerEveryRequestWith(() => Promise.reject(new TypeError("offline")));
    mount();

    read();

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it.each([
    [
      "a refusal with a sentence",
      () => refusedWith("repost_storage_unavailable"),
      "File upload is not available right now. Try again later.",
    ],
    [
      "an answer with nothing in it",
      () => jsonAnswer(500, {}),
      "Could not upload the document. Try again.",
    ],
  ])("refuses the upload grant in English after %s", async (_, answer, sentence) => {
    answerEveryRequestWith(answer);
    mount();
    chooseFile("guide.pdf", "application/pdf");

    read();

    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
  });

  it("says in English that storage refused the document", async () => {
    answerEveryRequestWith(() => jsonAnswer(201, uploadGrant));
    const uploads = stubStorageUploads();
    mount();
    chooseFile("guide.pdf", "application/pdf");

    read();
    await waitFor(() => expect(uploads).toHaveLength(1));
    act(() => uploads[0]!.answer(403));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not upload the document. Try again.",
    );
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "forbidden",
      "Anda tidak punya akses untuk mengubah repost ini.",
      "You do not have access to change this repost.",
    ],
    ["repost_not_found", "Repost tidak ditemukan.", "Repost not found."],
    [
      "repost_storage_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File upload is not available right now. Try again later.",
    ],
    [
      "repost_already_taken_down",
      "Repost ini sudah diturunkan.",
      "This repost has already been taken down.",
    ],
    [
      "repost_email_not_confirmed",
      "Konfirmasi email Anda dulu sebelum melanjutkan.",
      "Confirm your email first before you continue.",
    ],
    [
      "host_trust_removed",
      "Akun ini tidak bisa menambahkan lomba.",
      "This account cannot add competitions.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    [
      "repost_reading_unavailable",
      "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
      "Reading the post is not available right now. Fill in the fields manually.",
    ],
    [
      "repost_reading_rate_limited",
      "Pembacaan postingan sudah terlalu sering. Coba lagi nanti.",
      "The automatic reading has been used too many times. Try again later.",
    ],
    [
      "repost_reading_nothing_to_read",
      "Tidak ada yang bisa dibaca. Tempel keterangan, pilih dokumen, atau tambahkan gambar poster.",
      "There is nothing to read. Paste the caption, choose a document or add a poster image.",
    ],
    [
      "repost_reading_refused",
      "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
      "The content of this post cannot be read automatically. Fill in the fields manually.",
    ],
    [
      "repost_reading_cut_short",
      "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
      "The reading stopped before it finished. Try again or fill in the fields manually.",
    ],
    [
      "repost_reading_failed",
      "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
      "Could not read the post. Try again or fill in the fields manually.",
    ],
    [
      "repost_reading_timeout",
      "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
      "Reading the post took too long. Try again or fill in the fields manually.",
    ],
    [
      "operator_actor_not_found",
      "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
      "Your account was not found. Sign in again to continue.",
    ],
    [
      "operator_actor_not_platform_ops",
      "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
      "Your account no longer has the role that this action needs.",
    ],
    [
      "operator_actor_suspended",
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
      "Your account is suspended by Lombakita staff.",
    ],
    // A code without a sentence shows the server's words in Indonesian, the fallback in English.
    [
      "no_such_code",
      "Kalimat dari server.",
      "Could not read the post. Try again or fill in the fields manually.",
    ],
  ])("shows a reading refused with %s", async (code, indonesian, english) => {
    const sentences = { id: indonesian, en: english };
    for (const language of ["id", "en"] as const) {
      answerEveryRequestWith(() => refusedWith(code));
      mount(language);

      read(language);

      expect((await screen.findByRole("alert")).textContent).toBe(sentences[language]);
      cleanup();
    }
  });
});
