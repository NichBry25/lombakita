// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import {
  PaymentInstructionsSection,
  type PaymentInstructionsHandle,
} from "./payment-instructions-section";

afterEach(() => {
  vi.unstubAllGlobals();
});

type RequestKind = "load" | "grant" | "view" | "save";

type Answer = () => Response | Promise<Response>;

const SAVED_INSTRUCTIONS = {
  bankName: "Bank Contoh",
  accountNumber: "1234567890",
  accountHolderName: "Panitia Lomba",
  qrisR2Key: "qris-saved",
  instructionsNote: "",
};

const jsonAnswer =
  (body: unknown, status = 200): Answer =>
  () =>
    new Response(JSON.stringify(body), { status });

const refusalAnswer = (code: string): Answer => jsonAnswer({ error: { code } }, 409);

const brokenConnection: Answer = () => Promise.reject(new TypeError("offline"));

const GRANT_ANSWER = jsonAnswer({
  uploadUrl: "https://storage.example.test/put",
  r2Key: "qris-1",
  contentType: "image/png",
});

const requestKindOf = (url: string, init?: RequestInit): RequestKind => {
  if (url.endsWith("/qris-upload-url")) return "grant";
  if (url.endsWith("/qris-view-url")) return "view";
  return init?.method === "PUT" ? "save" : "load";
};

const stubRoutes = (answers: Partial<Record<RequestKind, Answer>>) => {
  const defaults: Record<RequestKind, Answer> = {
    load: jsonAnswer({ instructions: null }),
    grant: GRANT_ANSWER,
    view: jsonAnswer({ url: "https://storage.example.test/qris" }),
    save: jsonAnswer({}),
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const kind = requestKindOf(url, init);
    return (answers[kind] ?? defaults[kind])();
  });
  vi.stubGlobal("fetch", fetchMock);
};

const drawSection = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PaymentInstructionsSection
          institutionSlug="institusi-contoh"
          expectedUserId="user-1"
          handleRef={createRef<PaymentInstructionsHandle>()}
          onUnsavedChange={vi.fn()}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const waitForForm = () => waitFor(() => expect(document.querySelector("form")).not.toBeNull());

const chooseFile = (file: File) =>
  fireEvent.change(document.getElementById("pi-qris")!, { target: { files: [file] } });

const qrisImage = () => new File(["0123456789"], "qris.png", { type: "image/png" });

const PRESSES: Record<"grant" | "save" | "view", () => void> = {
  grant: () => chooseFile(qrisImage()),
  save: () => fireEvent.submit(document.querySelector("form")!),
  view: () => fireEvent.click(document.querySelector('button[aria-label$="QRIS"]')!),
};

const pageText = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");

