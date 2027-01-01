// @vitest-environment jsdom

// The staff Laporan queue on an English page, inside the real language provider and the real
// pop-up provider. fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  ReportQueue,
  type ReportQueueFrozen,
  type ReportQueueGroup,
  type ReportQueueItems,
  type ReportQueueReport,
  type ReportQueueSection,
} from "./report-queue";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const QUEUE_URL = "/api/platform-ops/reports";
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const daysAgo = (days: number): string => new Date(Date.now() - days * DAY - HOUR).toISOString();
const daysAhead = (days: number): string => new Date(Date.now() + days * DAY + HOUR).toISOString();

const report = (overrides: Partial<ReportQueueReport> = {}): ReportQueueReport => ({
  id: "rep_1",
  reason: "penipuan",
  note: "Catatan pelapor",
  reporterEmail: "rina@example.test",
  status: "open",
  createdAt: "2027-01-04T03:00:00.000Z",
  ...overrides,
});

const groupFixture = (overrides: Partial<ReportQueueGroup> = {}): ReportQueueGroup => ({
  competitionId: "comp_a",
  title: "Lomba Esai",
  competitionSlug: "lomba-esai",
  channel: "hosted",
  claimedAt: null,
  institutionId: "inst_1",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  competitionState: "live",
  isPubliclyVisible: true,
  oldestOpenAt: daysAgo(2),
  overdue: false,
  viewerConflicted: false,
  contacts: [],
  reports: [report()],
  ...overrides,
});

const frozenFixture = (overrides: Partial<ReportQueueFrozen> = {}): ReportQueueFrozen => ({
  competitionId: "comp_b",
  title: "Lomba Puisi",
  institutionId: "inst_1",
  institutionSlug: "komunitas-pena",
  institutionDisplayName: "Komunitas Pena",
  frozenAt: daysAgo(1),
  decisionDueAt: daysAhead(3),
  overdue: false,
  frozenReason: "Catatan yang diketik staf",
  transferInFlight: false,
  nameCheckPending: false,
  workspaceSuspended: false,
  frozenWithFraudOf: null,
  frozenWithSuspension: false,
  frozenAutomatically: false,
  viewerConflicted: false,
  contacts: [],
  reports: [report({ id: "rep_3", reason: "informasi_palsu" })],
  ...overrides,
});

const CONTACT = {
  id: "contact_1",
  name: "Budi Santoso",
  phone: "6281234567890",
  roleLabel: "Ketua panitia",
};

const sent: { url: string; method: string }[] = [];
let queue: ReportQueueItems = { groups: [], frozen: [] };
let queueAnswer: () => Response | Promise<Response>;
let decisionAnswer: () => Response | Promise<Response>;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  sent.push({ url, method });
  return method === "GET" ? queueAnswer() : decisionAnswer();
});

const resetAnswers = () => {
  cleanup();
  sent.length = 0;
  queue = { groups: [], frozen: [] };
  queueAnswer = () => json({ reportQueue: queue, total: 1 });
  decisionAnswer = () => json({});
};

resetAnswers();
afterEach(resetAnswers);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const queueIn = (language: AppLanguage, section?: ReportQueueSection) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <ReportQueue section={section} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const HEADING = { en: "New reports", id: "Laporan baru" } as const;

const showQueue = async (language: AppLanguage, items: Partial<ReportQueueItems>) => {
  queue = { groups: [], frozen: [], ...items };
  const view = render(queueIn(language));
  await screen.findByRole("heading", { level: 2, name: HEADING[language] });
  return view;
};

const textsOf = (selector: string, root: ParentNode = document): (string | null)[] =>
  Array.from(root.querySelectorAll(selector)).map((element) => element.textContent);

const cardOf = (title: string): HTMLElement =>
  screen.getByRole("heading", { name: title }).closest("li") as HTMLElement;

const toastsOf = (type: "error" | "success"): (string | null)[] =>
  textsOf(`[data-toast-type="${type}"] .toast-message`);

