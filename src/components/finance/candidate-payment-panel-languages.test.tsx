// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatDateIn } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import { CandidatePaymentPanel, type CandidatePaymentPanelProps } from "./candidate-payment-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const HOUR = 60 * 60 * 1000;
const DUE = new Date(Date.now() + 2 * 24 * HOUR + HOUR).toISOString();
const PUT_URL = "https://storage.example.test/put";
const QRIS_URL = "https://storage.example.test/signed-link";

type Payment = CandidatePaymentPanelProps["payment"];
type Instructions = NonNullable<Payment["instructions"]>;

const INSTRUCTIONS: Instructions = {
  bankName: "Bank Mandiri",
  accountNumber: "1370012345678",
  accountHolderName: "Yayasan Uji",
  qris: { kind: "none" },
  instructionsNote: null,
};

const WITHOUT_BANK_DETAILS = { bankName: null, accountNumber: null, accountHolderName: null };

const rejectedProof = (resubmissionAllowed: boolean): Payment["proof"] => ({
  status: "rejected",
  submittedAt: "2026-12-01T00:00:00.000Z",
  originalFileName: "bukti.jpg",
  rejectionReason: "Buram",
  resubmissionAllowed,
});

const PENDING_PROOF: Payment["proof"] = {
  status: "pending_review",
  submittedAt: "2026-12-01T00:00:00.000Z",
  originalFileName: "bukti.jpg",
  rejectionReason: null,
  resubmissionAllowed: true,
};

const VERIFIED_PROOF: Payment["proof"] = { ...PENDING_PROOF, status: "verified" };

const renderCard = (language: AppLanguage, overrides: Partial<Payment> = {}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CandidatePaymentPanel
          step={1}
          expectedUserId="user-1"
          competitionId="comp-1"
          registrationId="reg-1"
          payment={{
            currency: "IDR",
            owedAmount: 150_000,
            priceNow: null,
            dueAt: DUE,
            deadlineSuspended: false,
            competitionUnderReview: false,
            status: "pending",
            registrationStatus: "confirmed",
            registrationCancellationReason: null,
            instructions: INSTRUCTIONS,
            instructionsHiddenFromViewer: false,
            proof: null,
            proofSender: null,
            isTeamPayment: false,
            isPayer: true,
            canSubmitProof: true,
            canResubmitProof: false,
            ...overrides,
          }}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const SEND_NAMES: Record<AppLanguage, string> = {
  id: "Kirim bukti transfer",
  en: "Send proof of transfer",
};

const receipt = () => new File(["0123456789"], "bukti.jpg", { type: "image/jpeg" });

const chooseFile = (file: File) => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
};

const sendReceipt = (language: AppLanguage) => {
  renderCard(language);
  chooseFile(receipt());
  fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
};

type RequestName = "upload address" | "record";