describe("the payment details in English", () => {
  it("names the loading state", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    drawSection("en");

    expect(screen.getByLabelText("Loading payment details")).toBeTruthy();
  });

  it("reads the empty form", async () => {
    stubRoutes({});

    drawSection("en");
    await waitForForm();

    expect(screen.getByRole("heading", { name: "Payment details" })).toBeTruthy();
    expect(screen.getByText("Check the account number before you save.")).toBeTruthy();
    expect(pageText()).toContain(
      "Participants' money goes straight into this account, and a transfer to the wrong account cannot be taken back.",
    );
    expect(
      screen.getByText(
        "Fill in a bank account, upload a QRIS or do both. A paid competition can only open after one of them is filled in.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "It must match the name on the account exactly, so that participants know they are paying the right party.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Write it without spaces or hyphens.")).toBeTruthy();
    expect(
      screen.getByText(
        "PNG, JPG or WEBP, max. 5.0 MB. Upload the whole image, because a cropped QRIS cannot be scanned.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Bank name/)).toBeTruthy();
    expect(screen.getByLabelText(/^Account number/)).toBeTruthy();
    expect(screen.getByLabelText(/^Account holder name/)).toBeTruthy();
    expect(screen.getByLabelText(/^Note for participants/).getAttribute("placeholder")).toBe(
      "Write your full name and the competition name in the transfer note.",
    );
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByText("No QRIS yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the payment rules" }).getAttribute("href")).toBe(
      "/en/syarat-ketentuan#biaya-pendaftaran",
    );
  });

  it("links the payment rules at the plain address in Indonesian", async () => {
    stubRoutes({});

    drawSection("id");
    await waitForForm();

    const link = document.querySelector('a[href*="syarat-ketentuan"]');
    expect(link?.getAttribute("href")).toBe("/syarat-ketentuan#biaya-pendaftaran");
  });

  it("reads a saved form and its QRIS", async () => {
    stubRoutes({ load: jsonAnswer({ instructions: SAVED_INSTRUCTIONS }) });

    drawSection("en");

    expect(await screen.findByText("QRIS saved. Choose another file to replace it.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View QRIS" }).textContent).toBe("View");
  });

  it.each([
    ["en", "Payment details saved."],
    ["id", "Informasi pembayaran disimpan."],
  ] as const)("says in %s that the details were saved", async (language, sentence) => {
    stubRoutes({});
    drawSection(language);
    await waitForForm();

    PRESSES.save();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    [200, "QRIS uploaded. Save to apply it."],
    [403, "Could not upload the QRIS to storage."],
  ])("says how an upload answered %i ended", async (status, sentence) => {
    stubRoutes({});
    const uploads = stubStorageUploads();
    drawSection("en");
    await waitForForm();

    PRESSES.grant();
    await waitFor(() => expect(uploads).toHaveLength(1));
    act(() => uploads[0]!.answer(status));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["en", "The file is too large (6.0 MB). The maximum is 5.0 MB."],
    ["id", "Berkas terlalu besar (6.0 MB). Maksimal 5.0 MB."],
  ] as const)("refuses in %s a file that is too large", async (language, sentence) => {
    stubRoutes({});
    drawSection(language);
    await waitForForm();
    const file = qrisImage();
    Object.defineProperty(file, "size", { value: 6 * 1024 * 1024 });

    chooseFile(file);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["en", "This format is not supported. Use one of these formats: PNG, JPG or WEBP."],
    ["id", "Format tidak didukung. Gunakan PNG, JPG, atau WEBP."],
  ] as const)("refuses in %s a file of a wrong type", async (language, sentence) => {
    stubRoutes({});
    drawSection(language);
    await waitForForm();

    chooseFile(new File(["x"], "qris.pdf", { type: "application/pdf" }));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["grant", "Could not upload the QRIS because of a connection problem."],
    ["save", "Could not save the payment details because of a connection problem."],
    ["view", "Could not open the QRIS because of a connection problem."],
  ] as const)("says a broken connection at %s", async (control, sentence) => {
    stubRoutes({
      load: jsonAnswer({ instructions: SAVED_INSTRUCTIONS }),
      [control]: brokenConnection,
    });
    drawSection("en");
    await waitForForm();

    PRESSES[control]();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS = [
    [
      "rate_limited",
      "grant",
      "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      "Too many upload requests. Try again in a few minutes.",
    ],
    [
      "forbidden",
      "save",
      "Hanya pemilik institusi yang dapat mengatur informasi pembayaran.",
      "Only an owner of the institution can set the payment details.",
    ],
    [
      "payment_instructions_qris_format_unsupported",
      "grant",
      "Format tidak didukung. Gunakan PNG, JPG, atau WEBP.",
      "This format is not supported. Use one of these formats: PNG, JPG or WEBP.",
    ],
    [
      "payment_instructions_qris_size_invalid",
      "grant",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    [
      "payment_instructions_qris_too_large",
      "grant",
      "Berkas terlalu besar (1 KB). Maksimal 5.0 MB.",
      "The file is too large (1 KB). The maximum is 5.0 MB.",
    ],
    [
      "payment_instructions_upload_unavailable",
      "grant",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "payment_instructions_qris_missing",
      "view",
      "Belum ada QRIS yang tersimpan.",
      "There is no saved QRIS yet.",
    ],
    [
      "payment_instructions_view_unavailable",
      "view",
      "QRIS sedang tidak dapat dibuka. Coba lagi nanti.",
      "The QRIS cannot be opened right now. Try again later.",
    ],
    [
      "payment_instructions_incomplete",
      "save",
      "Isi nama bank, nomor rekening, dan nama pemilik rekening, atau unggah QRIS.",
      "Fill in the bank name, account number and account holder name, or upload a QRIS.",
    ],
    [
      "payment_instructions_qris_key_invalid",
      "save",
      "Berkas QRIS tidak valid. Unggah ulang QRIS lalu simpan.",
      "The QRIS file is not valid. Upload the QRIS again, then save.",
    ],
    [
      "payment_instructions_blocked_trust_removed",
      "save",
      "Status tepercaya akun Anda dicabut staf, jadi informasi pembayaran tidak dapat Anda ubah. Minta pemilik lain di institusi ini mengubahnya, atau hubungi staf Lombakita lewat halaman Kontak.",
      "Staff removed the trusted status of your account, so you cannot change the payment details. Ask another owner of this institution to change them, or contact Lombakita staff through the Contact page.",
    ],
    [
      "a_code_without_a_sentence",
      "grant",
      "QRIS gagal diunggah. Coba lagi.",
      "Could not upload the QRIS. Try again.",
    ],
    [
      "a_code_without_a_sentence",
      "save",
      "Informasi pembayaran gagal disimpan. Coba lagi.",
      "Could not save the payment details. Try again.",
    ],
    [
      "a_code_without_a_sentence",
      "view",
      "QRIS gagal dibuka. Coba lagi.",
      "Could not open the QRIS. Try again.",
    ],
  ] as const;

  const CASES = REFUSALS.flatMap(([code, control, indonesian, english]) => [
    ["id", code, control, indonesian] as const,
    ["en", code, control, english] as const,
  ]);

  it.each(CASES)("in %s: %s at %s", async (language, code, control, sentence) => {
    stubRoutes({
      load: jsonAnswer({ instructions: SAVED_INSTRUCTIONS }),
      [control]: refusalAnswer(code),
    });
    drawSection(language);
    await waitForForm();

    PRESSES[control]();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a QRIS file that the page does not send", () => {
  it.each([
    ["id", 0, "Berkas kosong. Pilih berkas lain."],
    ["en", 0, "The file is empty. Choose another file."],
    ["id", 6 * 1024 * 1024, "Berkas terlalu besar (6.0 MB). Maksimal 5.0 MB."],
    ["en", 6 * 1024 * 1024, "The file is too large (6.0 MB). The maximum is 5.0 MB."],
  ] as const)(
    "asks for no upload address in %s for a file of %i bytes",
    async (language, sizeBytes, sentence) => {
      stubRoutes({ grant: refusalAnswer("rate_limited") });
      drawSection(language);
      await waitForForm();
      const file = qrisImage();
      Object.defineProperty(file, "size", { value: sizeBytes });

      chooseFile(file);
      await act(async () => {});

      const askedAddresses = vi
        .mocked(fetch)
        .mock.calls.map(([url]) => String(url))
        .filter((url) => url.endsWith("/qris-upload-url"));
      expect(askedAddresses).toEqual([]);
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
});

describe("a sentence any route can send, on the payment details in English", () => {
  it.each(["grant", "save", "view"] as const)("reads in English from %s", async (control) => {
    stubRoutes({
      load: jsonAnswer({ instructions: SAVED_INSTRUCTIONS }),
      [control]: refusalAnswer("unauthenticated"),
    });
    drawSection("en");
    await waitForForm();

    PRESSES[control]();

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