const toastOfType = (type: "error" | "success", message: string) =>
  screen.getByText(message).closest(`[data-toast-type="${type}"]`);

type ControlName = "close" | "freeze" | "takedown" | "lift" | "fraud";

const CONTROLS: Record<
  ControlName,
  {
    items: () => Partial<ReportQueueItems>;
    card: Record<AppLanguage, string>;
    title: string;
    cardButton: Record<AppLanguage, string>;
    primary: Record<AppLanguage, string>;
    dismiss: string;
    sentence: string;
    done: string;
    fallback: Record<AppLanguage, string>;
    needsGuideline: boolean;
    needsNote: boolean;
  }
> = {
  close: {
    items: () => ({ groups: [groupFixture()] }),
    card: { en: "Lomba Esai", id: "Lomba Esai" },
    title: "Close this report?",
    cardButton: { en: "Close report", id: "Tutup laporan" },
    primary: { en: "Close report", id: "Tutup laporan" },
    dismiss: "Go back",
    sentence: "The reports you see are closed without action. New reports stay open.",
    done: "Report closed.",
    fallback: {
      en: "Could not close the report. Try again.",
      id: "Laporan gagal ditutup. Coba lagi.",
    },
    needsGuideline: false,
    needsNote: true,
  },
  freeze: {
    items: () => ({ groups: [groupFixture()] }),
    card: { en: "Lomba Esai", id: "Lomba Esai" },
    title: "Freeze this competition?",
    cardButton: { en: "Freeze", id: "Bekukan" },
    primary: { en: "Freeze", id: "Bekukan" },
    dismiss: "Go back",
    sentence:
      "The competition leaves the lists and the search. New registrations and new proofs of transfer are rejected. The organizer can only view the data and verify or reject proofs of transfer. Participants and the organizer are notified.",
    done: "Competition frozen.",
    fallback: {
      en: "Could not freeze the competition. Try again.",
      id: "Lomba gagal dibekukan. Coba lagi.",
    },
    needsGuideline: true,
    needsNote: true,
  },
  takedown: {
    items: () => ({ groups: [groupFixture({ channel: "staff_repost" })] }),
    card: { en: "Lomba Esai", id: "Lomba Esai" },
    title: "Take down this repost?",
    cardButton: { en: "Take down repost", id: "Turunkan repost" },
    primary: { en: "Take down repost", id: "Turunkan repost" },
    dismiss: "Go back",
    sentence:
      "The repost leaves the lists, its page and the search. All of its contacts are deleted and all reports that are still open are marked as handled.",
    done: "Repost taken down.",
    fallback: {
      en: "Could not take down the repost. Try again.",
      id: "Repost gagal diturunkan. Coba lagi.",
    },
    needsGuideline: false,
    needsNote: true,
  },
  lift: {
    items: () => ({ frozen: [frozenFixture()] }),
    card: { en: "Lomba Puisi", id: "Lomba Puisi" },
    title: "Lift the freeze?",
    cardButton: { en: "Lift freeze", id: "Cabut pembekuan" },
    primary: { en: "Lift freeze", id: "Cabut pembekuan" },
    dismiss: "Go back",
    sentence:
      "The competition is shown again, unless it is waiting for the organizer to update the schedule. Participants and the organizer are notified.",
    done: "Freeze lifted.",
    fallback: {
      en: "Could not lift the freeze. Try again.",
      id: "Pembekuan gagal dicabut. Coba lagi.",
    },
    needsGuideline: false,
    needsNote: true,
  },
  fraud: {
    items: () => ({ frozen: [frozenFixture()] }),
    card: { en: "Lomba Puisi", id: "Lomba Puisi" },
    title: "Cancel the competition because of fraud?",
    cardButton: { en: "Cancel because of fraud", id: "Batalkan karena penipuan" },
    primary: { en: "Cancel because of fraud", id: "Batalkan karena penipuan" },
    dismiss: "Go back",
    sentence:
      "All registrations are canceled, all teams are disbanded and the organizing institution is suspended. Proofs of transfer are not changed. Other competitions of this institution that are still running are frozen as well. This cannot be undone.",
    done: "The competition was canceled because of fraud. Its institution is suspended.",
    fallback: {
      en: "Could not cancel the competition. Try again.",
      id: "Lomba gagal dibatalkan. Coba lagi.",
    },
    needsGuideline: true,
    needsNote: true,
  },
};