// The upload address and the storage succeed unless the refused request comes before them.
const refuseRequest = (request: RequestName, code: string) => {
  const refusal = () => new Response(JSON.stringify({ error: { code } }), { status: 409 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/upload-url")) {
        if (request === "upload address") return refusal();
        return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "proof-key-1" }));
      }
      if (url === PUT_URL) return new Response(null, { status: 200 });
      return refusal();
    }),
  );
  answerStorageUploadsWithFetch();
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every refusal in both languages", () => {
  // The sentences both requests share, as [code, Indonesian, English].
  const SHARED_REFUSALS = [
    [
      "forbidden",
      "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      "Your account is not a candidate account. Sign in with a candidate account to continue.",
    ],
    [
      "manual_proof_payment_not_found",
      "Pembayaran tidak ditemukan. Muat ulang halaman.",
      "The payment was not found. Reload the page.",
    ],
    [
      "manual_proof_resubmission_barred",
      "Bukti transfer ini tidak dapat dikirim ulang.",
      "This proof of transfer cannot be sent again.",
    ],
    [
      "manual_proof_not_manual_lane",
      "Hanya pembayaran transfer manual yang menerima bukti transfer.",
      "Only payments by manual transfer take a proof of transfer.",
    ],
    [
      "manual_proof_object_missing",
      "Berkas bukti transfer belum selesai diunggah. Silakan unggah ulang.",
      "The proof of transfer has not finished uploading. Upload it again.",
    ],
    [
      "manual_proof_registration_cancelled",
      "Pendaftaran ini sudah dibatalkan, sehingga bukti transfer tidak dapat diproses.",
      "This registration has been canceled, so the proof of transfer cannot be processed.",
    ],
    [
      "manual_proof_lane_closed",
      "Pembayaran ini sudah selesai, sehingga bukti transfer tidak dapat diproses.",
      "This payment is closed, so the proof of transfer cannot be processed.",
    ],
    [
      "manual_proof_already_submitted",
      "Pembayaran ini sudah memiliki bukti transfer. Muat ulang halaman untuk mengirim ulang.",
      "This payment already has a proof of transfer. Reload the page to send a new one.",
    ],
    [
      "manual_proof_not_found",
      "Belum ada bukti transfer untuk dikirim ulang.",
      "There is no proof of transfer to replace yet.",
    ],
    [
      "manual_proof_upload_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "manual_proof_file_too_large",
      "Ukuran berkas melebihi 10 MB.",
      "The file is larger than 10 MB.",
    ],
    [
      "manual_proof_file_content_invalid",
      "Isi berkas bukan PDF, JPG, JPEG, PNG, WEBP. Coba unggah tangkapan layar (screenshot) bukti transfer.",
      "The file is not in one of these formats: PDF, JPG, JPEG, PNG, WEBP. Try uploading a screenshot of the proof of transfer.",
    ],
    [
      "competition_frozen",
      "Lomba ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
      "This competition is under review. Try again after the review is finished.",
    ],
  ] as const;

  // As [request, code, Indonesian, English].
  const REFUSALS: ReadonlyArray<readonly [RequestName, string, string, string]> = [
    ...SHARED_REFUSALS.map((row) => ["upload address", ...row] as const),
    ...SHARED_REFUSALS.map((row) => ["record", ...row] as const),
    [
      "upload address",
      "manual_proof_file_size_invalid",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    [
      "record",
      "manual_proof_file_size_invalid",
      "Ukuran berkas bukti transfer tidak valid. Pilih berkas lain lalu unggah ulang.",
      "The size of the proof of transfer file is not valid. Choose another file, then send it.",
    ],
    [
      "upload address",
      "rate_limited",
      "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      "Too many upload requests. Try again in a few minutes.",
    ],
    [
      "record",
      "manual_proof_file_too_old",
      "Bukti transfer ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
      "This proof of transfer was uploaded more than 6 days ago. Upload it again.",
    ],
    [
      "upload address",
      "manual_proof_object_key_invalid",
      "Format tidak didukung. Unggah bukti transfer dalam format PDF, JPG, JPEG, PNG, WEBP.",
      "This format is not supported. Upload the proof of transfer in one of these formats: PDF, JPG, JPEG, PNG, WEBP.",
    ],
    [
      "record",
      "manual_proof_object_key_invalid",
      "Berkas bukti transfer tidak valid. Pilih berkas lain lalu unggah ulang.",
      "The proof of transfer file is not valid. Choose another file, then send it.",
    ],
    [
      "upload address",
      "a_code_without_a_sentence",
      "Gagal menyiapkan unggahan. Coba lagi.",
      "Could not prepare the upload. Try again.",
    ],
    [
      "record",
      "a_code_without_a_sentence",
      "Gagal mengirim bukti transfer. Coba lagi.",
      "Could not send the proof of transfer. Try again.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([request, code, indonesian, english]) => [
    ["id", request, code, indonesian] as const,
    ["en", request, code, english] as const,
  ]);

  it.each(CASES)(
    "says in %s what the %s answered with %s",
    async (language, request, code, text) => {
      refuseRequest(request, code);

      sendReceipt(language);

      expect(await screen.findByText(text)).toBeTruthy();
    },
  );
});

