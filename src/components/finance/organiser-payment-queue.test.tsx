// @vitest-environment jsdom
//
// WHAT THIS SURFACE WITHHOLDS, which is the half a screenshot cannot show.
//
// The browser assertions in `scripts/testing/ui-states.mjs` cover the seeded queue, and that queue
// is deliberately MIXED: a pending proof sits beside a settled one, so "Verifikasi" is legitimately
// on the page and no absent-assertion can be made there. This file supplies the state the seed has
// no competition for (a queue containing only settled proofs) which is the only place the
// withholding is observable.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { PROOF_CHECK_WORDS } from "@/lib/language/words/proof-check-words";

// The router only, and deliberately nothing else. A sibling component test in this repo also mocks
// `@/components/ui`; doing that here would replace the very buttons whose presence and absence this
// file exists to assert, leaving it measuring its own stubs.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { OrganiserPaymentQueue, type OrganiserProofView } from "./organiser-payment-queue";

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

const renderQueue = (proofs: OrganiserProofView[]) =>
  render(
    <UIPrimitivesProvider>
      <OrganiserPaymentQueue
        expectedUserId="user_1"
        institutionSlug="seed-academy"
        competitionId="comp_1"
        proofs={proofs}
      />
    </UIPrimitivesProvider>,
  );

describe("the Terlambat marker", () => {
  it("marks a proof sent after its deadline as Terlambat", () => {
    renderQueue([proof({ submittedAt: "2026-08-22T02:00:00.000Z" })]);

    expect(screen.getByText("Terlambat").getAttribute("data-status")).toBe("overdue");
  });

  it("marks no proof sent before its deadline", () => {
    renderQueue([proof({ submittedAt: "2026-08-20T02:00:00.000Z" })]);

    expect(screen.queryByText("Terlambat")).toBeNull();
  });

  it("marks no proof sent at the very instant of its deadline", () => {
    renderQueue([proof({ submittedAt: "2026-08-21T02:00:00.000Z" })]);

    expect(screen.queryByText("Terlambat")).toBeNull();
  });

  it("marks no proof that has no deadline", () => {
    renderQueue([proof({ dueAt: null, submittedAt: "2026-08-30T02:00:00.000Z" })]);

    expect(screen.queryByText("Terlambat")).toBeNull();
  });
});

describe("the tone of a proof status", () => {
  it("draws a rejected proof with the cancelled tone and a waiting one with closing", () => {
    renderQueue([
      proof({ proofId: "proof_waiting", status: "pending_review" }),
      proof({
        proofId: "proof_rejected",
        status: "rejected",
        rejectionReason: "Nominal tidak sesuai",
      }),
    ]);

    expect(screen.getByText("Ditolak").getAttribute("data-status")).toBe("cancelled");
    expect(screen.getByText("Perlu ditinjau").getAttribute("data-status")).toBe("closing");
  });
});