const GUIDELINE_EN =
  "The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.";

const openControl = (language: AppLanguage, name: ControlName): HTMLElement => {
  const control = CONTROLS[name];
  const card = cardOf(control.card[language]);
  fireEvent.click(within(card).getByRole("button", { name: control.cardButton[language] }));
  return screen.getByRole("dialog");
};

const fillAndSend = (language: AppLanguage, dialog: HTMLElement, name: ControlName) => {
  const control = CONTROLS[name];
  if (control.needsGuideline) {
    fireEvent.click(within(dialog).getByRole("combobox"));
    fireEvent.click(within(dialog).getAllByRole("option")[0]!);
  }
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Alasan uji" } });
  fireEvent.click(within(dialog).getByRole("button", { name: control.primary[language] }));
};

describe("the report queue while it loads or fails, on an English page", () => {
  it("names the loading state", () => {
    queueAnswer = () => new Promise<Response>(() => {});
    render(queueIn("en"));

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading the report queue");
  });

  it.each([
    ["a failed answer", () => json({}, 500), "Could not load the report queue."],
    [
      "a broken connection",
      () => {
        throw new TypeError("network down");
      },
      "Could not load the queue because of a connection problem.",
    ],
  ])("says what went wrong after %s", async (_name, answer, toast) => {
    queueAnswer = answer;
    render(queueIn("en"));

    expect(await screen.findByText("The queue cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    expect(toastsOf("error")).toEqual([toast]);
  });

  it("says what waits when both lists are empty", async () => {
    await showQueue("en", {});

    expect(textsOf("section > h2")).toEqual(["New reports", "Currently frozen"]);
    expect(screen.getAllByText("The queue is empty")).toHaveLength(2);
    expect(screen.getByText("No reports are waiting.")).toBeTruthy();
    expect(screen.getByText("No competitions are frozen.")).toBeTruthy();
  });

  it("names the pages of one list", async () => {
    queueAnswer = () => json({ reportQueue: { groups: [], frozen: [] }, total: 21 });
    render(queueIn("en", "frozen"));

    expect(await screen.findByRole("navigation", { name: "Report queue pages" })).toBeTruthy();
  });
});

describe("the entries of the report queue on an English page", () => {
  it("names everything a new report card shows", async () => {
    await showQueue("en", {
      groups: [
        groupFixture({
          contacts: [CONTACT],
          reports: [report(), report({ id: "rep_2", reason: "lainnya" })],
        }),
      ],
    });

    const card = cardOf("Lomba Esai");
    expect(textsOf(".queue-card-meta", card)).toEqual(["Komunitas Pena · 2 reports"]);
    expect(textsOf("dt", card)).toEqual([
      "Reason",
      "Date",
      "Reporter",
      "Note",
      "Reason",
      "Date",
      "Reporter",
      "Note",
      "Committee contacts",
    ]);
    expect(textsOf(".queue-card-pairs dd", card)).toEqual(
      expect.arrayContaining(["Fraud", "Other", "Catatan pelapor"]),
    );
    expect(within(card).getAllByText("Waiting 2 days").length).toBeGreaterThan(0);
    expect(textsOf("p", card).some((text) => text?.startsWith("Received "))).toBe(true);
    expect(within(card).getByRole("list", { name: "Committee contacts" })).toBeTruthy();
    for (const name of ["Delete contact", "Close report", "Freeze"]) {
      expect(within(card).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(card).getByRole("link", { name: "Lomba Esai" }).getAttribute("href")).toBe(
      "/en/competitions/komunitas-pena/lomba-esai",
    );
  });

  it("counts one report in the singular", async () => {
    await showQueue("en", { groups: [groupFixture()] });

    expect(textsOf(".queue-card-meta", cardOf("Lomba Esai"))).toEqual([
      "Komunitas Pena · 1 report",
    ]);
  });

  it("names the buttons of a repost group and keeps its admin address", async () => {
    await showQueue("en", { groups: [groupFixture({ channel: "staff_repost" })] });

    const card = cardOf("Lomba Esai");
    expect(within(card).getByRole("button", { name: "Take down repost" })).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Edit Lomba Esai" })).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Lomba Esai" }).getAttribute("href")).toBe(
      "/admin/reposts/comp_a",
    );
  });

  it.each([
    ["frozen", "This competition is already frozen."],
    ["cancelled", "This competition has already been canceled."],
    ["unavailable", "This competition is no longer published."],
  ] as const)("says why a %s competition offers no freeze", async (competitionState, line) => {
    await showQueue("en", { groups: [groupFixture({ competitionState })] });

    const card = cardOf("Lomba Esai");
    expect(within(card).getByText(line)).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Freeze" })).toBeNull();
  });

  it("says why a tied viewer can do nothing", async () => {
    await showQueue("en", { groups: [groupFixture({ viewerConflicted: true })] });

    expect(
      within(cardOf("Lomba Esai")).getByText(
        "You cannot handle this report because you are connected to this institution. Ask another staff member.",
      ),
    ).toBeTruthy();
  });

  it("names everything a frozen competition shows, with its deadline", async () => {
    await showQueue("en", {
      frozen: [
        frozenFixture({
          frozenWithFraudOf: { competitionId: "comp_c", title: "Lomba Lain" },
          frozenAutomatically: true,
          transferInFlight: true,
          nameCheckPending: true,
        }),
      ],
    });

    const card = cardOf("Lomba Puisi");
    expect(textsOf(".queue-card-meta", card)).toEqual(["Komunitas Pena · Frozen automatically"]);
    expect(within(card).getByText("Also frozen because of fraud in “Lomba Lain”.")).toBeTruthy();
    expect(textsOf("dt", card)).toEqual(expect.arrayContaining(["Staff note"]));
    expect(within(card).getAllByText("3 days left").length).toBeGreaterThan(0);
    expect(within(card).getAllByText("Name not checked yet").length).toBeGreaterThan(0);
    expect(
      within(card).getByText("At least one proof of transfer is waiting or has been verified."),
    ).toBeTruthy();
    expect(textsOf("li p", card)).toEqual(
      expect.arrayContaining(["Reporter: rina@example.test", "Catatan pelapor"]),
    );
    expect(within(card).getByText("False information")).toBeTruthy();
    expect(textsOf("p.muted-copy", card)).toContain("1 report");
    for (const name of ["Lift freeze", "Cancel because of fraud"]) {
      expect(within(card).getByRole("button", { name })).toBeTruthy();
    }
  });

  it("says a freeze of a suspension was automatic and names no other competition", async () => {
    const frozen = frozenFixture({ frozenWithSuspension: true, frozenAutomatically: true });
    await showQueue("en", { frozen: [frozen] });

    const card = cardOf("Lomba Puisi");
    expect(textsOf(".queue-card-meta", card)).toEqual(["Komunitas Pena · Frozen automatically"]);
    expect(card.textContent).not.toContain("Also frozen because of fraud");
  });

  it("shows a freeze of a suspension with the days it has waited and no decision date", async () => {
    const frozenAt = daysAgo(8);
    await showQueue("en", {
      frozen: [frozenFixture({ frozenAt, decisionDueAt: null, frozenWithSuspension: true })],
    });

    const card = cardOf("Lomba Puisi");
    expect(within(card).getAllByText("Waiting 8 days").length).toBeGreaterThan(0);
    expect(card.querySelector("footer p")?.textContent).toMatch(/^Frozen \d{1,2} \w{3} \d{4}$/);
    expect(card.querySelector("footer time")?.getAttribute("datetime")).toBe(frozenAt);
    expect(card.textContent).not.toContain("decision due");
    expect(card.querySelector(".deadline-bar-track")).toBeNull();
  });

  it("says why a suspended institution offers no lift", async () => {
    await showQueue("en", { frozen: [frozenFixture({ workspaceSuspended: true })] });

    const card = cardOf("Lomba Puisi");
    expect(
      within(card).getByText(
        "This institution is suspended. Restore it in Moderation, or cancel this competition because of fraud.",
      ),
    ).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Lift freeze" })).toBeNull();
  });
});

