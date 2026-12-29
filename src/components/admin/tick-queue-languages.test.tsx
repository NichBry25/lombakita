// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  TickQueue,
  type TickNameCheckItem,
  type TickProofItem,
  type TickQueueItems,
  type TickQueueSection,
  type TickRequestItem,
} from "./tick-queue";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const daysAgo = (days: number): string =>
  new Date(Date.now() - days * MILLISECONDS_PER_DAY - 1000).toISOString();

const requestFixture = (overrides: Partial<TickRequestItem> = {}): TickRequestItem => ({
  submissionId: "sub_1",
  institutionId: "inst_1",
  institutionSlug: "komunitas-ui",
  institutionDisplayName: "Komunitas UI",
  requestedPath: "instagram",
  instagramUrl: "https://www.instagram.com/komunitasui/",
  pageUrl: "https://lombakita.example/institution/komunitas-ui",
  submittedByUserId: "user_1",
  submitterEmail: "rina@acme.example",
  submitterWouldBeTrusted: true,
  submittedAt: daysAgo(2),
  overdue: false,
  documentCount: 0,
  closure: null,
  lastLeftVerified: null,
  siblingClosures: [],
  ...overrides,
});

const nameCheckFixture = (overrides: Partial<TickNameCheckItem> = {}): TickNameCheckItem => ({
  institutionId: "inst_2",
  institutionSlug: "komunitas-a",
  institutionDisplayName: "Komunitas A",
  tickDomain: "acme.example",
  ownerEmailDomains: ["acme.example"],
  trigger: "paid_draft",
  paidDraft: {
    competitionId: "comp_1",
    title: "Lomba Esai",
    feeAmount: 50000,
    feeCurrency: "IDR",
  },
  reportedCompetition: null,
  since: daysAgo(5),
  siblingClosures: [],
  ...overrides,
});

const proofFixture = (overrides: Partial<TickProofItem> = {}): TickProofItem => ({
  institutionId: "inst_3",
  institutionSlug: "komunitas-b",
  institutionDisplayName: "Komunitas B",
  nameProofDueAt: "2026-12-10T05:00:00.000Z",
  reminded: true,
  ...overrides,
});

const queueOf = (parts: Partial<TickQueueItems> = {}): TickQueueItems => ({
  requests: [],
  nameChecks: [],
  runningProofs: [],
  ...parts,
});

const detailOf = (targetInstitutionType: string, documentTypes: string[]) => ({
  id: "sub_1",
  institutionSlug: "komunitas-ui",
  institutionDisplayName: "Komunitas UI",
  targetInstitutionType,
  proposedDisplayName: "Komunitas Baru",
  status: "pending_review",
  emailDomainFlag: null,
  reviewerNotes: null,
  submittedAt: "2026-11-20T05:00:00.000Z",
  documents: documentTypes.map((documentType) => ({
    id: documentType,
    documentType,
    r2Key: documentType,
    originalFileName: `${documentType}.pdf`,
    fileSizeBytes: 10,
    contentType: "application/pdf",
  })),
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let queue: TickQueueItems = queueOf();
let total: number | undefined;
let queueAnswer: () => Response | Promise<Response>;
let detailAnswer: () => Response | Promise<Response>;
let decisionAnswer: () => Response | Promise<Response>;

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" || init?.method === "PATCH") return decisionAnswer();
    if (String(input).includes("/submissions/")) return detailAnswer();
    return queueAnswer();
  }),
);

const resetAnswers = () => {
  queue = queueOf();
  total = undefined;
  queueAnswer = () => json({ tickQueue: queue, total });
  detailAnswer = () => json({ submission: detailOf("campus_organization", ["ktm"]) });
  decisionAnswer = () => json({});
};

resetAnswers();
afterEach(resetAnswers);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const queueIn = (
  language: AppLanguage,
  props: { section?: TickQueueSection; institutionSlug?: string } = {},
) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <TickQueue {...props} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const showQueue = async (language: AppLanguage, parts: Partial<TickQueueItems>) => {
  queue = queueOf(parts);
  const view = render(queueIn(language));
  const name = language === "en" ? "Checkmark requests" : "Permintaan centang";
  await screen.findByRole("heading", { level: 2, name });
  return view;
};

const textsOf = (selector: string, root: ParentNode = document): (string | null)[] =>
  Array.from(root.querySelectorAll(selector)).map((element) => element.textContent);

