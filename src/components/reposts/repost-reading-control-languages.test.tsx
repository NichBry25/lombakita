// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { RepostReadingControl } from "./repost-reading-control";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
} from "./repost-form-values";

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
  notFilledIn: [],
  stagesWithYearToCheck: [],
  pricesOver: [],
  ranksNotInPrizes: [],
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: false,
  unreadGuidebooks: [],
  websiteRead: false,
  websiteSkipReason: null,
};

const OPEN_BUTTON = { id: "Isian AI", en: "AI Fill" };
const START_BUTTON = { id: "Baca postingan", en: "Read post" };

const VALUES: RepostFormValues = {
  ...EMPTY_REPOST_FORM_VALUES,
  categories: [emptyRepostCabang()],
};

const VALUES_WITH_A_GUIDEBOOK_AND_A_WEBSITE: RepostFormValues = {
  ...VALUES,
  organizerWebsiteUrl: "https://lomba.example.org/",
  guidebooks: [
    {
      key: "guidebook-fixture",
      name: "",
      url: "",
      file: {
        id: "file-1",
        fileName: "panduan.pdf",
        uploadedAt: "2026-12-27T03:00:00.000Z",
        openPath: null,
      },
    },
  ],
};

const mount = (
  language: AppLanguage = "en",
  values: RepostFormValues = VALUES,
  resolveCompetitionId: () => Promise<string | null> = async () => "repost-1",
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <RepostReadingControl
          heading={<h2>Tentang lomba</h2>}
          apiBasePath="/api/v1/reposts"
          resolveCompetitionId={resolveCompetitionId}
          expectedUserId="user-1"
          caption=""
          onCaptionChange={vi.fn()}
          currentValues={values}
          isOrganizerNameLocked={false}
          onUseValues={vi.fn()}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const openDialog = (language: AppLanguage = "en") =>
  fireEvent.click(screen.getByRole("button", { name: OPEN_BUTTON[language] }));

const read = (language: AppLanguage = "en") => {
  openDialog(language);
  fireEvent.click(screen.getByRole("button", { name: START_BUTTON[language] }));
};

const answerEveryRequestWith = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer()),
  );

describe("AI Fill of a repost on an English page", () => {
  it("names its fields, its buttons and what is sent in English", () => {
    mount();

    openDialog();

    const dialog = within(screen.getByRole("dialog", { name: "AI Fill" }));
    expect(dialog.getByLabelText(/^Post caption/)).toBeTruthy();
    expect(
      dialog.getByText(
        "Paste the caption of the post here. This text is not saved in the listing.",
      ),
    ).toBeTruthy();
    expect(dialog.getByText("Also read: the poster images already uploaded.")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Read post" })).toBeTruthy();
    const privacyLink = dialog.getByRole("link", { name: "Read the privacy policy" });
    expect(privacyLink.getAttribute("href")).toBe("/en/kebijakan-privasi#info-lomba-pihak-lain");
    expect(privacyLink.closest("p")?.textContent).toBe(
      "The caption, poster images, competition documents and website text are sent to Anthropic to be read. The caption and website text are not stored. Read the privacy policy",
    );
  });

  it("lists what else is read in English", () => {
    mount("en", VALUES_WITH_A_GUIDEBOOK_AND_A_WEBSITE);

    openDialog();

    expect(
      screen.getByText(
        "Also read: the poster images already uploaded, the competition document panduan.pdf and Organizer website.",
      ),
    ).toBeTruthy();
  });

  it("leads a refused website with the name of its field", async () => {
    answerEveryRequestWith(() =>
      jsonAnswer(400, {
        error: {
          code: "repost_invalid_value",
          message: "Kalimat dari server.",
          details: { fields: ["websiteUrl"] },
        },
      }),
    );
    mount("en", VALUES_WITH_A_GUIDEBOOK_AND_A_WEBSITE);

    read();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Organizer website: The value of Competition website link is not valid.",
    );
  });

  it("says why when the draft cannot be made", async () => {
    mount("en", VALUES, async () => null);

    read();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The repost draft could not be created. Press Cancel, then read the message in the form.",
    );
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
      "Tidak ada yang bisa dibaca. Tempel keterangan, unggah dokumen lomba, atau tambahkan gambar poster.",
      "There is nothing to read. Paste the caption, upload a competition document or add a poster image.",
    ],
    [
      "repost_guidebook_file_not_found",
      "Berkas dokumen lomba tidak ditemukan pada repost ini.",
      "The competition document file was not found on this repost.",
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