describe("the actions of the report queue on an English page", () => {
  it.each(Object.keys(CONTROLS) as ControlName[])(
    "shows the %s pop-up and says what happened",
    async (name) => {
      const control = CONTROLS[name];
      await showQueue("en", control.items());

      const dialog = openControl("en", name);

      expect(within(dialog).getByText(control.title)).toBeTruthy();
      expect(within(dialog).getByText(control.sentence)).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: control.dismiss })).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: control.primary.en })).toBeTruthy();

      fillAndSend("en", dialog, name);

      await waitFor(() => expect(toastOfType("success", control.done)).not.toBeNull());
    },
  );

  it("names the fields, the guideline and the field errors", async () => {
    await showQueue("en", { groups: [groupFixture()] });

    const dialog = openControl("en", "freeze");

    expect(
      within(dialog).getByText(
        "This note is sent to the organizer. Do not write the reporter's name or what the report says.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Freeze" }));
    expect(await within(dialog).findByText("Choose the guideline that was broken.")).toBeTruthy();
    expect(within(dialog).getByText("Write a note, up to 1,000 characters.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: /Guideline/ }));
    expect(within(dialog).getByRole("option", { name: GUIDELINE_EN })).toBeTruthy();
    expect(within(dialog).getByLabelText(/^Note/)).toBeTruthy();
  });

  it("says a lifted competition waits for its organizer", async () => {
    await showQueue("en", { frozen: [frozenFixture()] });
    decisionAnswer = () => json({ dateCheckRequired: true });

    fillAndSend("en", openControl("en", "lift"), "lift");

    await waitFor(() =>
      expect(toastsOf("success")).toEqual([
        "Freeze lifted. The competition is waiting for the organizer to update the schedule.",
      ]),
    );
  });

  it("shows the links help and the transfer warning in their pop-ups", async () => {
    await showQueue("en", { groups: [groupFixture({ channel: "staff_repost" })] });
    const takedown = openControl("en", "takedown");
    expect(
      within(takedown).getByText(
        "The links of this repost can be used again right away, unless the repost has been claimed or a takedown request is still waiting.",
      ),
    ).toBeTruthy();

    cleanup();
    await showQueue("en", { frozen: [frozenFixture({ transferInFlight: true })] });
    const fraud = openControl("en", "fraud");
    expect(
      within(fraud).getByText("At least one proof of transfer is waiting or has been verified."),
    ).toBeTruthy();
  });

  it.each(Object.keys(CONTROLS) as ControlName[])(
    "says the connection broke inside the %s pop-up",
    async (name) => {
      await showQueue("en", CONTROLS[name].items());
      decisionAnswer = () => {
        throw new TypeError("network down");
      };
      const dialog = openControl("en", name);

      fillAndSend("en", dialog, name);

      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toContain(
          "Could not send the request because of a connection problem.",
        ),
      );
    },
  );

  it("removes a contact and says when the route refuses", async () => {
    await showQueue("en", { groups: [groupFixture({ contacts: [CONTACT] })] });
    decisionAnswer = () => json({ error: { code: "unexpected" } }, 500);

    fireEvent.click(within(cardOf("Lomba Esai")).getByRole("button", { name: "Delete contact" }));

    await waitFor(() =>
      expect(toastsOf("error")).toEqual(["Could not delete the contact. Try again."]),
    );
  });

  it("says a contact could not be deleted when the connection breaks", async () => {
    await showQueue("en", { groups: [groupFixture({ contacts: [CONTACT] })] });
    decisionAnswer = () => {
      throw new TypeError("network down");
    };

    fireEvent.click(within(cardOf("Lomba Esai")).getByRole("button", { name: "Delete contact" }));

    await waitFor(() =>
      expect(toastsOf("error")).toEqual(["Could not delete the contact. Try again."]),
    );
  });
});

