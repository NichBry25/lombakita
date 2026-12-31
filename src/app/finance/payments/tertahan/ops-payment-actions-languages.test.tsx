// @vitest-environment jsdom
//
// Payments on hold in English: the page, its search, its two lists and the pop-up that voids a
// proof, inside the real language provider and the real pop-up provider. fetch is the only stub of
// the parts that run in the browser.

import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { PAYMENT_HOLD_WORDS } from "@/lib/language/words/payment-hold-words";
import { readRequestLanguage } from "@/server/language/request-language";

const mocks = vi.hoisted(() => ({
  loadBlocked: vi.fn(),
  loadBarred: vi.fn(),
  countBlocked: vi.fn(),
  countBarred: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  redirect: vi.fn(),
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: "ops-1" } }),
}));
vi.mock("@/server/finance/ops-payment-review", () => ({
  OPS_LIST_PAGE_SIZE: 20,
  loadOpsBlockedCompetitions: mocks.loadBlocked,
  loadOpsBarredProofs: mocks.loadBarred,
  countOpsBlockedCompetitions: mocks.countBlocked,
  countOpsBarredProofs: mocks.countBarred,
}));

import {
  OpsPaymentActions,
  type OpsBarredProofView,
  type OpsCompetitionView,
  type OpsProofView,
} from "./ops-payment-actions";
import { OpsPaymentSearch } from "./ops-payment-search";
import FinanceHeldPaymentsPage, { generateMetadata } from "./page";

const PATH = "/finance/payments/tertahan";

const proofOf = (overrides: Partial<OpsProofView> = {}): OpsProofView => ({
  proofId: "proof_1",
  status: "pending_review",
  submittedAt: "2026-11-01T00:00:00.000Z",
  attempt: 0,
  owedAmount: 150_000,
  currency: "IDR",
  dueAt: null,
  payerDisplayName: "Dewi Lestari",
  sentByDisplayName: "Dewi Lestari",
  voidable: true,
  ...overrides,
});

const competitionOf = (overrides: Partial<OpsCompetitionView> = {}): OpsCompetitionView => ({
  competitionId: "comp_1",
  title: "Lomba Robotik",
  institutionName: "Universitas Contoh",
  institutionSlug: "universitas-contoh",
  slug: "lomba-robotik",
  status: "published",
  proofs: [proofOf()],
  ...overrides,
});

