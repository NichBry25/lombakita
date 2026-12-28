// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { OrganiserPaymentQueue, type OrganiserProofView } from "./organiser-payment-queue";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const proof = (overrides: Partial<OrganiserProofView> = {}): OrganiserProofView => ({
  proofId: "proof_1",
  status: "pending_review",
  submittedAt: "2026-08-18T02:00:00.000Z",
  originalFileName: "bukti.jpg",
  fileSizeBytes: 184_320,
  owedAmount: 150_000,
  currency: "IDR",
  dueAt: "2026-08-21T02:00:00.000Z",
  payerDisplayName: "Bela Rahma",
  sentByDisplayName: "Bela Rahma",
  priorAttempts: 0,
  rejectionReason: null,
  resubmissionAllowed: true,
  ...overrides,
});

const drawQueue = (language: AppLanguage, proofs: OrganiserProofView[] = [proof()]) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <OrganiserPaymentQueue
          institutionSlug="seed-academy"
          competitionId="comp_1"
          proofs={proofs}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const textOf = (element: Element | null | undefined): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const WORDS_OF_CONTROLS = {
  id: {
    view: "Lihat bukti",
    verify: "Verifikasi",
    reject: "Tolak",
    rejectName: "Tolak pembayaran",
  },
  en: { view: "View proof", verify: "Verify", reject: "Reject", rejectName: "Reject payment" },
} as const;

type Control = "open" | "verify" | "reject";