const NOT_FOUND_ID = "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.";
const NOT_FOUND_EN = "Competition not found. Reload the page, then try again.";
const NOTE_MISSING_ID = "Isi catatan, maksimal 1000 karakter.";
const NOTE_MISSING_EN = "Write a note, up to 1,000 characters.";

const REFUSALS: [string, ControlName, string, string][] = [
  [
    "report_nothing_open",
    "close",
    "Laporan ini sudah ditangani. Muat ulang halaman untuk melihat antrean terbaru.",
    "There is no open report left to handle here. Reload the page to see the latest queue.",
  ],
  ["report_decision_note_required", "close", NOTE_MISSING_ID, NOTE_MISSING_EN],
  [
    "report_guideline_required",
    "freeze",
    "Pilih pedoman yang dilanggar.",
    "Choose the guideline that was broken.",
  ],
  [
    "report_guideline_unknown",
    "freeze",
    "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
    "That guideline is not in the list. Reload the page, then choose again.",
  ],
  ["report_competition_not_found", "close", NOT_FOUND_ID, NOT_FOUND_EN],
  ["competition_not_found", "lift", NOT_FOUND_ID, NOT_FOUND_EN],
  [
    "competition_not_freezable",
    "freeze",
    "Lomba ini tidak lagi terbit atau sudah dibatalkan, jadi tidak dapat dibekukan.",
    "This competition is no longer published or has been canceled, so it cannot be frozen.",
  ],
  [
    "competition_already_frozen",
    "freeze",
    "Lomba ini sudah dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
    "This competition is already frozen. Reload the page to see the latest queue.",
  ],
  [
    "competition_not_frozen",
    "lift",
    "Lomba ini tidak lagi dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
    "This competition is no longer frozen. Reload the page to see the latest queue.",
  ],
  [
    "competition_already_cancelled",
    "fraud",
    "Lomba ini sudah dibatalkan. Muat ulang halaman untuk melihat antrean terbaru.",
    "This competition has already been canceled. Reload the page to see the latest queue.",
  ],
  [
    "freeze_lift_workspace_suspended",
    "lift",
    "Institusi ini ditangguhkan. Pulihkan di Moderasi, atau batalkan lomba ini karena penipuan.",
    "This institution is suspended. Restore it in Moderation, or cancel this competition because of fraud.",
  ],
  [
    "fraud_cancel_retry",
    "fraud",
    "Institusi ini sedang membuat atau mengubah lomba. Coba lagi. Jika tetap gagal, tangguhkan dulu institusi ini di Moderasi.",
    "This institution is creating or changing a competition. Try again. If it still fails, suspend this institution in Moderation first.",
  ],
  ["repost_invalid_value", "takedown", NOTE_MISSING_ID, NOTE_MISSING_EN],
  [
    "repost_already_taken_down",
    "takedown",
    "Repost ini sudah diturunkan. Muat ulang halaman untuk melihat antrean terbaru.",
    "This repost has already been taken down. Reload the page to see the latest queue.",
  ],
  [
    "repost_not_found",
    "takedown",
    "Repost tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "Repost not found. Reload the page, then try again.",
  ],
  [
    "operator_actor_is_target",
    "takedown",
    "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
    "You cannot decide on a repost that you uploaded.",
  ],
  [
    "operator_actor_conflicted",
    "close",
    "Anda tidak bisa menangani laporan ini karena Anda terkait dengan institusi ini. Panggil staf lain.",
    "You cannot handle this report because you are connected to this institution. Ask another staff member.",
  ],
  [
    "operator_actor_not_found",
    "freeze",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "lift",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "fraud",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  ...(Object.keys(CONTROLS) as ControlName[]).map((name): [string, ControlName, string, string] => [
    "a_code_without_a_sentence",
    name,
    CONTROLS[name].fallback.id,
    CONTROLS[name].fallback.en,
  ]),
];

describe("the frozen list of one institution in both languages", () => {
  it.each([
    ["id", "Lomba yang dibekukan dari komunitas-pena", "Tampilkan semua"],
    ["en", "Frozen competitions of komunitas-pena", "Show all"],
  ] as const)("says whose it is and how to show all, %s page", async (language, line, showAll) => {
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <ReportQueue section="frozen" institutionSlug="komunitas-pena" />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    const link = await screen.findByRole("link", { name: showAll });
    expect({
      line: link.closest("p")?.textContent,
      href: link.getAttribute("href"),
    }).toEqual({
      line: `${line}${showAll}`,
      href: "/admin/host-checks/laporan/dibekukan",
    });
  });
});

describe("every refusal in both languages", () => {
  it.each(REFUSALS)("%s on %s", async (code, name, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      cleanup();
      await showQueue(language, CONTROLS[name].items());
      decisionAnswer = () => json({ error: { code, message: "raw server text" } }, 409);
      const dialog = openControl(language, name);

      fillAndSend(language, dialog, name);

      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toContain(sentence),
      );
      expect(screen.queryByText("raw server text")).toBeNull();
    }
  });
});