const barredOf = (overrides: Partial<OpsBarredProofView> = {}): OpsBarredProofView => ({
  proofId: "proof_2",
  submittedAt: "2026-11-02T00:00:00.000Z",
  attempt: 1,
  rejectionReason: "Nominal salah",
  owedAmount: 150_000,
  currency: "IDR",
  dueAt: "2026-11-09T00:00:00.000Z",
  payerDisplayName: "Budi Hartono",
  sentByDisplayName: "Budi Hartono",
  competitionTitle: "Lomba Robotik",
  institutionName: "Universitas Contoh",
  institutionSlug: "universitas-contoh",
  ...overrides,
});

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const actionsIn = (
  language: AppLanguage,
  props: {
    competitions?: OpsCompetitionView[];
    barredProofs?: OpsBarredProofView[];
    searchedFor?: string;
  },
) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <OpsPaymentActions
        competitions={props.competitions ?? []}
        barredProofs={props.barredProofs ?? []}
        searchedFor={props.searchedFor ?? null}
        clearSearchHref={PATH}
      />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const textsOf = (container: HTMLElement, selector: string): string[] =>
  [...container.querySelectorAll(selector)].map((element) => element.textContent ?? "");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  mocks.loadBlocked.mockResolvedValue([]);
  mocks.loadBarred.mockResolvedValue([]);
  mocks.countBlocked.mockResolvedValue({ competitions: 0, proofs: 0 });
  mocks.countBarred.mockResolvedValue(0);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the lists of payments on hold on an English page", () => {
  it("says that nothing is on hold", () => {
    render(actionsIn("en", {}));

    expect(screen.getByText("No competitions on hold")).toBeTruthy();
    expect(screen.getByText("Payments that need a review appear here.")).toBeTruthy();
  });

  it("says that a search found nothing", () => {
    render(actionsIn("en", { searchedFor: "rina" }));

    expect(screen.getByText("No matching competitions on hold")).toBeTruthy();
    expect(screen.getByText("No competitions on hold for “rina”.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe(PATH);
  });

  it("draws a proof that can be voided", () => {
    const { container } = render(actionsIn("en", { competitions: [competitionOf()] }));

    expect(screen.getByText("Published")).toBeTruthy();
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Void the proof of transfer" })).toBeTruthy();
    expect(textsOf(container, ".queue-card-meta")).toEqual(["IDR\u00a0150,000"]);
    expect(textsOf(container, "dt")).toEqual(["Sent by", "Sent"]);
  });

  it("folds and opens a competition by its English name", () => {
    render(actionsIn("en", { competitions: [competitionOf({ status: "draft" })] }));
    expect(screen.getByText("Not published")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide the proofs of Lomba Robotik" }));

    expect(screen.getByRole("button", { name: "Show the proofs of Lomba Robotik" })).toBeTruthy();
  });

  it("says why a verified proof cannot be voided", () => {
    render(
      actionsIn("en", {
        competitions: [
          competitionOf({ proofs: [proofOf({ status: "verified", voidable: false })] }),
        ],
      }),
    );

    expect(screen.getByText("Verified")).toBeTruthy();
    expect(
      screen.getByText(
        "Already verified by the organizer. This proof can no longer be voided. A correction of a verified payment is handled separately.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Void the proof of transfer" })).toBeNull();
  });

  it("draws the participant who cannot send again", () => {
    const { container } = render(actionsIn("en", { barredProofs: [barredOf()] }));

    expect(
      screen.getByRole("heading", { name: "Participants who cannot send again" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The organizer rejected these proofs of transfer and does not allow a new one. Only Lombakita staff can reopen that chance, as long as the registration has not been canceled.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Organizer's reason: Nominal salah.")).toBeTruthy();
    expect(textsOf(container, ".queue-card-meta")).toEqual([
      "Universitas Contoh (universitas-contoh) · IDR\u00a0150,000 · Attempt 2 · Lomba Robotik",
    ]);
    expect(textsOf(container, "dt")).toEqual(["Sent by", "Sent", "Deadline"]);
  });
});

const openPendingVoid = (language: AppLanguage) => {
  const view = render(actionsIn(language, { competitions: [competitionOf()] }));
  fireEvent.click(
    screen.getByRole("button", { name: PAYMENT_HOLD_WORDS[language].voiding.button }),
  );
  return view;
};

const openBarredVoid = (language: AppLanguage) => {
  render(actionsIn(language, { barredProofs: [barredOf()] }));
  fireEvent.click(
    screen.getByRole("button", { name: PAYMENT_HOLD_WORDS[language].voiding.button }),
  );
};

const openDialog = () => screen.getByRole("dialog");

const dialogButtonTexts = () =>
  [...openDialog().querySelectorAll("button")]
    .map((button) => button.textContent)
    .filter((text) => text !== "");

const submitVoid = (language: AppLanguage, reason: string) => {
  const dialog = openDialog();
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: reason } });
  const buttons = [...dialog.querySelectorAll("button")];
  const main = buttons.find(
    (button) => button.textContent === PAYMENT_HOLD_WORDS[language].voiding.button,
  );
  fireEvent.click(main as HTMLElement);
};