// Presses through to the request of one control: the file, the verdict pop-up or the reject form.
const press = (language: AppLanguage, control: Control) => {
  const names = WORDS_OF_CONTROLS[language];
  if (control === "open") {
    fireEvent.click(screen.getByRole("button", { name: names.view }));
    return;
  }
  if (control === "verify") {
    fireEvent.click(screen.getByRole("button", { name: names.verify }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: names.verify }));
    return;
  }
  fireEvent.click(screen.getByRole("button", { name: names.rejectName }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Buram" } });
  fireEvent.click(within(dialog).getByRole("button", { name: names.reject }));
};

describe("the proof queue in English", () => {
  it("says that there is no proof yet", () => {
    drawQueue("en", []);

    expect(screen.getByText("No proofs of transfer yet")).toBeTruthy();
    expect(
      screen.getByText("Proofs of transfer appear here after participants upload them."),
    ).toBeTruthy();
  });

  it("reads a card that waits for a decision", () => {
    drawQueue("en", [
      proof({
        submittedAt: "2026-08-22T02:00:00.000Z",
        sentByDisplayName: "Andi",
        priorAttempts: 1,
      }),
    ]);

    expect(screen.getByText("Needs review").getAttribute("data-status")).toBe("closing");
    const terms = [...document.querySelectorAll("dt")].map(textOf);
    expect(terms).toEqual(["Amount", "Sent", "Deadline", "Sent by"]);
    expect(textOf(document.querySelector("dd"))).toBe("Rp 150,000");
    expect(screen.getByText("Late")).toBeTruthy();
    expect(screen.getByText("1 earlier proof has been reviewed for this payment.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View proof" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject payment" }).textContent).toBe("Reject");
    expect(screen.getByRole("button", { name: "Verify" })).toBeTruthy();
  });

  it("counts several earlier proofs", () => {
    drawQueue("en", [proof({ priorAttempts: 2 })]);

    expect(screen.getByText("2 earlier proofs have been reviewed for this payment.")).toBeTruthy();
  });

  it.each([
    ["verified", "Verified"],
    ["rejected", "Rejected"],
    ["voided", "Voided by Lombakita staff"],
  ] as const)("names the status %s", (status, label) => {
    drawQueue("en", [proof({ status })]);

    expect(textOf(document.querySelector(".status-badge"))).toBe(label);
  });

  it.each([
    [true, "Buram. The participant can still send a new proof."],
    [false, "Buram. The participant cannot send another one."],
  ])("reads a rejection with resubmission %s", (resubmissionAllowed, sentence) => {
    drawQueue("en", [proof({ status: "rejected", rejectionReason: "Buram", resubmissionAllowed })]);

    const reason = document.querySelector(".proof-card-reason");
    expect(textOf(reason?.querySelector("dt"))).toBe("Reason");
    expect(textOf(reason?.querySelector("dd"))).toBe(sentence);
  });

  it("asks before a proof is verified", () => {
    drawQueue("en");

    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Verify the proof of transfer?" }),
    ).toBeTruthy();
    expect(textOf(dialog.querySelector("p"))).toBe(
      "You confirm that you have received Rp 150,000 from Bela Rahma. Make sure the money shows on your institution's account statement before you verify. After that, only Lombakita staff can make a correction.",
    );
    const rulesLink = within(dialog).getByRole("link", { name: "Read the payment rules" });
    expect(rulesLink.getAttribute("href")).toBe("/en/syarat-ketentuan#biaya-pendaftaran");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("reads the reject form and asks for a reason", async () => {
    drawQueue("en");

    fireEvent.click(screen.getByRole("button", { name: "Reject payment" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Reject the proof of transfer?" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("Participant")).toBeTruthy();
    expect(
      within(dialog)
        .getByLabelText(/^Reason for the rejection/)
        .getAttribute("placeholder"),
    ).toBe("Example: the amount of the transfer does not match the registration fee.");
    expect(
      within(dialog).getByRole("checkbox", { name: "The participant cannot send a new proof" }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(
      await within(dialog).findByText(
        "A rejection must give a reason so that the participant knows what to fix.",
      ),
    ).toBeTruthy();
  });

  it.each([
    ["en", "verify", "Payment verified."],
    ["id", "verify", "Pembayaran diverifikasi."],
    ["en", "reject", "Proof of transfer rejected."],
    ["id", "reject", "Bukti transfer ditolak."],
  ] as const)("says in %s that the %s went through", async (language, control, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    drawQueue(language);

    press(language, control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["en", "open", "Could not open the proof of transfer because of a connection problem."],
    ["en", "verify", "Could not save the decision because of a connection problem."],
    ["en", "reject", "Could not save the decision because of a connection problem."],
    ["id", "open", "Gagal membuka bukti transfer karena gangguan koneksi."],
    ["id", "verify", "Keputusan gagal disimpan karena gangguan koneksi."],
    ["id", "reject", "Keputusan gagal disimpan karena gangguan koneksi."],
  ] as const)("says in %s a broken connection at %s", async (language, control, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    drawQueue(language);

    press(language, control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS = [
    [
      "forbidden",
      "open",
      "Hanya pemilik atau staf institusi yang dapat meninjau bukti transfer.",
      "Only an owner or staff member of the institution can review proofs of transfer.",
    ],
    [
      "manual_proof_not_found",
      "open",
      "Bukti transfer tidak ditemukan.",
      "The proof of transfer was not found.",
    ],
    [
      "manual_proof_upload_unavailable",
      "open",
      "Penyimpanan berkas tidak tersedia, jadi bukti transfer belum dapat dibuka. Coba lagi nanti.",
      "File storage is not available, so the proof of transfer cannot be opened right now. Try again later.",
    ],
    [
      "manual_proof_action_unrecognised",
      "verify",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "manual_proof_not_pending",
      "verify",
      "Bukti transfer ini tidak sedang menunggu tinjauan, mungkin sudah ditinjau.",
      "This proof of transfer is not waiting for a review. It may have been reviewed already.",
    ],
    [
      "payment_proof_own_place",
      "verify",
      "Anda tidak dapat memeriksa bukti transfer untuk pendaftaran Anda sendiri. Minta pemilik atau staf lain untuk memeriksanya.",
      "You cannot check this proof of transfer because you are part of this registration or sent a proof for it. Ask another owner or staff member to check it.",
    ],
    [
      "manual_proof_payment_not_found",
      "verify",
      "Pembayaran tidak ditemukan.",
      "The payment was not found.",
    ],
    [
      "manual_proof_registration_cancelled",
      "reject",
      "Pendaftaran ini sudah dibatalkan, sehingga bukti transfer tidak dapat diproses.",
      "This registration has been canceled, so the proof of transfer cannot be processed.",
    ],
    [
      "manual_proof_lane_closed",
      "reject",
      "Pembayaran ini sudah selesai, sehingga bukti transfer tidak dapat diproses.",
      "This payment is closed, so the proof of transfer cannot be processed.",
    ],
    [
      "manual_proof_reason_required",
      "reject",
      "Penolakan harus menyertakan alasan agar peserta tahu apa yang perlu diperbaiki.",
      "A rejection must give a reason so that the participant knows what to fix.",
    ],
    [
      "a_code_without_a_sentence",
      "open",
      "Bukti transfer tidak dapat dibuka. Coba lagi.",
      "Could not open the proof of transfer. Try again.",
    ],
    [
      "a_code_without_a_sentence",
      "verify",
      "Keputusan gagal disimpan. Coba lagi.",
      "Could not save the decision. Try again.",
    ],
  ] as const;

  const CASES = REFUSALS.flatMap(([code, control, indonesian, english]) => [
    ["id", code, control, indonesian] as const,
    ["en", code, control, english] as const,
  ]);

  it.each(CASES)("in %s: %s at %s", async (language, code, control, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 409 })),
    );
    drawQueue(language);

    press(language, control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the proof queue in English", () => {
  it.each(["open", "verify"] as const)("reads in English from %s", async (control) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "unauthenticated" } }), { status: 401 }),
      ),
    );
    drawQueue("en");

    press("en", control);

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