describe("closing the reports of one competition", () => {
  const oneReport = [report()];
  const twoReports = [report(), report({ id: "rep_2", reason: "lainnya" })];

  it.each([
    ["id", "one report", oneReport, "Tutup laporan ini?", "Laporan ditutup."],
    ["id", "two reports", twoReports, "Tutup laporan ini?", "Laporan ditutup."],
    ["en", "one report", oneReport, "Close this report?", "Report closed."],
    ["en", "two reports", twoReports, "Close these reports?", "Reports closed."],
  ] as const)(
    "names what it closes in %s with %s",
    async (language, _count, reports, title, done) => {
      await showQueue(language, { groups: [groupFixture({ reports: [...reports] })] });

      const dialog = openControl(language, "close");

      expect(within(dialog).getByRole("heading").textContent).toBe(title);

      fillAndSend(language, dialog, "close");

      await waitFor(() => expect(toastsOf("success")).toEqual([done]));
    },
  );
});

describe("a change of the language on the report queue", () => {
  it("reads nothing again, keeps the pop-up open and shows the new language", async () => {
    const view = await showQueue("id", { groups: [groupFixture()] });
    openControl("id", "freeze");
    const readsBefore = sent.length;

    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "This note is sent to the organizer. Do not write the reporter's name or what the report says.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "New reports" })).toBeTruthy();
    expect(sent).toHaveLength(readsBefore);
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the report queue."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("network down")),
      "Could not load the queue because of a connection problem.",
    ],
  ])("says %s in the language of that moment", async (_name, answer, toast) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    queueAnswer = () => held.then(answer);
    const view = render(queueIn("id"));

    view.rerender(queueIn("en"));
    await act(async () => release());

    expect(await screen.findByText(toast)).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("shows a refusal in the language on screen when the answer arrives", async () => {
    const view = await showQueue("id", { groups: [groupFixture()] });
    decisionAnswer = () => json({ error: { code: "report_nothing_open" } }, 409);
    openControl("id", "close");
    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    // The buttons of a pop-up keep the words they opened with.
    fillAndSend("id", dialog, "close");

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "There is no open report left to handle here. Reload the page to see the latest queue.",
      ),
    );
  });
});