const cardOf = (displayName: string): HTMLElement =>
  screen.getByRole("heading", { level: 2, name: displayName }).closest("li") as HTMLElement;

const failureOf = (dialog: HTMLElement) => dialog.querySelector(".modal-failure")?.textContent;

const openFrom = (displayName: string, buttonName: string): HTMLElement => {
  fireEvent.click(within(cardOf(displayName)).getByRole("button", { name: buttonName }));
  return screen.getByRole("dialog");
};

const pressIn = (dialog: HTMLElement, buttonName: string) => {
  fireEvent.click(within(dialog).getByRole("button", { name: buttonName }));
};

const typeReason = (dialog: HTMLElement) => {
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Alasan uji" } });
};

const openReview = async (language: AppLanguage): Promise<HTMLElement> => {
  const name = language === "en" ? "Review" : "Tinjau";
  fireEvent.click(within(cardOf("Komunitas UI")).getByRole("button", { name }));
  return screen.findByRole("dialog");
};

describe("the entries of the queue on an English page", () => {
  it("names the sections and everything a request can show", async () => {
    await showQueue("en", {
      requests: [
        requestFixture({
          closure: { cause: "staff", closedInstitutionId: "inst_1" },
          siblingClosures: [
            { cause: "staff", closedInstitutionId: "inst_8" },
            { cause: "automatic", closedInstitutionId: "inst_9" },
          ],
        }),
      ],
      nameChecks: [nameCheckFixture()],
      runningProofs: [proofFixture()],
    });

    expect(textsOf("section > h2")).toEqual([
      "Checkmark requests",
      "Name checks",
      "Running name proofs",
    ]);
    const card = cardOf("Komunitas UI");
    expect(textsOf(".queue-card-meta", card)).toEqual([
      "komunitas-ui · Verification through Instagram",
    ]);
    expect(textsOf(".queue-card-step .muted-copy", card)).toEqual([
      "Open this Instagram profile",
      "Make sure this link is in the bio",
    ]);
    expect(
      within(card).getByRole("link", { name: "Open the Instagram profile of Komunitas UI" }),
    ).toBeTruthy();
    expect(
      within(card).getByRole("button", { name: "Copy the page link of Komunitas UI" }),
    ).toBeTruthy();
    expect(textsOf("dt", card)).toEqual(["Sender"]);
    const paragraphs = textsOf("p", card);
    expect(paragraphs).toContain(
      "The checkmark of this institution was removed or turned down by staff, so the checkmark can only be earned again through documents.",
    );
    expect(paragraphs).toContain(
      "Staff removed the checkmark of another institution of the same owner.",
    );
    expect(paragraphs).toContain(
      "Another institution of the same owner lost its checkmark automatically.",
    );
    expect(paragraphs).toContain("If approved, the sender also becomes a trusted organizer.");
    expect(within(card).getByText("Waiting 2 days")).toBeTruthy();
    expect(paragraphs.some((text) => text?.startsWith("Sent "))).toBe(true);
    expect(within(card).getByRole("button", { name: "Review" })).toBeTruthy();
  });

  it("names the facts and buttons of a name check and a running proof", async () => {
    await showQueue("en", {
      nameChecks: [nameCheckFixture()],
      runningProofs: [proofFixture()],
    });

    const check = cardOf("Komunitas A");
    expect(textsOf("dt", check)).toEqual([
      "Checkmark domain",
      "Organization email domain of the owner",
      "Paid competition",
    ]);
    expect(textsOf("dd", check)[2]).toBe(`Lomba Esai · ${formatRupiah(50000, "IDR", "en")}`);
    expect(within(check).getByText("Waiting 5 days")).toBeTruthy();
    expect(textsOf("p", check).some((text) => text?.startsWith("Waiting since "))).toBe(true);
    for (const name of ["Remove checkmark", "Ask for name proof", "Name is correct"]) {
      expect(within(check).getByRole("button", { name })).toBeTruthy();
    }

    const proof = cardOf("Komunitas B");
    expect(textsOf("dt", proof)).toEqual(["Proof deadline", "Reminder"]);
    expect(textsOf("dd", proof)).toEqual(["10 Dec 2026", "Sent"]);
    for (const name of ["Remove checkmark", "Name is correct"]) {
      expect(within(proof).getByRole("button", { name })).toBeTruthy();
    }
  });

  it("names a reported competition and the documents of a request", async () => {
    await showQueue("en", {
      requests: [
        requestFixture({ requestedPath: "documents", instagramUrl: null, documentCount: 2 }),
      ],
      nameChecks: [
        nameCheckFixture({
          paidDraft: null,
          reportedCompetition: { competitionId: "comp_2", title: "Lomba Debat" },
        }),
      ],
    });

    expect(textsOf("dt", cardOf("Komunitas UI"))).toEqual(["Sender", "Documents"]);
    expect(textsOf(".queue-card-meta", cardOf("Komunitas UI"))).toEqual([
      "komunitas-ui · Verification through documents",
    ]);
    expect(textsOf("dt", cardOf("Komunitas A"))).toContain("Reported competition");
  });

  it.each([
    ["pending_verification", "Waiting for verification"],
    ["under_review", "Being reviewed"],
    ["rejected", "Rejected"],
  ] as const)("names the last loss of a checkmark that led to %s", async (toStatus, status) => {
    await showQueue("en", {
      requests: [
        requestFixture({
          lastLeftVerified: {
            toStatus,
            reason: "Berkas buram",
            actorUserId: "user_staff",
            createdAt: "2026-11-02T05:00:00.000Z",
          },
        }),
      ],
    });

    const heading = screen.getByRole("heading", { name: "Last time the checkmark was lost" });
    const block = heading.parentElement as HTMLElement;
    expect(textsOf("dt", block)).toEqual(["To", "Reason", "Actor", "Time"]);
    expect(textsOf("dd", block).slice(0, 3)).toEqual([status, "Berkas buram", "user_staff"]);
  });

  it.each([
    [
      "Ditutup karena centang institusi dicabut atau ditolak staf. Centang hanya dapat didapat lagi lewat dokumen.",
      "Closed because staff removed or turned down the checkmark of the institution. The checkmark can only be earned again through documents.",
    ],
    ["Nama institusi diubah.", "The institution name was changed."],
  ])("shows the stored reason %s of a loss in English", async (stored, shown) => {
    await showQueue("en", {
      requests: [
        requestFixture({
          lastLeftVerified: {
            toStatus: "rejected",
            reason: stored,
            actorUserId: null,
            createdAt: "2026-11-02T05:00:00.000Z",
          },
        }),
      ],
    });

    const heading = screen.getByRole("heading", { name: "Last time the checkmark was lost" });
    expect(textsOf("dd", heading.parentElement as HTMLElement)[1]).toBe(shown);
  });

  it.each([
    ["Link copied.", () => Promise.resolve()],
    ["Could not copy the link. Copy it by hand.", () => Promise.reject(new Error("blocked"))],
  ])("says %s after the copy button", async (message, writeText) => {
    Object.assign(navigator, { clipboard: { writeText } });
    await showQueue("en", { requests: [requestFixture()] });

    fireEvent.click(screen.getByRole("button", { name: "Copy the page link of Komunitas UI" }));

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("names the request of one institution and the pages of a list", async () => {
    total = 40;
    queue = queueOf({ requests: [requestFixture()] });
    render(queueIn("en", { section: "requests", institutionSlug: "komunitas-ui" }));
    await screen.findByRole("heading", { level: 2, name: "Komunitas UI" });

    expect(screen.getByRole("status").textContent).toBe(
      "Checkmark request from komunitas-uiShow all",
    );
    expect(screen.getByRole("navigation", { name: "Checkmark queue pages" })).toBeTruthy();
  });

  it("says that every list is empty", async () => {
    await showQueue("en", {});

    expect(screen.getAllByText("The queue is empty")).toHaveLength(3);
    expect(screen.getAllByText("Nothing is waiting.")).toHaveLength(3);
  });

  it("names the loading state", () => {
    queueAnswer = () => new Promise<Response>(() => {});
    render(queueIn("en"));

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading checkmark queue");
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the checkmark queue."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Something went wrong.",
    ],
  ])("says so after %s", async (_name, answer, message) => {
    queueAnswer = answer;
    render(queueIn("en"));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText("The queue cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });
});

describe("the review of a request on an English page", () => {
  it("names the pop-up, its table, its fields and its buttons", async () => {
    await showQueue("en", { requests: [requestFixture()] });

    const dialog = await openReview("en");

    expect(screen.getByRole("dialog", { name: "Review request" })).toBeTruthy();
    expect(textsOf(".admin-proposed-name", dialog)).toEqual(["Name: “Komunitas Baru”"]);
    expect(textsOf("th", dialog)).toEqual(["Type", "File name", "Format"]);
    expect(within(dialog).getByText("Documents", { selector: "p, p *" })).toBeTruthy();
    expect(within(dialog).getByText("Reviewer notes")).toBeTruthy();
    expect(within(dialog).getByRole("textbox").getAttribute("placeholder")).toBe(
      "Notes for the institution owner...",
    );
    for (const name of ["Go back", "Reject", "Approve"]) {
      expect(within(dialog).getByRole("button", { name })).toBeTruthy();
    }
  });

  it.each([
    ["personal", "Personal"],
    ["company", "Company"],
    ["foundation", "Foundation"],
    ["university", "University"],
    ["campus_organization", "Campus organization"],
  ])("names the institution type %s", async (type, name) => {
    detailAnswer = () => json({ submission: detailOf(type, []) });
    await showQueue("en", { requests: [requestFixture()] });

    const dialog = await openReview("en");

    expect(dialog.querySelector(".muted-copy")?.textContent).toContain(`→ ${name}`);
  });

  it.each([
    ["ktp", "KTP (identity card)"],
    ["npwp", "NPWP (taxpayer number)"],
    ["nib", "NIB (business identification number)"],
    ["akta_pendirian", "Deed of establishment"],
    ["sk_kemenkumham", "SK Kemenkumham"],
    ["sk_pendirian", "SK pendirian (decree of establishment)"],
    ["surat_keterangan_organisasi", "Organization reference letter"],
    ["ktm", "KTM (student card)"],
  ])("names the document %s", async (type, name) => {
    detailAnswer = () => json({ submission: detailOf("company", [type]) });
    await showQueue("en", { requests: [requestFixture()] });

    const dialog = await openReview("en");

    expect(within(dialog).getByText(name)).toBeTruthy();
  });

  it.each([
    [
      "Approve",
      { trustedSubmitter: true },
      "Approved. This institution now has the checkmark and its sender is trusted.",
    ],
    ["Approve", {}, "Approved. This institution now has the checkmark."],
    ["Reject", {}, "Request rejected. It has left the queue."],
  ])("confirms %s %o", async (button, answer, message) => {
    decisionAnswer = () => json(answer);
    await showQueue("en", { requests: [requestFixture()] });
    const dialog = await openReview("en");

    pressIn(dialog, button);

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it.each([
    ["Approve", () => json({}, 500), "Could not approve the request. Try again."],
    ["Reject", () => json({}, 500), "Could not reject the request. Try again."],
    [
      "Approve",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Something went wrong while processing the decision.",
    ],
  ])("says so when %s fails", async (button, answer, message) => {
    decisionAnswer = answer;
    await showQueue("en", { requests: [requestFixture()] });
    const dialog = await openReview("en");

    pressIn(dialog, button);

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the request details."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Something went wrong while loading the details.",
    ],
  ])("says so after %s of the details", async (_name, answer, message) => {
    detailAnswer = answer;
    await showQueue("en", { requests: [requestFixture()] });

    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(await screen.findByText(message)).toBeTruthy();
  });
});

describe("the decision pop-ups on an English page", () => {
  it.each([
    [
      "the name check",
      "Komunitas A",
      "Name is correct",
      "Is the name correct?",
      "The checkmark stays, and the paid competitions of this institution can go live.",
      "Name is correct",
      "Name marked as correct.",
      false,
    ],
    [
      "the running proof",
      "Komunitas B",
      "Name is correct",
      "Is the name correct?",
      "The checkmark stays, and the paid competitions of this institution can go live.",
      "Name is correct",
      "Name marked as correct.",
      true,
    ],
    [
      "the proof request",
      "Komunitas A",
      "Ask for name proof",
      "Ask for name proof?",
      "The owner has 28 days to send a name proof through documents. Without proof, the checkmark is lost on day 29.",
      "Ask for name proof",
      "Name proof requested. The deadline is 28 days from now.",
      true,
    ],
    [
      "the removal",
      "Komunitas A",
      "Remove checkmark",
      "Remove the checkmark from Komunitas A?",
      "This institution loses the checkmark and can only get it back through documents.",
      "Remove checkmark",
      "Checkmark removed.",
      true,
    ],
  ])(
    "asks and confirms %s",
    async (_name, card, opener, title, sentence, confirm, success, needsReason) => {
      await showQueue("en", {
        nameChecks: [nameCheckFixture()],
        runningProofs: [proofFixture()],
      });

      const dialog = openFrom(card, opener);

      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      expect(within(dialog).getByText(sentence)).toBeTruthy();
      expect(within(dialog).getByText("Reason")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
      if (needsReason) {
        pressIn(dialog, confirm);
        expect(await within(dialog).findByText("A reason is required.")).toBeTruthy();
      }
      typeReason(dialog);
      pressIn(dialog, confirm);

      expect(await screen.findByText(success)).toBeTruthy();
    },
  );

  it.each([
    ["Name is correct", "Could not mark the name as correct. Try again."],
    ["Ask for name proof", "Could not ask for the name proof. Try again."],
    ["Remove checkmark", "Could not remove the checkmark. Try again."],
  ])("says that %s failed or did not reach the server", async (button, fallback) => {
    decisionAnswer = () => json({}, 500);
    await showQueue("en", { nameChecks: [nameCheckFixture()] });
    const dialog = openFrom("Komunitas A", button);
    typeReason(dialog);

    pressIn(dialog, button);
    await waitFor(() => expect(failureOf(dialog)).toBe(fallback));
    decisionAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    pressIn(dialog, button);

    await waitFor(() =>
      expect(failureOf(dialog)).toBe("Could not send the request because of a connection problem."),
    );
  });
});

const readCount = () => vi.mocked(fetch).mock.calls.length;

const heldAnswerOf = (answer: () => Response | Promise<Response>) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const give = async () => {
    await held;
    return answer();
  };
  return { give, release: () => release() };
};

describe("a change of the language on the queue of checkmarks", () => {
  it("reads nothing again, keeps the review open and shows the new language", async () => {
    const view = await showQueue("en", { requests: [requestFixture()] });
    const dialog = await openReview("en");
    const readsBefore = readCount();

    view.rerender(queueIn("id"));

    expect(readCount()).toBe(readsBefore);
    expect(within(dialog).getByText("Catatan reviewer")).toBeTruthy();
    expect(screen.getByText("Permintaan centang")).toBeTruthy();
  });

  it.each([
    ["a refused read", () => json({}, 500), "Gagal memuat antrean verifikasi."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Terjadi kesalahan.",
    ],
  ])("says %s of the queue in the language of that moment", async (_name, answer, message) => {
    const held = heldAnswerOf(answer);
    queueAnswer = held.give;
    const view = render(queueIn("en"));

    view.rerender(queueIn("id"));
    await act(async () => held.release());

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it.each([
    ["a refused read", () => json({}, 500), "Gagal memuat detail pengajuan."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Terjadi kesalahan saat memuat detail.",
    ],
  ])("says %s of the details in the language of that moment", async (_name, answer, message) => {
    const held = heldAnswerOf(answer);
    detailAnswer = held.give;
    const view = await showQueue("en", { requests: [requestFixture()] });
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    view.rerender(queueIn("id"));
    await act(async () => held.release());

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("titles the review in the language of the moment the details arrive", async () => {
    const held = heldAnswerOf(() => json({ submission: detailOf("company", []) }));
    detailAnswer = held.give;
    const view = await showQueue("en", { requests: [requestFixture()] });
    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    view.rerender(queueIn("id"));
    await act(async () => held.release());

    expect(await screen.findByRole("dialog", { name: "Tinjau pengajuan" })).toBeTruthy();
  });
});

type Control = "nameOk" | "requireProof" | "revoke" | "review";

const BUTTONS: Record<Exclude<Control, "review">, Record<AppLanguage, string>> = {
  nameOk: { id: "Nama sesuai", en: "Name is correct" },
  requireProof: { id: "Minta bukti nama", en: "Ask for name proof" },
  revoke: { id: "Cabut centang", en: "Remove checkmark" },
};

const payloadId = "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";
const payloadEn = "The request cannot be processed. Reload the page, then try again.";
const notFoundId = "Institusi tidak ditemukan. Muat ulang halaman lalu coba lagi.";
const notFoundEn = "The institution was not found. Reload the page, then try again.";
const staffClosureId =
  "Centang institusi ini dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.";
const staffClosureEn =
  "The checkmark of this institution was removed or turned down by staff, so the checkmark can only be earned again through documents.";
const automaticClosureId =
  "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.";
const automaticClosureEn =
  "The checkmark of this institution was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time, so the checkmark can only be earned again through documents.";

// code, cause, control, Indonesian, English
const refusals: Array<[string, string | undefined, Control, string, string]> = [
  [
    "operator_actor_conflicted",
    undefined,
    "review",
    "Anda tidak dapat memutuskan verifikasi institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot decide the verification of this institution because your account has requested its verification, been invited to it or been a member of it.",
  ],
  [
    "operator_actor_not_found",
    undefined,
    "revoke",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    undefined,
    "revoke",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    undefined,
    "revoke",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  ["invalid_payload", undefined, "nameOk", payloadId, payloadEn],
  ["verification_invalid_payload", undefined, "revoke", payloadId, payloadEn],
  [
    "verification_reason_required",
    undefined,
    "revoke",
    "Alasan wajib diisi.",
    "A reason is required.",
  ],
  [
    "institution_tick_request_waiting",
    undefined,
    "revoke",
    "Permintaan centang institusi ini masih menunggu. Putuskan permintaan itu di antrean Centang.",
    "A checkmark request of this institution is still waiting. Decide that request in the Checkmark queue.",
  ],
  ["verification_not_found", undefined, "revoke", notFoundId, notFoundEn],
  ["institution_not_found", undefined, "nameOk", notFoundId, notFoundEn],
  [
    "institution_verification_not_applicable",
    undefined,
    "revoke",
    "Institusi personal tidak memiliki verifikasi dokumen untuk ditinjau.",
    "A personal institution has no document verification to review.",
  ],
  [
    "verification_invalid_transition",
    undefined,
    "revoke",
    "Status verifikasi ini tidak dapat diubah ke pilihan tersebut. Muat ulang halaman untuk melihat status terbaru.",
    "This verification status cannot be changed to that choice. Reload the page to see the latest status.",
  ],
  [
    "verification_transition_conflict",
    undefined,
    "requireProof",
    "Status verifikasi sudah berubah. Muat ulang halaman lalu coba lagi.",
    "The verification status has already changed. Reload the page, then try again.",
  ],
  [
    "submission_not_found",
    undefined,
    "review",
    "Pengajuan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "The request was not found. Reload the page, then try again.",
  ],
  [
    "submission_already_reviewed",
    undefined,
    "review",
    "Pengajuan ini sudah ditinjau. Muat ulang halaman untuk melihat hasilnya.",
    "This request has already been reviewed. Reload the page to see the result.",
  ],
  ["institution_tick_closed_needs_documents", "staff", "review", staffClosureId, staffClosureEn],
  [
    "institution_tick_closed_needs_documents",
    "automatic",
    "review",
    automaticClosureId,
    automaticClosureEn,
  ],
  ["institution_tick_path_a_closed", "staff", "review", staffClosureId, staffClosureEn],
  ["institution_tick_path_a_closed", "automatic", "review", automaticClosureId, automaticClosureEn],
  [
    "institution_tick_live_paid_competition",
    undefined,
    "review",
    "Institusi ini punya lomba berbayar yang sedang tayang, jadi centang hanya bisa didapat lagi lewat dokumen agar staf memeriksa namanya.",
    "This institution has a published paid competition, so the checkmark can only be earned again through documents, so that staff check its name.",
  ],
  [
    "institution_name_proof_needs_documents",
    undefined,
    "review",
    "Selama bukti nama berjalan, nama institusi hanya dapat dibuktikan lewat dokumen. Kirim dokumen sebelum batas waktunya.",
    "While a name proof is running, the name of the institution can only be proven through documents. Send the documents before the deadline.",
  ],
  [
    "institution_name_check_reason_required",
    undefined,
    "nameOk",
    "Tulis alasan menerima nama ini, karena bukti nama sedang berjalan.",
    "Write the reason for accepting this name, because a name proof is running.",
  ],
  [
    "institution_name_check_not_applicable",
    undefined,
    "nameOk",
    "Institusi ini tidak lagi perlu diperiksa namanya. Muat ulang halaman untuk melihat antrean terbaru.",
    "The name of this institution no longer needs to be checked. Reload the page to see the latest queue.",
  ],
  [
    "institution_name_proof_running",
    undefined,
    "requireProof",
    "Bukti nama institusi ini sudah berjalan. Muat ulang halaman untuk melihat antrean terbaru.",
    "The name proof of this institution is already running. Reload the page to see the latest queue.",
  ],
  [
    "institution_name_check_reason_invalid",
    undefined,
    "requireProof",
    "Isi alasan, maksimal 1000 karakter.",
    "Enter a reason, up to 1,000 characters.",
  ],
  [
    "a_code_with_no_sentence",
    undefined,
    "revoke",
    "Centang gagal dicabut. Coba lagi.",
    "Could not remove the checkmark. Try again.",
  ],
  // A sentence any route can send reads in the language of the page.
  [
    "rate_limited",
    undefined,
    "revoke",
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    "Too many requests. Try again in a few minutes.",
  ],
  [
    "unauthenticated",
    undefined,
    "revoke",
    "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
    "Your session has ended. Sign in again, then try again.",
  ],
  [
    "account_suspended",
    undefined,
    "revoke",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "account_state_unavailable",
    undefined,
    "revoke",
    "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
    "The status of your account cannot be checked yet. Try again in a moment.",
  ],
  [
    "forbidden",
    undefined,
    "revoke",
    "Anda tidak punya akses untuk tindakan ini.",
    "You do not have access to this action.",
  ],
  [
    "mfa_enrolment_required",
    undefined,
    "revoke",
    "Aktifkan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Turn on two-step verification first to continue.",
  ],
  [
    "mfa_challenge_required",
    undefined,
    "revoke",
    "Selesaikan verifikasi dua langkah terlebih dahulu untuk melanjutkan.",
    "Complete two-step verification first to continue.",
  ],
];

const expectRefusal = async (control: Control, language: AppLanguage, sentence: string) => {
  await showQueue(language, { requests: [requestFixture()], nameChecks: [nameCheckFixture()] });
  if (control === "review") {
    const dialog = await openReview(language);
    pressIn(dialog, language === "en" ? "Approve" : "Setujui");
    expect(await screen.findByText(sentence)).toBeTruthy();
    return;
  }
  const button = BUTTONS[control][language];
  const dialog = openFrom("Komunitas A", button);
  typeReason(dialog);
  pressIn(dialog, button);
  await waitFor(() => expect(failureOf(dialog)).toBe(sentence));
};

describe("every refusal in both languages", () => {
  const named = refusals.map(
    ([code, cause, control, indonesian, english]) =>
      [
        cause === undefined ? code : `${code} by ${cause}`,
        code,
        cause,
        control,
        indonesian,
        english,
      ] as const,
  );

  it.each(named)(
    "says the refusal %s",
    async (_name, code, cause, control, indonesian, english) => {
      const details = cause === undefined ? undefined : { cause };
      decisionAnswer = () => json({ error: { code, details } }, 409);

      await expectRefusal(control, "id", indonesian);
      cleanup();
      await expectRefusal(control, "en", english);
    },
  );
});

describe("what a deletion wrote, on the queue of checkmarks", () => {
  const showDeletedCards = (language: AppLanguage) =>
    showQueue(language, {
      requests: [
        requestFixture({
          institutionDisplayName: "Institusi dihapus",
          instagramUrl: "[dihapus]",
        }),
      ],
      nameChecks: [nameCheckFixture({ institutionDisplayName: "Institusi dihapus" })],
      runningProofs: [proofFixture({ institutionDisplayName: "Institusi dihapus" })],
    });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("heads the three cards by the shown name in %s", async (language, name) => {
    await showDeletedCards(language);

    expect(screen.getAllByRole("heading", { level: 2, name })).toHaveLength(3);
  });

  it.each([
    ["id", "[dihapus]"],
    ["en", "[deleted]"],
  ] as const)("shows the replaced Instagram address in %s", async (language, replacedText) => {
    await showDeletedCards(language);

    expect(screen.getByText(replacedText).getAttribute("title")).toBe(replacedText);
  });

  it.each([
    ["id", "Buka profil Instagram Institusi dihapus", "Salin tautan halaman Institusi dihapus"],
    [
      "en",
      "Open the Instagram profile of Deleted institution",
      "Copy the page link of Deleted institution",
    ],
  ] as const)(
    "names the institution on the Instagram controls in %s",
    async (language, openName, copyName) => {
      await showDeletedCards(language);

      expect(screen.getByRole("link", { name: openName }).getAttribute("href")).toBe("[dihapus]");
      expect(screen.getByRole("button", { name: copyName })).toBeTruthy();
    },
  );

  const openDeletedReview = async (language: AppLanguage) => {
    const replacedDocument = {
      id: "doc_1",
      documentType: "[dihapus]",
      r2Key: "doc_1",
      originalFileName: "[dihapus]",
      fileSizeBytes: 10,
      contentType: "[dihapus]",
    };
    const detail = {
      ...detailOf("campus_organization", []),
      institutionDisplayName: "Institusi dihapus",
      documents: [replacedDocument],
    };
    detailAnswer = () => json({ submission: detail });
    await showQueue(language, { requests: [requestFixture()] });
    return openReview(language);
  };

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("names the institution in the review in %s", async (language, name) => {
    const dialog = await openDeletedReview(language);

    expect(dialog.querySelector(".muted-copy strong")?.textContent).toBe(name);
  });

  it.each([
    ["id", "[dihapus]"],
    ["en", "[deleted]"],
  ] as const)("reads the replaced document in the review in %s", async (language, replacedText) => {
    const dialog = await openDeletedReview(language);

    expect(textsOf("tbody td", dialog)).toEqual([replacedText, replacedText, replacedText]);
  });

  it.each([
    ["id", "Cabut centang", "Cabut centang Institusi dihapus?"],
    ["en", "Remove checkmark", "Remove the checkmark from Deleted institution?"],
  ] as const)(
    "names the deleted institution before the checkmark is removed in %s",
    async (language, buttonName, title) => {
      const institutionDisplayName = "Institusi dihapus";
      await showQueue(language, {
        nameChecks: [nameCheckFixture({ institutionDisplayName })],
      });

      fireEvent.click(screen.getByRole("button", { name: buttonName }));

      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
    },
  );
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

// The ids a field is described by that no element of the page has.
const missingDescriptionsOf = (field: HTMLElement): string[] =>
  (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "" && document.getElementById(id) === null);

describe("the note on which language to write in, on the queue of checkmarks", () => {
  it("describes the reviewer notes on an English page", async () => {
    await showQueue("en", { requests: [requestFixture()] });

    const dialog = await openReview("en");

    expect(within(dialog).getByRole("textbox", { description: LANGUAGE_NOTE })).toBeTruthy();
  });

  it("leaves the reviewer notes without it on an Indonesian page", async () => {
    await showQueue("id", { requests: [requestFixture()] });

    const dialog = await openReview("id");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });

  it("describes the reason of a removal, beside its error", async () => {
    await showQueue("en", { nameChecks: [nameCheckFixture()] });
    const dialog = openFrom("Komunitas A", BUTTONS.revoke.en);
    expect(within(dialog).getByRole("textbox", { description: LANGUAGE_NOTE })).toBeTruthy();

    pressIn(dialog, BUTTONS.revoke.en);

    const description = `${LANGUAGE_NOTE} A reason is required.`;
    expect(await within(dialog).findByRole("textbox", { description })).toBeTruthy();
  });

  it("describes the reason of a name proof request, beside its error and count", async () => {
    await showQueue("en", { nameChecks: [nameCheckFixture()] });
    const dialog = openFrom("Komunitas A", BUTTONS.requireProof.en);
    const counted = `${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description: counted })).toBeTruthy();

    pressIn(dialog, BUTTONS.requireProof.en);

    const description = `${LANGUAGE_NOTE} A reason is required. 0 / 1000`;
    expect(await within(dialog).findByRole("textbox", { description })).toBeTruthy();
  });

  it("leaves the reason of a removal without it on an Indonesian page", async () => {
    await showQueue("id", { nameChecks: [nameCheckFixture()] });

    const dialog = openFrom("Komunitas A", BUTTONS.revoke.id);

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });

  it("leaves the reason of a name proof request without it on an Indonesian page", async () => {
    await showQueue("id", { nameChecks: [nameCheckFixture()] });

    const dialog = openFrom("Komunitas A", BUTTONS.requireProof.id);

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });

  it.each([
    ["a name check", "Komunitas A"],
    ["a running proof", "Komunitas B"],
  ])("is not on the pop-up that says the name of %s is correct", async (_name, card) => {
    await showQueue("en", {
      nameChecks: [nameCheckFixture()],
      runningProofs: [proofFixture()],
    });

    const dialog = openFrom(card, BUTTONS.nameOk.en);

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });
});