describe("the pop-up that voids a proof on an English page", () => {
  it("states what voiding a waiting proof does", () => {
    openPendingVoid("en");

    const dialog = openDialog();
    expect(within(dialog).getByRole("heading").textContent).toBe("Void the proof of transfer?");
    expect(dialog.textContent).toContain("Dewi Lestari · IDR\u00a0150,000 · Lomba Robotik");
    expect(
      within(dialog).getByText(
        "This proof of transfer is voided without any decision about the money. As long as the registration is still active, the participant has 24 hours to send a new proof at the same fee, and no later than the start of the event. While the competition is frozen, no proof can be sent and the payment deadline does not run. If no new proof has been sent by the payment deadline, the registration is canceled automatically within about an hour, even if the participant has paid. If the event has already started, the participant has no time left to send a new proof. No financial record is written. This proof no longer keeps the organizer from unpublishing the competition.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByPlaceholderText(
        "Example: the proof of transfer belongs to another participant and was uploaded to the wrong registration.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: /Reason/ })).toBeTruthy();
    expect(dialogButtonTexts()).toEqual(["Go back", "Void the proof of transfer"]);
  });

  it("states what voiding a barred proof does", () => {
    openBarredVoid("en");

    const dialog = openDialog();
    expect(within(dialog).getByRole("heading").textContent).toBe("Void the proof of transfer?");
    expect(dialog.textContent).toContain("Budi Hartono · IDR\u00a0150,000 · Lomba Robotik");
    expect(
      within(dialog).getByText(
        "The organizer rejected this proof and does not allow a new one, so the participant cannot do anything. Once this proof is voided, the participant has 24 hours to send a new one at the same fee, and no later than the start of the event, as long as the registration is still active. While the competition is frozen, no proof can be sent and the payment deadline does not run. If no new proof has been sent by the payment deadline, the registration is canceled automatically within about an hour, even if the participant has paid. If the event has already started, the participant has no time left to send a new proof. No financial record is written and no decision is made about the money.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByPlaceholderText(
        "Example: the participant contacted support with a valid proof of transfer.",
      ),
    ).toBeTruthy();
    expect(dialogButtonTexts()).toEqual(["Go back", "Void the proof of transfer"]);
  });

  it("asks for the missing reason and sends nothing", () => {
    openPendingVoid("en");

    submitVoid("en", "   ");

    expect(screen.getByText("A reason is required.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says that the proof is voided", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));
    openPendingVoid("en");

    submitVoid("en", "Salah unggah");

    expect(await screen.findByText("Proof of transfer voided.")).toBeTruthy();
  });

  it("says that the connection broke", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    openPendingVoid("en");

    submitVoid("en", "Salah unggah");

    expect(
      await screen.findByText("Could not save the action because of a connection problem."),
    ).toBeTruthy();
  });
});

const REFUSALS: [string, string, string][] = [
  ["ops_reason_required", "Alasan wajib diisi.", "A reason is required."],
  [
    "manual_proof_not_voidable",
    "Bukti transfer ini tidak dapat dibatalkan lagi. Muat ulang halaman untuk melihat status terbaru.",
    "This proof of transfer can no longer be voided. Reload the page to see the latest status.",
  ],
  [
    "payment_proof_own_place",
    "Anda tidak dapat membatalkan bukti transfer untuk pendaftaran Anda sendiri. Minta staf Lombakita lain untuk melakukannya.",
    "You cannot void this proof of transfer because you are part of this registration or sent a proof for it. Ask another Lombakita staff member to do it.",
  ],
  [
    "operator_actor_is_target",
    "Anda tidak dapat menangani pembayaran yang Anda lakukan sendiri.",
    "You cannot handle a payment that you made yourself.",
  ],
  [
    "operator_actor_conflicted",
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.",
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
];

describe("every refusal in both languages", () => {
  const driveInBothLanguages = async (code: string, indonesian: string, english: string) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code, message: "server prose" } }), { status: 409 }),
      );
      openPendingVoid(language);
      submitVoid(language, "Salah unggah");
      expect(await within(openDialog()).findByText(sentence)).toBeTruthy();
      cleanup();
    }
  };

  it("covers every code that has a sentence", () => {
    expect(REFUSALS.map(([code]) => code).sort()).toEqual(
      Object.keys(PAYMENT_HOLD_WORDS.id.voiding.refusals).sort(),
    );
  });

  it.each(REFUSALS)("%s", async (code, indonesian, english) => {
    await driveInBothLanguages(code, indonesian, english);
  });

  it("a code without a sentence", async () => {
    await driveInBothLanguages(
      "unlisted_code",
      "Bukti transfer gagal dibatalkan. Coba lagi.",
      "Could not void the proof of transfer. Try again.",
    );
  });
});

const suggestionsAnswer = () =>
  new Response(
    JSON.stringify({
      suggestions: [
        { kind: "Lomba", label: "Lomba Robotik", detail: "Universitas Contoh" },
        { kind: "Peserta", label: "Robby", detail: "Lomba Robotik" },
      ],
    }),
  );

const searchIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <OpsPaymentSearch query="" chosenRows={[]} />
  </LanguageProvider>
);

const optionTexts = () =>
  screen.getAllByRole("option").map((option) => option.firstElementChild?.textContent);