describe("a refusal that any route can send, on a decision", () => {
  it("is said in English", async () => {
    const [, name] = REFUSALS[0]!;
    await showQueue("en", CONTROLS[name].items());
    decisionAnswer = () => json({ error: { code: "unauthenticated" } }, 401);
    const dialog = openControl("en", name);

    fillAndSend("en", dialog, name);

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Your session has ended. Sign in again, then try again.",
      ),
    );
  });
});

describe("what a deletion wrote, on the report queue", () => {
  const showDeletedReports = (language: AppLanguage) => {
    const institutionDisplayName = "Institusi dihapus";
    const replaced = report({ note: "[dihapus]" });
    return showQueue(language, {
      groups: [
        groupFixture({ institutionDisplayName, reports: [replaced] }),
        groupFixture({
          competitionId: "comp_c",
          title: "Lomba Tari",
          institutionDisplayName,
          reports: [],
        }),
      ],
      frozen: [
        frozenFixture({
          institutionDisplayName,
          frozenWithFraudOf: { competitionId: "comp_z", title: "Lomba Lama" },
          frozenAutomatically: true,
          reports: [report({ id: "rep_3", note: "[dihapus]" })],
        }),
      ],
    });
  };

  // As [place, card, Indonesian, English].
  const PLACES = [
    [
      "the line of a reported competition",
      "Lomba Esai",
      "Institusi dihapus · 1 laporan",
      "Deleted institution · 1 report",
    ],
    [
      "the line of a competition without a report",
      "Lomba Tari",
      "Institusi dihapus",
      "Deleted institution",
    ],
    [
      "the line of a frozen competition",
      "Lomba Puisi",
      "Institusi dihapus · Dibekukan otomatis",
      "Deleted institution · Frozen automatically",
    ],
    ["the note beside a reported competition", "Lomba Esai", "[dihapus]", "[deleted]"],
    ["the note on a frozen competition", "Lomba Puisi", "[dihapus]", "[deleted]"],
  ] as const;

  const CASES = PLACES.flatMap(([place, title, indonesian, english]) => [
    ["id", place, title, indonesian] as const,
    ["en", place, title, english] as const,
  ]);

  it.each(CASES)("reads in %s %s", async (language, _place, title, shownText) => {
    await showDeletedReports(language);

    expect(within(cardOf(title)).getByText(shownText)).toBeTruthy();
  });
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

// The ids a field is described by that no element of the page has.
const missingDescriptionsOf = (field: HTMLElement): string[] =>
  (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "" && document.getElementById(id) === null);

const openNoteOf = async (language: AppLanguage, name: ControlName): Promise<HTMLElement> => {
  await showQueue(language, CONTROLS[name].items());
  return openControl(language, name);
};

describe("the note on which language to write in, on the report queue", () => {
  it.each(["freeze", "lift", "fraud"] as const)(
    "describes the note of the %s pop-up, which the organizer reads",
    async (name) => {
      const dialog = await openNoteOf("en", name);

      const description = `${LANGUAGE_NOTE} 0 / 1000`;
      expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
    },
  );

  it.each(["freeze", "lift", "fraud"] as const)(
    "leaves the note of the %s pop-up without it on an Indonesian page",
    async (name) => {
      const dialog = await openNoteOf("id", name);

      expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
      expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
      expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
    },
  );

  it("is not on the pop-up that closes reports", async () => {
    const dialog = await openNoteOf("en", "close");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });

  const openTakedownOf = async (
    language: AppLanguage,
    channel: "staff_repost" | "manual_repost",
  ): Promise<HTMLElement> => {
    await showQueue(language, { groups: [groupFixture({ channel })] });
    return openControl(language, "takedown");
  };

  it("describes the note of a manual repost takedown on an English page", async () => {
    const dialog = await openTakedownOf("en", "manual_repost");

    const description = `${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
  });

  it.each([
    ["id", "manual_repost"],
    ["en", "staff_repost"],
    ["id", "staff_repost"],
  ] as const)("has no note on a takedown, %s page, %s", async (language, channel) => {
    const dialog = await openTakedownOf(language, channel);

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });
});