describe("the card in English", () => {
  const RISE = { amount: 200_000, rise: { amount: 250_000, on: "2027-08-02" } };
  const pill = () => document.querySelector(".step-card-status .status-badge")?.textContent;
  const termText = (term: string) =>
    screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent;
  const deadlineDate = () => document.querySelector(".payment-deadline-date")?.textContent;
  const englishDueDate = formatDateIn(DUE, "shortDateTime", undefined, "en");

  const expectEnglishAmountAndDeadline = () => {
    expect(termText("Amount")).toBe("Rp\u00a0150,000");
    expect(screen.getByText("Deadline", { selector: "dt" })).toBeTruthy();
    expect(deadlineDate()).toBe(englishDueDate);
  };

  it("tells a payer who has sent nothing what to pay, until when and where to", () => {
    renderCard("en", { priceNow: RISE });

    expect(screen.getByRole("heading", { name: "Payment" })).toBeTruthy();
    expect(
      screen.getByText(
        "Transfer directly to the organizer's account, then upload the proof of transfer here.",
      ),
    ).toBeTruthy();
    expect(pill()).toBe("2 days left");
    expect(termText("Amount")).toBe("Rp\u00a0200,000");
    expect(termText("Next price")).toBe("Goes up to Rp\u00a0250,000 on 2 Aug");
    expect(deadlineDate()).toBe(englishDueDate);
    expect(screen.getByRole("heading", { name: "Transfer to" })).toBeTruthy();
    expect(termText("Bank")).toBe("Bank Mandiri");
    expect(termText("Account number")).toBe("1370012345678");
    expect(termText("Account holder")).toBe("Yayasan Uji");
    expect(screen.getByRole("button", { name: "Copy account number" })).toBeTruthy();
    expect(screen.getByText("Upload proof of transfer", { exact: false })).toBeTruthy();
    expect(screen.getByText("PDF, JPG, JPEG, PNG, WEBP (max. 10 MB).")).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send proof of transfer" }).textContent).toBe("Send");
  });

  it("points at a QRIS code that is shown", () => {
    renderCard("en", { instructions: { ...INSTRUCTIONS, qris: { kind: "shown", url: QRIS_URL } } });

    expect(screen.getByAltText("The organizer's QRIS code")).toBeTruthy();
    expect(
      screen.getByText("Scan the QRIS code above, then upload the proof of the transaction here."),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it.each([
    [
      "with an account",
      INSTRUCTIONS,
      "The QRIS code cannot be shown. Transfer to the account above or contact the organizer.",
    ],
    [
      "without an account",
      { ...INSTRUCTIONS, ...WITHOUT_BANK_DETAILS },
      "The QRIS code cannot be shown. Contact the organizer.",
    ],
    [
      "with an account number that holds no digit",
      { ...INSTRUCTIONS, accountNumber: "lihat QRIS" },
      "The QRIS code cannot be shown. Contact the organizer.",
    ],
    [
      "with no bank name",
      { ...INSTRUCTIONS, bankName: null },
      "The QRIS code cannot be shown. Contact the organizer.",
    ],
    [
      "with no account holder",
      { ...INSTRUCTIONS, accountHolderName: null },
      "The QRIS code cannot be shown. Contact the organizer.",
    ],
  ])("says that a QRIS code %s fails to load", (_case, instructions, sentence) => {
    renderCard("en", {
      instructions: { ...instructions, qris: { kind: "shown", url: QRIS_URL } },
    });

    fireEvent.error(screen.getByAltText("The organizer's QRIS code"));

    expect(screen.getByText(sentence)).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("tells a payer who sends again not to transfer again and that the QRIS code cannot be shown", () => {
    renderCard("en", {
      proof: rejectedProof(true),
      canSubmitProof: false,
      canResubmitProof: true,
      instructions: { ...INSTRUCTIONS, qris: { kind: "unavailable" } },
    });

    const doNotTransferAgain = screen.getByText(
      "If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.",
    );
    const unavailable = screen.getByText(
      "The QRIS code cannot be shown. Transfer to the account above or contact the organizer.",
    );
    expect(doNotTransferAgain.nextElementSibling).toBe(unavailable);
  });

  it("says nothing about a QRIS code where there is none", () => {
    renderCard("en");

    expect(screen.queryByText(/QRIS/)).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expectEnglishAmountAndDeadline();
  });

  it("asks the payer to contact the organizer where there are no account details", () => {
    renderCard("en", { instructions: null });

    expect(
      screen.getByText(
        "The account details for this payment are not available yet. Contact the organizer before you make a transfer.",
      ),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("says that a proof is under review", () => {
    renderCard("en", { proof: PENDING_PROOF, deadlineSuspended: true, canSubmitProof: false });

    expect(pill()).toBe("Waiting for verification");
    expect(
      screen.getByText(
        "The organizer is reviewing your proof of transfer. You do not need to do anything.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Does not apply while your proof of transfer is being reviewed. Your registration will not be canceled because of this deadline.",
      ),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("asks for a new proof where a rejected one may be sent again", () => {
    renderCard("en", {
      proof: rejectedProof(true),
      canSubmitProof: false,
      canResubmitProof: true,
      instructions: { ...INSTRUCTIONS, qris: { kind: "shown", url: QRIS_URL } },
    });

    expect(screen.getByText("Proof of transfer rejected.")).toBeTruthy();
    expect(
      screen.getByText(
        "Reason: Buram. Send a new proof of transfer before the deadline above. The fee stays the same. If this time passes, the registration is canceled automatically.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Upload new proof of transfer", { exact: false })).toBeTruthy();
    expect(
      screen.getByText(
        "If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.",
      ),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("sends the payer to Lombakita staff where a rejected proof cannot be sent again", () => {
    renderCard("en", { proof: rejectedProof(false), canSubmitProof: false });

    expect(
      screen.getByText("Proof of transfer rejected, and it cannot be sent again."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Reason: Buram. You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before the deadline above. If this time passes, the registration is canceled automatically.",
      ),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("says that the organizer verified the payment", () => {
    renderCard("en", { proof: VERIFIED_PROOF, status: "succeeded", canSubmitProof: false });

    expect(pill()).toBe("Paid");
    expect(screen.getByText("The organizer has verified your payment.")).toBeTruthy();
    expect(screen.getByText("No longer applies, because this payment is finished.")).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("says that the deadline passed and the registration was canceled", () => {
    renderCard("en", {
      status: "expired",
      dueAt: "2026-08-02T05:00:00.000Z",
      canSubmitProof: false,
    });

    expect(pill()).toBe("Expired");
    expect(
      screen.getByText(
        "The payment deadline has passed, so this registration was canceled automatically. If you already made the transfer, contact the organizer.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("The deadline has passed.")).toBeTruthy();
    expect(termText("Amount")).toBe("Rp\u00a0150,000");
    expect(deadlineDate()).toBe(
      formatDateIn("2026-08-02T05:00:00.000Z", "shortDateTime", undefined, "en"),
    );
  });

  it("tells a payer who withdrew that the payment need not go on", () => {
    renderCard("en", {
      registrationStatus: "cancelled",
      registrationCancellationReason: "Saya berhalangan hadir",
    });

    expect(screen.getByRole("heading", { name: "Payment" })).toBeTruthy();
    expect(
      screen.getByText("You canceled this registration. You do not need to continue the payment."),
    ).toBeTruthy();
    expect(screen.queryByText("Amount")).toBeNull();
  });

  it("holds the transfer while staff check the competition", () => {
    renderCard("en", {
      competitionUnderReview: true,
      instructions: null,
      canSubmitProof: false,
      priceNow: RISE,
    });

    expect(pill()).toBe("Waiting for payment");
    expect(
      screen.getByText(
        "Do not transfer money yet. Lombakita staff are checking this competition. We will let you know when the check is finished.",
      ),
    ).toBeTruthy();
    expect(termText("Amount")).toBe("Rp\u00a0200,000");
    expect(termText("Next price")).toBe("Goes up to Rp\u00a0250,000 on 2 Aug");
  });

  it("tells a team before a proof that it makes one transfer", () => {
    renderCard("en", { isTeamPayment: true, isPayer: false });

    expect(
      screen.getByText(
        "One transfer for the whole team. Make sure that only one member makes the transfer.",
      ),
    ).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });

  it("names the member who sent the team's proof", () => {
    renderCard("en", {
      isTeamPayment: true,
      isPayer: false,
      proof: PENDING_PROOF,
      proofSender: { name: "Budi Santoso", isViewer: false },
      deadlineSuspended: true,
      canSubmitProof: false,
    });

    expect(screen.getByText("Budi Santoso already sent the proof of transfer.")).toBeTruthy();
    expectEnglishAmountAndDeadline();
  });
});

describe("what a payer does on the card in English", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it.each([
    [
      "a file of a wrong type",
      new File(["isi"], "bukti.zip"),
      "This format is not supported. Upload the proof of transfer in one of these formats: PDF, JPG, JPEG, PNG, WEBP.",
    ],
    [
      "a file that is too large",
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], "bukti.jpg"),
      "The file is larger than 10 MB.",
    ],
    ["an empty file", new File([], "bukti.jpg"), "The file is empty. Choose another file."],
  ])("refuses %s", async (_case, file, sentence) => {
    renderCard("en");

    chooseFile(file);

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
  });

  it.each([
    [
      "that the proof is sent",
      200,
      "Proof of transfer sent. Waiting for the organizer to verify it.",
    ],
    ["that the upload failed", 403, "The upload failed. Try again."],
  ])("says %s", async (_case, storageStatus, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/upload-url")) {
          return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "proof-key-1" }));
        }
        if (url === PUT_URL) return new Response(null, { status: storageStatus });
        return new Response("{}");
      }),
    );
    answerStorageUploadsWithFetch();

    sendReceipt("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says that the connection broke", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );

    sendReceipt("en");

    expect(await screen.findByText("Sending failed because of a connection problem.")).toBeTruthy();
  });

  it.each([
    ["is copied", () => Promise.resolve(), "Account number copied."],
    [
      "could not be copied",
      () => Promise.reject(new Error("denied")),
      "The account number could not be copied. Copy it by hand.",
    ],
  ])("says that the account number %s", async (_case, writeText, sentence) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderCard("en");

    fireEvent.click(screen.getByRole("button", { name: "Copy account number" }));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a refusal that any route can send, on a proof of transfer", () => {
  it.each(["upload address", "record"] as const)("of %s is said in English", async (request) => {
    refuseRequest(request, "unauthenticated");

    sendReceipt("en");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});

describe("a deleted account that sent the team's proof", () => {
  it.each([
    ["id", "Bukti transfer sudah dikirim oleh Akun dihapus."],
    ["en", "Deleted account already sent the proof of transfer."],
  ] as const)("is named on the card in %s", (language, sentence) => {
    renderCard(language, {
      isTeamPayment: true,
      canSubmitProof: false,
      proofSender: { name: "Akun dihapus", isViewer: false },
    });

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it.each([
    [
      "id",
      "Bukti transfer tim ini sudah dikirim oleh Akun dihapus. Jika Anda juga sudah mentransfer, hubungi penyelenggara.",
    ],
    [
      "en",
      "Deleted account has already sent the proof of transfer for your team. If you have also made a transfer, contact the organizer.",
    ],
  ] as const)("is named in the refusal of a second proof in %s", async (language, sentence) => {
    const error = {
      code: "team_payment_proof_already_sent",
      details: { senderName: "Akun dihapus" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error }), { status: 409 })),
    );

    sendReceipt(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

const PASSED_DUE = new Date(Date.now() - HOUR).toISOString();

const RUNNING_STEPS = {
  allowed: {
    id: "Kirim bukti transfer baru sebelum batas waktu di atas. Biayanya tetap sama. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
    en: "Send a new proof of transfer before the deadline above. The fee stays the same. If this time passes, the registration is canceled automatically.",
  },
  barred: {
    id: "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum batas waktu di atas. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
    en: "You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before the deadline above. If this time passes, the registration is canceled automatically.",
  },
};

const PASSED_STEPS = {
  allowed: {
    id: "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    en: "The time to send a new proof has passed. If no new proof has been sent, the registration is canceled automatically. If you already made the transfer, contact the organizer.",
  },
  barred: {
    id: "Anda tidak dapat mengirim bukti baru. Batas waktunya sudah lewat, sehingga pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    en: "You cannot send a new proof. The deadline has passed, so the registration is canceled automatically. If you already made the transfer, contact the organizer.",
  },
};

const REASONS = { id: "Alasan: Buram.", en: "Reason: Buram." };
const LEADS = {
  id: {
    allowed: "Bukti transfer ditolak.",
    barred: "Bukti transfer ditolak dan tidak dapat dikirim ulang.",
  },
  en: {
    allowed: "Proof of transfer rejected.",
    barred: "Proof of transfer rejected, and it cannot be sent again.",
  },
};

const renderRejected = (
  language: AppLanguage,
  resubmissionAllowed: boolean,
  overrides: Partial<Payment> = {},
) =>
  renderCard(language, {
    proof: rejectedProof(resubmissionAllowed),
    canSubmitProof: false,
    canResubmitProof: resubmissionAllowed,
    ...overrides,
  });

describe.each(["id", "en"] as const)("the next step after a rejection in %s", (language) => {
  const reason = REASONS[language];

  it.each(["allowed", "barred"] as const)(
    "names the deadline above and no zone for a running deadline (%s)",
    (kind) => {
      renderRejected(language, kind === "allowed");

      expect(screen.getByText(`${reason} ${RUNNING_STEPS[kind][language]}`)).toBeTruthy();
      expect(document.body.textContent).not.toContain("WIB.");
    },
  );

  it.each(["allowed", "barred"] as const)("says that a deadline is over (%s)", (kind) => {
    renderRejected(language, kind === "allowed", { dueAt: PASSED_DUE });

    expect(screen.getByText(`${reason} ${PASSED_STEPS[kind][language]}`)).toBeTruthy();
  });

  it.each(["allowed", "barred"] as const)(
    "shows the reason alone on a canceled registration (%s)",
    (kind) => {
      renderRejected(language, kind === "allowed", {
        registrationStatus: "cancelled",
        isPayer: false,
      });

      expect(screen.getByText(LEADS[language][kind])).toBeTruthy();
      expect(screen.getByText(reason)).toBeTruthy();
    },
  );

  it.each(["allowed", "barred"] as const)(
    "shows the reason alone without a deadline (%s)",
    (kind) => {
      renderRejected(language, kind === "allowed", { dueAt: null });

      expect(screen.getByText(reason)).toBeTruthy();
    },
  );

  it("shows no rejection step while staff review the competition", () => {
    renderRejected(language, true, { competitionUnderReview: true, canResubmitProof: false });

    expect(screen.queryByText(LEADS[language].allowed)).toBeNull();
    expect(screen.queryByText(new RegExp(reason))).toBeNull();
  });
});

const VOID_REASON = "Salah unggah";
const VOIDED_PROOF: Payment["proof"] = {
  ...PENDING_PROOF,
  status: "voided",
  rejectionReason: VOID_REASON,
  resubmissionAllowed: false,
};
const VOID_LEADS = {
  id: "Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara.",
  en: "Lombakita staff, not the organizer, canceled the proof of transfer for your registration.",
};

const renderVoided = (language: AppLanguage, overrides: Partial<Payment> = {}) =>
  renderCard(language, {
    proof: VOIDED_PROOF,
    canSubmitProof: false,
    canResubmitProof: true,
    ...overrides,
  });

const voidNotice = (language: AppLanguage) =>
  screen.queryByText(VOID_LEADS[language])?.closest(".feedback") ?? null;

describe.each(["id", "en"] as const)("the message after a void in %s", (language) => {
  it("warns with the lead and the step by the deadline above, and no reason", () => {
    renderVoided(language);

    const notice = voidNotice(language);
    expect(notice?.getAttribute("data-tone")).toBe("warning");
    expect(notice?.textContent).toBe(`${VOID_LEADS[language]} ${RUNNING_STEPS.allowed[language]}`);
    expect(document.body.textContent).not.toContain(VOID_REASON);
  });

  it("says that a deadline is over", () => {
    renderVoided(language, { dueAt: PASSED_DUE });

    expect(voidNotice(language)?.textContent).toBe(
      `${VOID_LEADS[language]} ${PASSED_STEPS.allowed[language]}`,
    );
  });

  it("shows no message on a canceled registration", () => {
    renderVoided(language, {
      registrationStatus: "cancelled",
      isPayer: false,
      canResubmitProof: false,
    });

    expect(voidNotice(language)).toBeNull();
    expect(document.body.textContent).not.toContain(RUNNING_STEPS.allowed[language]);
  });

  it("shows no message while staff review the competition", () => {
    renderVoided(language, { competitionUnderReview: true, canResubmitProof: false });

    expect(voidNotice(language)).toBeNull();
    expect(document.body.textContent).not.toContain(RUNNING_STEPS.allowed[language]);
  });
});