describe("OrganiserPaymentQueue", () => {
  it("offers both verdicts on a proof awaiting review", () => {
    // The positive. Every absent-assertion below is worthless without it, since they would all pass
    // against a component that rendered no buttons at all.
    renderQueue([proof()]);

    expect(screen.getByRole("button", { name: "Verifikasi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tolak pembayaran" })).toBeTruthy();
  });

  it("draws the reject verdict as the outline word Tolak beside Verifikasi", () => {
    renderQueue([proof()]);

    const reject = screen.getByRole("button", { name: "Tolak pembayaran" });

    expect(reject.getAttribute("data-variant")).toBe("outline");
    expect(reject.textContent).toBe("Tolak");
    expect(reject.nextElementSibling?.textContent).toBe("Verifikasi");
  });

  it("WITHHOLDS both verdicts on a verified proof", () => {
    // Withheld, not disabled. Reversing a verification writes a compensating ledger event, which is
    // a finance_ops correction. Rendering a greyed-out control here would advertise an action
    // this surface does not own and send the reviewer hunting for the permission to enable it.
    renderQueue([proof({ status: "verified" })]);

    expect(screen.queryByRole("button", { name: "Verifikasi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tolak pembayaran" })).toBeNull();
  });

  it("WITHHOLDS both verdicts on a rejected proof", () => {
    // A rejection is reopened by the candidate submitting again, never by the organiser rejecting
    // it a second time.
    renderQueue([proof({ status: "rejected", rejectionReason: "Nominal tidak sesuai" })]);

    expect(screen.queryByRole("button", { name: "Verifikasi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tolak pembayaran" })).toBeNull();
  });

  it("WITHHOLDS both verdicts on a proof the platform voided", () => {
    renderQueue([proof({ status: "voided" })]);

    expect(screen.queryByRole("button", { name: "Verifikasi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tolak pembayaran" })).toBeNull();
  });

  it("keeps the file open control on every state, including the settled ones", () => {
    // Reviewing is not the only reason to look. A dispute months later is answered by the receipt,
    // and an organiser who can no longer open it cannot answer it.
    renderQueue([proof({ status: "verified" })]);

    expect(screen.getByRole("button", { name: "Lihat bukti" })).toBeTruthy();
    expect(screen.getByText(/bukti\.jpg/)).toBeTruthy();
  });

  it("puts the file name and the view action in the same file row", () => {
    renderQueue([proof({ status: "verified" })]);

    const row = screen.getByRole("button", { name: "Lihat bukti" }).closest(".file-row");
    expect(row?.querySelector(".file-row-name")?.textContent).toBe("bukti.jpg");
    expect(
      row
        ?.querySelector(".file-row-actions")
        ?.contains(screen.getByRole("button", { name: "Lihat bukti" })),
    ).toBe(true);
  });

  it("offers verdicts on the pending row only when a settled row sits beside it", () => {
    // The mixed queue, which is what the seeded page actually shows. One pair of controls, not two.
    renderQueue([
      proof({ proofId: "p_pending", status: "pending_review", payerDisplayName: "Bela Rahma" }),
      proof({ proofId: "p_verified", status: "verified", payerDisplayName: "Dewi Anggraini" }),
    ]);

    expect(screen.getAllByRole("button", { name: "Verifikasi" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Lihat bukti" })).toHaveLength(2);
  });

  it("tells the reviewer a rejected payer may still try again, or may not", () => {
    // The organiser's own earlier decision, read back to them. Whether the payer is stranded is not
    // recoverable from the status alone, and it decides whether this row needs anything further.
    const { unmount } = renderQueue([
      proof({
        status: "rejected",
        rejectionReason: "Nominal tidak sesuai",
        resubmissionAllowed: true,
      }),
    ]);
    expect(screen.getByText(/masih dapat mengirim bukti baru/)).toBeTruthy();
    unmount();

    renderQueue([
      proof({
        status: "rejected",
        rejectionReason: "Bukan transfer ke kami",
        resubmissionAllowed: false,
      }),
    ]);
    expect(screen.getByText(/tidak dapat mengirim ulang/)).toBeTruthy();
  });

  it("says the queue is empty rather than rendering an empty list", () => {
    renderQueue([]);

    expect(screen.getByText("Belum ada bukti transfer")).toBeTruthy();
  });
});

// THE CUSTODY INSTRUCTION, WHERE THE DECISION IS ACTUALLY MADE.
//
// It used to stand as a banner on the page, which `ui-states` could read at rest. It now lives in
// the confirmation the reviewer has to pass through, so no page-text harness can see it and this is
// the only thing asserting it survives at all. It is the one sentence that stops an organiser
// verifying on the strength of a screenshot: the platform never sees this money and cannot check.
describe("what the verify confirmation tells the reviewer", () => {
  it("says the money must be visible in the institution's own account before verifying", () => {
    renderQueue([proof()]);
    fireEvent.click(screen.getByRole("button", { name: "Verifikasi" }));

    expect(screen.getByText(/mutasi rekening institusi Anda sebelum memverifikasi/)).toBeTruthy();
  });

  it("says only the Lombakita team can correct the verdict afterwards", () => {
    renderQueue([proof()]);
    fireEvent.click(screen.getByRole("button", { name: "Verifikasi" }));

    expect(screen.getByText(/koreksi hanya dapat dilakukan oleh tim Lombakita/)).toBeTruthy();
  });

  it("links the payment terms from the pop-up and starts focus on the safe choice", () => {
    renderQueue([proof()]);
    fireEvent.click(screen.getByRole("button", { name: "Verifikasi" }));

    const dialog = screen.getByRole("dialog");
    const termsLink = within(dialog).getByRole("link", { name: "Baca ketentuan pembayaran" });
    expect(termsLink.getAttribute("href")).toBe("/syarat-ketentuan#biaya-pendaftaran");
    expect(document.activeElement?.textContent).toBe("Batal");
  });
});

describe("the reject pop-up", () => {
  it("is always enabled: an empty reason shows the field error on press and sends nothing", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    renderQueue([proof()]);
    fireEvent.click(screen.getByRole("button", { name: "Tolak pembayaran" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Tolak bukti transfer?" })).toBeTruthy();
    const mainButton = within(dialog).getByRole("button", { name: "Tolak" }) as HTMLButtonElement;
    expect(mainButton.disabled).toBe(false);

    fireEvent.click(mainButton);

    expect(
      await within(dialog).findByText(
        "Penolakan harus menyertakan alasan agar peserta tahu apa yang perlu diperbaiki.",
      ),
    ).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

// WHAT COLOUR THE NOTES ARE, which no other check in this repo can see.
//
// The contrast audit measures whether a pairing is legible, never whether it means the right thing.
// A rejection in a tinted note reads as a verdict colour, and the info tint shares its hue with
// success, so a rejected payment would read as verified. Both notes are plain text in the card, and
// nothing but this file fails when one of them is put back inside a coloured note.
describe("what tone the queue notes carry", () => {
  const isInsideColouredNote = (text: RegExp): boolean =>
    screen.getByText(text).closest(".feedback") !== null;

  it("prints a rejection reason as plain text under Alasan, never in a coloured note", () => {
    renderQueue([
      proof({
        status: "rejected",
        rejectionReason: "Nominal tidak sesuai",
        resubmissionAllowed: true,
      }),
    ]);

    expect(isInsideColouredNote(/Nominal tidak sesuai/)).toBe(false);
    expect(screen.getByText("Alasan").tagName).toBe("DT");
  });

  it("prints the count of prior attempts as a plain line, not as a warning", () => {
    renderQueue([proof({ priorAttempts: 2 })]);

    expect(isInsideColouredNote(/bukti sebelumnya sudah ditinjau/)).toBe(false);
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a proof action for another account, in %s", (language) => {
  const words = PROOF_CHECK_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  const renderIn = () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <OrganiserPaymentQueue
            expectedUserId="user_1"
            institutionSlug="seed-academy"
            competitionId="comp_1"
            proofs={[proof()]}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    return fetchMock;
  };

  it("sends the account of the page and says that the session changed, on opening a proof", async () => {
    const fetchMock = renderIn();

    fireEvent.click(screen.getByRole("button", { name: words.viewProof }));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    vi.unstubAllGlobals();
  });

  it("sends the account of the page and says that the session changed, on a verdict", async () => {
    const fetchMock = renderIn();
    fireEvent.click(screen.getByRole("button", { name: words.rejectName }));
    const dialog = screen.getByRole("dialog");
    const reason = within(dialog).getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(reason, { target: { value: "Nominal tidak sesuai" } });

    fireEvent.click(within(dialog).getByRole("button", { name: words.reject }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    expect(reason.value).toBe("Nominal tidak sesuai");
    vi.unstubAllGlobals();
  });
});