describe("the search of payments on hold", () => {
  const typeSearch = () => {
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "rob" } });
  };

  it("is named in English and tags each suggestion in English", async () => {
    fetchMock.mockImplementation(async () => suggestionsAnswer());
    render(searchIn("en"));
    const field = screen.getByRole("combobox", { name: "Search payments on hold" });
    expect(field.getAttribute("placeholder")).toBe("Competition, institution or participant name");

    typeSearch();

    await waitFor(() => expect(optionTexts()).toEqual(["Competition", "Participant"]));
  });

  it("keeps the open list through a change of the language and reads nothing again", async () => {
    fetchMock.mockImplementation(async () => suggestionsAnswer());
    const view = render(searchIn("id"));
    typeSearch();
    await waitFor(() => expect(optionTexts()).toEqual(["Lomba", "Peserta"]));

    view.rerender(searchIn("en"));

    expect(optionTexts()).toEqual(["Competition", "Participant"]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

const drawn = (page: ReactElement): string =>
  renderToStaticMarkup(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );

const drawnPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  const page = await FinanceHeldPaymentsPage({ searchParams: Promise.resolve(searchParams) });
  return drawn(page);
};

describe("the page of payments on hold in English", () => {
  it("counts one proof and one blocked participant in the singular", async () => {
    mocks.countBlocked.mockResolvedValue({ competitions: 1, proofs: 1 });
    mocks.countBarred.mockResolvedValue(1);

    const markup = await drawnPage({ q: "rina" });

    expect(markup).toContain('<h1>Payments on <span class="page-heading-last-word">hold<span');
    expect(markup).toContain(">1 proof of transfer</span>");
    expect(markup).toContain(">1 blocked participant</span>");
    expect(markup).toContain("1 competition on hold and 1 blocked participant for “rina”");
    expect(markup).toContain("Show all");
  });

  it("counts several in the plural and names the paging of both lists", async () => {
    mocks.loadBlocked.mockResolvedValue([competitionOf({ proofs: [] })]);
    mocks.countBlocked.mockResolvedValue({ competitions: 30, proofs: 31 });
    mocks.countBarred.mockResolvedValue(25);

    const markup = await drawnPage({ q: "rina" });

    expect(markup).toContain(">31 proofs of transfer</span>");
    expect(markup).toContain(">25 blocked participants</span>");
    expect(markup).toContain("30 competitions on hold and 25 blocked participants for “rina”");
    expect(markup).toContain('aria-label="Pages of competitions on hold"');
  });

  it("names the paging of the blocked participants", async () => {
    mocks.loadBarred.mockResolvedValue([
      { ...barredOf(), submittedAt: new Date("2026-11-02T00:00:00.000Z"), dueAt: null },
    ]);
    mocks.countBarred.mockResolvedValue(25);

    const markup = await drawnPage();

    expect(markup).toContain('aria-label="Pages of blocked participants"');
  });

  it("names the browser tab in the language of the request", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");

    await expect(generateMetadata()).resolves.toEqual({
      title: "Payments on hold",
      description:
        "Void the proofs of transfer that hold a competition or stop a participant from sending again.",
    });
  });
});

describe("a refusal that any route can send, on a voided proof", () => {
  it.each([
    ["id", "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi."],
    ["en", "Your session has ended. Sign in again, then try again."],
  ] as const)("is said in %s", async (language, sentence) => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "unauthenticated" } }), { status: 401 }),
    );
    openPendingVoid(language);

    submitVoid(language, "Salah unggah");

    expect(await within(openDialog()).findByText(sentence)).toBeTruthy();
  });
});

describe("a deleted institution on the payments on hold", () => {
  const institutionName = "Institusi dihapus";

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is named over its group in %s", (language, shownName) => {
    render(actionsIn(language, { competitions: [competitionOf({ institutionName })] }));

    expect(screen.getByText(shownName)).toBeTruthy();
  });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is named on a barred proof in %s", (language, shownName) => {
    render(actionsIn(language, { barredProofs: [barredOf({ institutionName })] }));

    expect(screen.getByText(new RegExp(`^${shownName} \\(universitas-contoh\\) · `))).toBeTruthy();
  });
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

describe("the note on which language to write in, on the voiding of a proof", () => {
  it.each([
    ["a waiting proof", openPendingVoid],
    ["a barred proof", openBarredVoid],
  ])("describes the reason of voiding %s on an English page", (_name, openVoid) => {
    openVoid("en");

    const dialog = openDialog();

    expect(within(dialog).getByRole("textbox", { description: LANGUAGE_NOTE })).toBeTruthy();
  });

  it.each([
    ["a waiting proof", openPendingVoid],
    ["a barred proof", openBarredVoid],
  ])("leaves the reason of voiding %s without it in Indonesian", (_name, openVoid) => {
    openVoid("id");

    const dialog = openDialog();

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
  });

  it("keeps the note beside the error of a missing reason", () => {
    openPendingVoid("en");

    submitVoid("en", "   ");

    const description = `${LANGUAGE_NOTE} A reason is required.`;
    expect(screen.getByRole("textbox", { description })).toBeTruthy();
  });
});
