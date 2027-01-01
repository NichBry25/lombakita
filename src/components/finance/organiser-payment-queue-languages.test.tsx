// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  firstProofSubmittedAt: null,
  wasRejectedBefore: false,
  rejectionReason: null,
  resubmissionAllowed: true,
  ...overrides,
});

const drawQueue = (language: AppLanguage, proofs: OrganiserProofView[] = [proof()]) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <OrganiserPaymentQueue
          expectedUserId="user_1"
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
    drawQueue("en", [proof({ wasRejectedBefore: true })]);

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

describe("the first proof on a card", () => {
  const FIRST_SENT_AT = "2026-08-15T02:00:00.000Z";
  const FIRST_PROOF_WORDS = {
    id: {
      label: "Bukti pertama",
      sentAtLabel: "Dikirim",
      note: "1 bukti sebelumnya sudah ditinjau untuk pembayaran ini.",
      fee: "Biayanya adalah harga saat bukti pertama dikirim.",
    },
    en: {
      label: "First proof",
      sentAtLabel: "Sent",
      note: "1 earlier proof has been reviewed for this payment.",
      fee: "The fee is the price when the first proof was sent.",
    },
  } as const;

  it.each(["id", "en"] as const)(
    "shows in %s the time of the first proof after the present one, and what the fee follows",
    (language) => {
      const words = FIRST_PROOF_WORDS[language];
      drawQueue(language, [proof({ priorAttempts: 1, firstProofSubmittedAt: FIRST_SENT_AT })]);

      const labels = [...document.querySelectorAll("dt")].map(textOf);
      expect(labels.indexOf(words.label)).toBe(labels.indexOf(words.sentAtLabel) + 1);
      const column = screen.getByText(words.label).nextElementSibling;
      expect(column?.className).toBe("stat-columns-date");
      expect(column?.querySelector("time")?.getAttribute("dateTime")).toBe(FIRST_SENT_AT);
      expect(textOf(document.querySelector(".proof-card-note"))).toBe(`${words.note} ${words.fee}`);
    },
  );

  it.each(["id", "en"] as const)(
    "shows in %s no first proof and no sentence on the fee without an earlier proof",
    (language) => {
      const words = FIRST_PROOF_WORDS[language];
      drawQueue(language);

      expect(screen.queryByText(words.label)).toBeNull();
      expect(document.querySelector(`time[datetime="${FIRST_SENT_AT}"]`)).toBeNull();
      expect(document.body.textContent).not.toContain(words.fee);
    },
  );

  it.each(["id", "en"] as const)(
    "shows in %s no first proof and no sentence on the fee when its time is the present one",
    (language) => {
      const words = FIRST_PROOF_WORDS[language];
      const present = proof({ priorAttempts: 1 });
      drawQueue(language, [{ ...present, firstProofSubmittedAt: present.submittedAt }]);

      expect(screen.queryByText(words.label)).toBeNull();
      expect(textOf(document.querySelector(".proof-card-note"))).toBe(words.note);
    },
  );
});

describe("what the reject pop-up says the payer gets", () => {
  const POPUP_WORDS = {
    id: {
      window:
        "Selama pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Jika tidak ada bukti baru sampai saat itu, pendaftaran dibatalkan secara otomatis. Jika acara sudah dimulai, pendaftaran dibatalkan dalam waktu sekitar satu jam. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu tidak berjalan.",
      barred:
        "Peserta tidak dapat mengirim bukti baru. Setelah 24 jam, atau saat acara dimulai jika lebih cepat, pendaftaran dibatalkan secara otomatis. Jika acara sudah dimulai, pendaftaran dibatalkan dalam waktu sekitar satu jam. Sebelum itu, hanya tim Lombakita yang dapat memberi kesempatan lagi. Selama lomba dibekukan, batas waktu tidak berjalan.",
      tick: "Peserta tidak boleh mengirim bukti baru",
    },
    en: {
      window:
        "As long as the registration is still active, the participant has 24 hours to send a new proof at the same fee, but never past the start of the event. If no new proof is sent by then, the registration is canceled automatically. If the event has already started, the registration is canceled within about an hour. While the competition is frozen, no proof can be sent and the deadline does not run.",
      barred:
        "The participant cannot send a new proof. After 24 hours, or at the start of the event if that is sooner, the registration is canceled automatically. If the event has already started, the registration is canceled within about an hour. Before that, only Lombakita staff can give another chance. While the competition is frozen, the deadline does not run.",
      tick: "The participant cannot send a new proof",
    },
  } as const;

  const openRejectPopUp = (language: AppLanguage, wasRejectedBefore: boolean) => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    drawQueue(language, [proof({ wasRejectedBefore })]);
    fireEvent.click(screen.getByRole("button", { name: WORDS_OF_CONTROLS[language].rejectName }));
    return { dialog: screen.getByRole("dialog"), fetchSpy };
  };

  const announcedTextOf = (dialog: HTMLElement): string =>
    textOf(dialog.querySelector('form p[aria-live="polite"]'));

  // Fills the reason, sends the form and answers with the body of the request.
  const sendRejection = async (
    language: AppLanguage,
    { dialog, fetchSpy }: ReturnType<typeof openRejectPopUp>,
  ): Promise<unknown> => {
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Buram" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: WORDS_OF_CONTROLS[language].reject }),
    );
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    return JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body));
  };

  it.each(["id", "en"] as const)(
    "says in %s the 24 hours and offers no tick at a first rejection",
    async (language) => {
      const popUp = openRejectPopUp(language, false);

      expect(announcedTextOf(popUp.dialog)).toBe(POPUP_WORDS[language].window);
      expect(within(popUp.dialog).queryByRole("checkbox")).toBeNull();
      expect(await sendRejection(language, popUp)).toEqual({
        action: "reject",
        reason: "Buram",
        resubmissionAllowed: true,
      });
    },
  );

  it.each(["id", "en"] as const)(
    "offers in %s the tick after an earlier rejection, and ticking it changes the text",
    async (language) => {
      const words = POPUP_WORDS[language];
      const popUp = openRejectPopUp(language, true);
      expect(announcedTextOf(popUp.dialog)).toBe(words.window);

      fireEvent.click(within(popUp.dialog).getByRole("checkbox", { name: words.tick }));

      expect(announcedTextOf(popUp.dialog)).toBe(words.barred);
      expect(popUp.dialog.textContent).not.toContain(words.window);
      expect(await sendRejection(language, popUp)).toEqual({
        action: "reject",
        reason: "Buram",
        resubmissionAllowed: false,
      });
    },
  );

  it.each([
    ["id", "Penolakan pertama harus mengizinkan bukti baru. Muat ulang halaman, lalu coba lagi."],
    ["en", "The first rejection must allow a new proof. Reload the page, then try again."],
  ] as const)(
    "shows in %s in the pop-up the refusal of a first rejection that forbids a new proof",
    async (language, sentence) => {
      const popUp = openRejectPopUp(language, true);
      const refusal = { error: { code: "manual_proof_first_rejection_cannot_bar" } };
      popUp.fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify(refusal), { status: 409 }));

      const tick = within(popUp.dialog).getByRole("checkbox", { name: POPUP_WORDS[language].tick });
      fireEvent.click(tick);
      await sendRejection(language, popUp);

      expect(await within(popUp.dialog).findByText(sentence)).toBeTruthy();
    },
  );
});
