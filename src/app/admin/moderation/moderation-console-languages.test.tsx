// @vitest-environment jsdom
//
// The moderation console in English and in Indonesian, inside the real language provider and the
// real pop-up provider. fetch is the only stub.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { MODERATION_WORDS } from "@/lib/language/words/moderation-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { ModerationConsole } from "./moderation-console";
import AdminModerationPage from "./page";

const routerRefresh = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({
  requireSessionRole: vi.fn(async () => ({ user: { id: "ops_1" } })),
}));
vi.mock("@/server/competitions/competition-report-service", () => ({
  listStillFrozenCompetitions: vi.fn(async () => []),
}));
vi.mock("@/server/language/request-language", () => ({ readRequestLanguage: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: routerRefresh }),
  usePathname: () => "/admin/moderation",
  useSearchParams: () => new URLSearchParams(),
}));

const userFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "user_target",
  email: "target@example.test",
  name: "Bela Rahma",
  username: "bela_rahma",
  appRole: "recruiter",
  status: "active",
  recruiterVerificationTier: "verified",
  candidateVerifiedAt: null,
  recruiterVerifiedAt: "2026-01-02T00:00:00.000Z",
  suspendedAt: null,
  suspensionReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const institutionFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "institution_target",
  name: "Universitas Contoh",
  slug: "universitas-contoh",
  verificationStatus: "verified",
  verifiedAt: null,
  suspendedAt: null,
  suspensionReason: null,
  ownerEmail: "rektor@example.test",
  ownerName: "Ibu Rektor",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const competitionFixture = {
  id: "comp_1",
  title: "Seed Design Sprint",
  slug: "seed-closing",
  institutionSlug: "seed-academy",
  institutionName: "Seed Academy",
};

const removalFixture = {
  id: "rem_1",
  competitionId: "comp_1",
  competitionTitle: "Seed Design Sprint",
  institutionSlug: "seed-academy",
  competitionSlug: "seed-closing",
  scope: "participant",
  teamName: null,
  participantName: "Rina Wulandari",
  hostName: "Budi Santoso",
  newCaptainName: null,
  reason: "Karya bukan buatan sendiri",
  removedAt: "2027-01-04T03:00:00.000Z",
  undoneAt: null,
};

const noteFixture = {
  id: "note_1",
  note: "Sudah dihubungi",
  createdById: "staff_1",
  createdByName: "Staf Satu",
  createdAt: "2027-01-04T03:00:00.000Z",
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refused = (code: string, status = 409) =>
  json({ error: { code, message: "server prose" } }, status);

type Answer = () => Response | Promise<Response>;

type RouteName =
  | "suggestions"
  | "userLookup"
  | "institutionLookup"
  | "competitionLookup"
  | "removals"
  | "notesRead"
  | "noteAdd"
  | "noteEdit"
  | "action";

const defaultAnswers = (): Record<RouteName, Answer> => ({
  suggestions: () => json({ suggestions: [] }),
  userLookup: () => json({ user: userFixture() }),
  institutionLookup: () => json({ institution: institutionFixture() }),
  competitionLookup: () => json({ competition: competitionFixture }),
  removals: () => json({ removals: [], hasMore: false, page: 1 }),
  notesRead: () => json({ notes: [] }),
  noteAdd: () => json({}),
  noteEdit: () => json({}),
  action: () => json({}),
});

let answers = defaultAnswers();
const sent: string[] = [];

const routeNameOf = (url: string, method: string): RouteName => {
  if (url.startsWith("/api/platform-ops/users/suggestions")) return "suggestions";
  if (url.startsWith("/api/platform-ops/users/lookup")) return "userLookup";
  if (url.startsWith("/api/platform-ops/institutions/lookup")) return "institutionLookup";
  if (url.startsWith("/api/platform-ops/competitions/lookup")) return "competitionLookup";
  if (url.startsWith("/api/platform-ops/participant-removals")) return "removals";
  if (url.startsWith("/api/platform-ops/notes")) {
    if (method === "POST") return "noteAdd";
    return method === "PATCH" ? "noteEdit" : "notesRead";
  }
  return "action";
};

vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  sent.push(`${method} ${url}`);
  return answers[routeNameOf(url, method)]();
});

const reset = () => {
  cleanup();
  routerRefresh.mockClear();
  sent.length = 0;
  answers = defaultAnswers();
};

afterEach(reset);

type ConsoleProps = Parameters<typeof ModerationConsole>[0];

const consoleIn = (language: AppLanguage, props: ConsoleProps = {}) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <ModerationConsole {...props} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

let shown: { view: ReturnType<typeof render>; props: ConsoleProps };

const showConsole = (language: AppLanguage, props: ConsoleProps = {}) => {
  shown = { view: render(consoleIn(language, props)), props };
};

const changeLanguage = (language: AppLanguage) =>
  shown.view.rerender(consoleIn(language, shown.props));

const textsOf = (selector: string, root: ParentNode = document): (string | null)[] =>
  Array.from(root.querySelectorAll(selector)).map((element) => element.textContent);

const toastsOf = (type: "error" | "success"): (string | null)[] =>
  textsOf(`[data-toast-type="${type}"] .toast-message`);

const waitForToast = (type: "error" | "success", sentence: string) =>
  waitFor(() => expect(toastsOf(type)).toContain(sentence));

const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));

const typeInto = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });

const openTab = (name: string) => {
  const tab = screen.getByRole("tab", { name });
  if (tab.getAttribute("aria-selected") !== "true") fireEvent.click(tab);
};

const userProps: ConsoleProps = { initialEmail: "target@example.test" };
const institutionProps: ConsoleProps = {
  initialInstitutionSlug: "universitas-contoh",
  initialTabId: "institusi",
};

const showAccount = async (language: AppLanguage, overrides: Record<string, unknown> = {}) => {
  answers.userLookup = () => json({ user: userFixture(overrides) });
  showConsole(language, userProps);
  await screen.findByText("target@example.test");
};

const showInstitution = async (language: AppLanguage, overrides: Record<string, unknown> = {}) => {
  answers.institutionLookup = () => json({ institution: institutionFixture(overrides) });
  showConsole(language, institutionProps);
  await screen.findByText("Universitas Contoh");
};

const SEARCH_BUTTON = { id: "Cari", en: "Search" } as const;
const TABS = {
  user: { id: "Pengguna", en: "Users" },
  institution: { id: "Institusi", en: "Institutions" },
  competition: { id: "Lomba", en: "Competitions" },
} as const;

const searchFor = (language: AppLanguage, kind: keyof typeof TABS) => {
  openTab(TABS[kind][language]);
  press(SEARCH_BUTTON[language]);
};

const SEARCHES = [
  {
    kind: "user" as const,
    route: "userLookup" as const,
    nothingTyped: ["email_required", "Enter the email of the user first."],
    noMatch: ["user_not_found", "There is no user with that email."],
    found: "Bela Rahma",
  },
  {
    kind: "institution" as const,
    route: "institutionLookup" as const,
    nothingTyped: ["slug_required", "Enter the name of the institution first."],
    noMatch: ["institution_not_found", "No institution matches that search."],
    found: "Universitas Contoh",
  },
  {
    kind: "competition" as const,
    route: "competitionLookup" as const,
    nothingTyped: [
      "competition_slugs_required",
      "Enter the institution slug and the competition slug.",
    ],
    noMatch: ["competition_not_found", "There is no competition with that slug."],
    found: "Seed Design Sprint",
  },
];

describe.each(SEARCHES)("the $kind search on an English page", (search) => {
  it.each([
    ["nothing typed", search.nothingTyped],
    ["no match", search.noMatch],
  ])("says why there is no result: %s", async (_outcome, [code, sentence]) => {
    answers[search.route] = () => refused(code!, 404);
    showConsole("en");

    searchFor("en", search.kind);

    await waitForToast("error", sentence!);
    expect(toastsOf("error")).toEqual([sentence]);
  });

  it("shows the match", async () => {
    showConsole("en");

    searchFor("en", search.kind);

    expect(await screen.findByText(search.found)).toBeTruthy();
  });

  it("says when the connection is broken", async () => {
    answers[search.route] = () => Promise.reject(new Error("offline"));
    showConsole("en");

    searchFor("en", search.kind);

    await waitForToast("error", "Something went wrong with the network.");
  });
});

describe("the search fields on an English page", () => {
  it("names the tabs and the user field", () => {
    showConsole("en");

    expect(screen.getByRole("tablist", { name: "Search" })).toBeTruthy();
    expect(textsOf('[role="tab"]')).toEqual(["Users", "Institutions", "Competitions"]);
    const field = screen.getByRole("combobox", { name: "Email or username" });
    expect(field.getAttribute("placeholder")).toBe("name@email.com or username");
  });

  it("names the institution field", () => {
    showConsole("en");
    openTab("Institutions");

    const field = screen.getByRole("textbox", { name: "Search institutions by slug or name" });
    expect(field.getAttribute("placeholder")).toBe("institution-name or Institution Name");
    expect(textsOf('label[for="institution-lookup-slug"]')).toEqual(["Slug / Name * (required)"]);
  });

  it("names the two competition fields", () => {
    showConsole("en");
    openTab("Competitions");

    const institution = screen.getByRole("textbox", {
      name: "Search competitions by institution slug",
    });
    const competition = screen.getByRole("textbox", {
      name: "Search competitions by competition slug",
    });
    expect(institution.getAttribute("placeholder")).toBe("institution-name");
    expect(competition.getAttribute("placeholder")).toBe("competition-name");
    expect(textsOf("form label")).toEqual([
      "Institution slug * (required)",
      "Competition slug * (required)",
    ]);
  });

  it("tags a suggestion as an account", async () => {
    answers.suggestions = () =>
      json({ suggestions: [{ email: "budi@example.test", name: "Budi", username: "budi_s" }] });
    showConsole("en");

    const field = screen.getByRole("combobox", { name: "Email or username" });
    fireEvent.focus(field);
    typeInto(field, "bud");

    await screen.findByRole("option");
    expect(textsOf(".search-suggest-kind")).toEqual(["Account"]);
  });
});

const statusColumn = (): HTMLElement =>
  screen
    .getByRole("heading", { level: 3, name: "Account status" })
    .closest("section") as HTMLElement;

describe("an account on an English page", () => {
  it("shows an active account with its controls", async () => {
    await showAccount("en");

    expect(textsOf(".moderation-meta .status-badge")).toEqual(["Recruiter", "Active"]);
    expect(textsOf(".moderation-status-header-aside")).toEqual(["Active"]);
    const reason = within(statusColumn()).getByRole("textbox", { name: "Reason for suspending" });
    expect(reason.getAttribute("placeholder")).toBe("Reason for the suspension…");
    expect(within(statusColumn()).getByRole("button", { name: "Suspend" })).toBeTruthy();
    expect(textsOf(".moderation-setting-title")).toEqual([
      "Recruiter level",
      "Delete account data",
    ]);
    expect(screen.getByRole("button", { name: "Raise to the full level" })).toBeTruthy();
    expect(
      screen.getByText("Confirm the username and give the reason for the request."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete account data" }).textContent).toBe("Delete");
    expect(screen.getByRole("heading", { level: 3, name: "Internal notes" })).toBeTruthy();
    expect(screen.getByText("No notes yet.")).toBeTruthy();
  });

  it.each([
    ["Spam", "Reason for the suspension: Spam"],
    [null, "Reason for the suspension: no reason"],
  ])("shows a suspended account with the reason %s", async (suspensionReason, line) => {
    await showAccount("en", { suspendedAt: "2027-01-02T00:00:00.000Z", suspensionReason });

    expect(within(statusColumn()).getByText(line)).toBeTruthy();
    expect(textsOf(".moderation-status-header-aside")).toEqual(["Suspended"]);
    const reason = within(statusColumn()).getByRole("textbox", {
      name: "Reason for lifting the suspension",
    });
    expect(reason.getAttribute("placeholder")).toBe("Reason…");
    expect(
      within(statusColumn()).getByRole("button", { name: "Lift the suspension" }),
    ).toBeTruthy();
  });

  it("says a staff account cannot be suspended", async () => {
    await showAccount("en", { appRole: "platform_ops" });

    await waitForToast(
      "error",
      "An account of Lombakita staff (Platform ops) cannot be suspended.",
    );
    expect(within(statusColumn()).queryByRole("button")).toBeNull();
  });

  it("shows a trusted organizer", async () => {
    await showAccount("en", { recruiterVerificationTier: "elevated" });

    expect(textsOf(".moderation-meta .sr-only")).toEqual(["Trusted"]);
    expect(screen.getByText("Trusted status")).toBeTruthy();
    expect(screen.getByText("This account is a trusted organizer.")).toBeTruthy();
    const remove = screen.getByRole("button", { name: "Remove the trusted status" });
    expect(remove.textContent).toBe("Remove");
  });

  it("shows a deleted account without controls", async () => {
    await showAccount("en", { status: "deactivated", name: null });

    expect(screen.getByRole("heading", { name: "(no name)" })).toBeTruthy();
    expect(within(statusColumn()).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Delete account data")).toBeNull();
  });

  it.each([
    ["suspendedAt", null],
    ["suspendedAt", "2027-01-02T00:00:00.000Z"],
  ])("gives the suspension button the same look in both languages (%s %s)", async (key, value) => {
    const classNameIn = async (language: AppLanguage) => {
      await showAccount(language, { [key]: value });
      const button = document.querySelector(".moderation-inline-form button") as HTMLElement;
      const className = button.className;
      reset();
      return className;
    };

    const indonesian = await classNameIn("id");

    expect(await classNameIn("en")).toBe(indonesian);
  });
});

describe("the actions on an account on an English page", () => {
  it.each([
    ["Suspend", null, "User suspended.", "Could not suspend the user. Try again."],
    [
      "Lift the suspension",
      "2027-01-02T00:00:00.000Z",
      "Suspension lifted.",
      "Could not lift the suspension. Try again.",
    ],
  ])("says what happened after %s", async (button, suspendedAt, done, fallback) => {
    await showAccount("en", { suspendedAt });

    press(button);
    await waitForToast("success", done);
    expect(toastsOf("success")).toEqual([done]);

    answers.action = () => refused("unlisted_code");
    await screen.findByRole("button", { name: button });
    press(button);
    await waitForToast("error", fallback);
  });

  const openRaise = async () => {
    await showAccount("en");
    press("Raise to the full level");
    return screen.getByRole("dialog");
  };

  it("asks before raising the level", async () => {
    const dialog = await openRaise();

    expect(within(dialog).getByRole("heading").textContent).toBe("Raise the recruiter level?");
    expect(
      within(dialog).getByText(
        "This account becomes trusted and can publish competitions without a staff check.",
      ),
    ).toBeTruthy();
    expect(textsOf("button", dialog)).toEqual(["Go back", "Raise"]);
  });

  it.each([
    [true, "Recruiter level raised."],
    [false, "This account is already at the full level."],
  ])("says what the raise did when changed is %s", async (changed, sentence) => {
    answers.action = () => json({ changed });
    const dialog = await openRaise();

    press("Raise", dialog);

    await waitForToast("success", sentence);
    expect(toastsOf("success")).toEqual([sentence]);
  });

  const openTrustRemoval = async () => {
    await showAccount("en", { recruiterVerificationTier: "elevated" });
    press("Remove the trusted status");
    return screen.getByRole("alertdialog");
  };

  it("asks for a reason before removing the trusted status", async () => {
    const dialog = await openTrustRemoval();

    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Remove the trusted status of @bela_rahma?",
    );
    expect(
      within(dialog).getByText(
        "Competitions that are live stay live. The next competition of this account is checked by staff before it goes live, and an approval makes the account trusted again.",
      ),
    ).toBeTruthy();
    expect(textsOf("label", dialog)).toEqual(["Reason * (required)"]);
    expect(
      within(dialog).getByText("The organizer reads this reason in their inbox and email."),
    ).toBeTruthy();
    expect(textsOf("button", dialog)).toEqual(["Go back", "Remove"]);

    press("Remove", dialog);

    expect(await within(dialog).findByText("A reason is required.")).toBeTruthy();
    expect(sent.filter((request) => request.includes("host-trust-removal"))).toEqual([]);
  });

  it("says the trusted status was removed", async () => {
    const dialog = await openTrustRemoval();

    typeInto(within(dialog).getByRole("textbox", { name: /^Reason/ }), "Laporan peserta");
    press("Remove", dialog);

    await waitForToast("success", "Trusted status removed.");
  });
});

const openDeletion = async (language: AppLanguage) => {
  await showAccount(language);
  press(language === "en" ? "Delete account data" : "Hapus data akun");
  return screen.getByRole("alertdialog");
};

const usernameFieldOf = (dialog: HTMLElement): HTMLElement =>
  dialog.querySelector("#deidentify-confirm-username") as HTMLElement;

const confirmDeletion = async (language: AppLanguage) => {
  const dialog = await openDeletion(language);
  typeInto(usernameFieldOf(dialog), "bela_rahma");
  typeInto(dialog.querySelector("#deidentify-reason") as HTMLElement, "permintaan pemilik");
  press(language === "en" ? "Delete account data" : "Hapus data akun", dialog);
  return dialog;
};

describe("deleting account data on an English page", () => {
  it("says everything in the pop-up", async () => {
    const dialog = await openDeletion("en");

    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Delete the account data of Bela Rahma?",
    );
    expect(textsOf("form .queue-card-meta", dialog)).toEqual(["target@example.test · Recruiter"]);
    expect(
      within(dialog).getByText(
        "The account @bela_rahma will be deleted. Its name, email, profile and personal files are deleted permanently, and the account can no longer sign in. Records of registrations, competition results, finance and audit are kept. Proofs of transfer and the receiving bank account in payment records are kept unchanged and can contain personal data. An institution that only this account manages is anonymized and suspended. The QRIS image of that institution is deleted, unless a payment record uses it without complete bank account details. If staff removed the trusted status of this account and it has not been restored, a coded record of its email and mobile number and the domain of its organization are kept for 2 years from that removal. This cannot be undone.",
      ),
    ).toBeTruthy();
    expect(textsOf("label", dialog)).toEqual([
      "Type the username of the account to confirm: bela_rahma * (required)",
      "Reason * (required)",
    ]);
    expect(dialog.querySelector("#deidentify-reason")?.getAttribute("placeholder")).toBe(
      "for example: request by email on 28 September 2026",
    );
    expect(textsOf("button", dialog)).toEqual(["Go back", "Delete account data"]);
  });

  it("keeps the deletion off for a wrong username", async () => {
    const dialog = await openDeletion("en");

    typeInto(usernameFieldOf(dialog), "bela");

    const button = within(dialog).getByRole("button", { name: "Delete account data" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    [1, "Account data deleted. 1 file deleted."],
    [7, "Account data deleted. 7 files deleted."],
    [0, "Account data deleted. 0 files deleted."],
  ])("counts %i deleted files", async (objectsDeleted, sentence) => {
    answers.action = () => json({ objectsDeleted });

    await confirmDeletion("en");

    await waitForToast("success", sentence);
    expect(toastsOf("success")).toEqual([sentence]);
  });

  it("words a refusal whose answer has no detail in English", async () => {
    answers.action = () =>
      json({ error: { code: "deidentify_team_captain", message: "Akun ini kapten tim." } }, 409);

    const dialog = await confirmDeletion("en");

    expect(
      await within(dialog).findByText(
        "This account is the captain of a team that is still forming. The team must be registered or disbanded first.",
      ),
    ).toBeTruthy();
  });
});

describe("an institution on an English page", () => {
  it("shows the institution", async () => {
    await showInstitution("en");

    expect(textsOf(".moderation-meta .status-badge")).toEqual(["Verified", "Active"]);
    expect(screen.getByText("Owner: Ibu Rektor (rektor@example.test)")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Operating status" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Reason for suspending" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeTruthy();
  });

  it.each([
    ["Suspend", null, "Institution suspended.", "Could not suspend the institution. Try again."],
    [
      "Restore",
      "2027-01-02T00:00:00.000Z",
      "Institution restored.",
      "Could not restore the institution. Try again.",
    ],
  ])("says what happened after %s", async (button, suspendedAt, done, fallback) => {
    await showInstitution("en", { suspendedAt });

    press(button);
    await waitForToast("success", done);
    expect(toastsOf("success")).toEqual([done]);

    answers.action = () => refused("unlisted_code");
    await screen.findByRole("button", { name: button });
    press(button);
    await waitForToast("error", fallback);
  });

  it("offers to restore a suspended institution", async () => {
    await showInstitution("en", { suspendedAt: "2027-01-02T00:00:00.000Z" });

    const reason = screen.getByRole("textbox", { name: "Reason for restoring" });
    expect(reason.getAttribute("placeholder")).toBe("Reason…");
    expect(screen.getByText("Reason for the suspension: no reason")).toBeTruthy();
    expect(textsOf(".moderation-status-header-aside")).toEqual(["Suspended"]);
  });
});

const describedTextOf = (button: HTMLElement): string | null => {
  const describedBy = button.getAttribute("aria-describedby");
  if (!describedBy) return null;
  return document.getElementById(describedBy)?.textContent ?? null;
};

describe("what an English page says before an institution is suspended or restored", () => {
  it.each([
    [
      "Suspend",
      null,
      "All running competitions of this institution are frozen too. Participants are advised not to transfer yet.",
    ],
    [
      "Restore",
      "2027-01-02T00:00:00.000Z",
      "Frozen competitions stay frozen until staff lift each one.",
    ],
  ])("ties the line to %s", async (button, suspendedAt, line) => {
    await showInstitution("en", { suspendedAt });

    expect(describedTextOf(screen.getByRole("button", { name: button }))).toBe(line);
  });

  it("says nothing of it on the form of an account", async () => {
    await showAccount("en");

    const action = within(statusColumn()).getByRole("button", { name: "Suspend" });
    expect(action.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByText(/competitions of this institution are frozen/)).toBeNull();
  });
});

describe("the server part of the page after an action on an institution", () => {
  it.each(["id", "en"] as const)(
    "is read again after a restore and the institution stays shown, %s page",
    async (language) => {
      await showInstitution(language, SUSPENDED);
      answers.institutionLookup = () => json({ institution: institutionFixture() });

      press(LABELS.restore[language]);

      const { done } = MODERATION_WORDS[language].institutionActions.reinstate;
      await waitForToast("success", done);
      await screen.findByRole("button", { name: LABELS.suspend[language] });
      expect(screen.getByText("Universitas Contoh")).toBeTruthy();
      expect(routerRefresh).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["id", "en"] as const)("is read again after a suspension, %s page", async (language) => {
    await showInstitution(language);
    answers.institutionLookup = () => json({ institution: institutionFixture(SUSPENDED) });

    press(LABELS.suspend[language]);

    const { done } = MODERATION_WORDS[language].institutionActions.suspend;
    await waitForToast("success", done);
    await screen.findByRole("button", { name: LABELS.restore[language] });
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it.each(["id", "en"] as const)(
    "is not read again after a refused restore, %s page",
    async (language) => {
      await showInstitution(language, SUSPENDED);
      answers.action = () => refused("institution_has_no_owner");

      press(LABELS.restore[language]);

      const sentence = MODERATION_WORDS[language].refusals.institution_has_no_owner;
      await waitForToast("error", sentence);
      expect(routerRefresh).not.toHaveBeenCalled();
    },
  );
});

const fillCompetitionSearch = (language: AppLanguage) => {
  openTab(TABS.competition[language]);
  typeInto(document.querySelector("#competition-lookup-institution") as HTMLElement, "seed");
  typeInto(document.querySelector("#competition-lookup-slug") as HTMLElement, "seed-closing");
  press(SEARCH_BUTTON[language]);
};

describe("a competition on an English page", () => {
  it("shows the log of removed participants", async () => {
    answers.removals = () => json({ removals: [removalFixture], hasMore: false, page: 1 });
    showConsole("en");

    fillCompetitionSearch("en");

    expect(await screen.findByText("Rina Wulandari")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Participant removals" })).toBeTruthy();
    // The column and the log inside it are both regions of that name.
    expect(screen.getAllByRole("region", { name: "Participant removals" })).toHaveLength(2);
    expect(screen.getByText("Organizer")).toBeTruthy();
  });

  it("says when there is no competition", async () => {
    answers.competitionLookup = () => refused("competition_not_found", 404);
    showConsole("en");

    fillCompetitionSearch("en");

    await waitForToast("error", "There is no competition with that slug.");
    expect(screen.queryByRole("heading", { level: 3, name: "Participant removals" })).toBeNull();
  });
});

const noteList = async (): Promise<HTMLElement> =>
  (await screen.findByText(noteFixture.note)).closest("li") as HTMLElement;

const addNote = (language: AppLanguage) => {
  const name = language === "en" ? "Add an internal note" : "Tambah catatan internal";
  const field = screen.getByRole("textbox", { name });
  typeInto(field, "Catatan baru");
  press(language === "en" ? "Save" : "Simpan", field.parentElement as HTMLElement);
};

const saveNote = async (language: AppLanguage) => {
  const row = await noteList();
  press(language === "en" ? "Edit this note" : "Edit catatan ini", row);
  press(language === "en" ? "Save" : "Simpan", row);
};

describe("the notes on an English page", () => {
  it("says there is none and names the field", async () => {
    await showAccount("en");

    expect(screen.getByText("No notes yet.")).toBeTruthy();
    const field = screen.getByRole("textbox", { name: "Add an internal note" });
    expect(field.getAttribute("placeholder")).toBe("Add a note…");
  });

  it("adds a note", async () => {
    await showAccount("en");

    addNote("en");

    await waitFor(() => expect(sent).toContain("POST /api/platform-ops/notes"));
    await waitFor(() =>
      expect(sent.filter((r) => r.startsWith("GET /api/platform-ops/notes"))).toHaveLength(2),
    );
    expect(toastsOf("error")).toEqual([]);
  });

  it("edits a note", async () => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    await showAccount("en");
    const row = await noteList();

    press("Edit this note", row);

    expect(within(row).getByRole("textbox", { name: "Edit note" })).toBeTruthy();
    expect(textsOf("button", row)).toEqual(["Save", "Cancel"]);
  });

  it("saves an edited note", async () => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    await showAccount("en");

    await saveNote("en");

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit note" })).toBeNull());
    expect(sent).toContain("PATCH /api/platform-ops/notes/note_1");
    expect(toastsOf("error")).toEqual([]);
  });

  it.each([
    ["notesRead", "Could not load the notes. Try again.", async () => {}],
    ["noteAdd", "Could not add the note. Try again.", async () => addNote("en")],
    ["noteEdit", "Could not save the note. Try again.", async () => saveNote("en")],
  ] as const)("says when %s fails", async (route, sentence, act) => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    answers[route] = () => refused("unlisted_code", 500);
    await showAccount("en");

    await act();

    await waitForToast("error", sentence);
  });

  it.each([
    ["notesRead", "Something went wrong with the network while loading the notes.", async () => {}],
    [
      "noteAdd",
      "Something went wrong with the network while adding the note.",
      async () => addNote("en"),
    ],
    ["noteEdit", "Something went wrong with the network while saving.", async () => saveNote("en")],
  ] as const)("says when %s has no connection", async (route, sentence, act) => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    answers[route] = () => Promise.reject(new Error("offline"));
    await showAccount("en");

    await act();

    await waitForToast("error", sentence);
  });
});

type Control =
  | "userLookup"
  | "institutionLookup"
  | "competitionLookup"
  | "suspendUser"
  | "liftUser"
  | "suspendInstitution"
  | "restoreInstitution"
  | "loadNotes"
  | "addNote"
  | "editNote"
  | "raiseLevel"
  | "removeTrust"
  | "deleteAccount";

const LABELS = {
  suspend: { id: "Tangguhkan", en: "Suspend" },
  lift: { id: "Cabut penangguhan", en: "Lift the suspension" },
  restore: { id: "Pulihkan", en: "Restore" },
  openRaise: { id: "Naikkan ke tingkat penuh", en: "Raise to the full level" },
  raise: { id: "Naikkan", en: "Raise" },
  openTrust: { id: "Cabut status tepercaya", en: "Remove the trusted status" },
  removeTrust: { id: "Cabut", en: "Remove" },
} as const;

const SUSPENDED = { suspendedAt: "2027-01-02T00:00:00.000Z" };

// Shows the control, sets its route to the given answer and uses it. A control inside a pop-up
// returns the pop-up, where its refusal is shown.
const CONTROLS: Record<
  Control,
  (language: AppLanguage, answer: Answer) => Promise<HTMLElement | null>
> = {
  userLookup: async (language, answer) => {
    answers.userLookup = answer;
    showConsole(language);
    searchFor(language, "user");
    return null;
  },
  institutionLookup: async (language, answer) => {
    answers.institutionLookup = answer;
    showConsole(language);
    searchFor(language, "institution");
    return null;
  },
  competitionLookup: async (language, answer) => {
    answers.competitionLookup = answer;
    showConsole(language);
    searchFor(language, "competition");
    return null;
  },
  suspendUser: async (language, answer) => {
    await showAccount(language);
    answers.action = answer;
    press(LABELS.suspend[language]);
    return null;
  },
  liftUser: async (language, answer) => {
    await showAccount(language, SUSPENDED);
    answers.action = answer;
    press(LABELS.lift[language]);
    return null;
  },
  suspendInstitution: async (language, answer) => {
    await showInstitution(language);
    answers.action = answer;
    press(LABELS.suspend[language]);
    return null;
  },
  restoreInstitution: async (language, answer) => {
    await showInstitution(language, SUSPENDED);
    answers.action = answer;
    press(LABELS.restore[language]);
    return null;
  },
  loadNotes: async (language, answer) => {
    answers.notesRead = answer;
    await showAccount(language);
    return null;
  },
  addNote: async (language, answer) => {
    await showAccount(language);
    answers.noteAdd = answer;
    addNote(language);
    return null;
  },
  editNote: async (language, answer) => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    await showAccount(language);
    answers.noteEdit = answer;
    await saveNote(language);
    return null;
  },
  raiseLevel: async (language, answer) => {
    await showAccount(language);
    answers.action = answer;
    press(LABELS.openRaise[language]);
    const dialog = screen.getByRole("dialog");
    press(LABELS.raise[language], dialog);
    return dialog;
  },
  removeTrust: async (language, answer) => {
    await showAccount(language, { recruiterVerificationTier: "elevated" });
    answers.action = answer;
    press(LABELS.openTrust[language]);
    const dialog = screen.getByRole("alertdialog");
    typeInto(dialog.querySelector("textarea") as HTMLElement, "Alasan staf");
    press(LABELS.removeTrust[language], dialog);
    return dialog;
  },
  deleteAccount: async (language, answer) => {
    answers.action = answer;
    return confirmDeletion(language);
  },
};

const expectRefusal = async (dialog: HTMLElement | null, sentence: string) => {
  if (dialog !== null) {
    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    return;
  }
  await waitForToast("error", sentence);
  expect(toastsOf("error")).toEqual([sentence]);
};

type RefusalRow = [code: string, control: Control, indonesian: string, english: string];

const REQUEST_REFUSED = [
  "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  "The request cannot be processed. Reload the page, then try again.",
] as const;
const ACCOUNT_NOT_FOUND = [
  "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  "The account was not found. Reload the page, then try again.",
] as const;
const ACTOR_NOT_FOUND = [
  "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  "Your account was not found. Sign in again to continue.",
] as const;
const ACTOR_NOT_OPS = [
  "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  "Your account no longer has the role that this action needs.",
] as const;
const ACTOR_SUSPENDED = [
  "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  "Your account is suspended by Lombakita staff.",
] as const;

const OPERATOR_REFUSALS: RefusalRow[] = [
  [
    "account_deactivated",
    "suspendUser",
    "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
    "The data of this account has been deleted. This action is not available.",
  ],
  [
    "institution_has_no_owner",
    "restoreInstitution",
    "Institusi ini tidak memiliki pemilik aktif, sehingga tidak dapat dipulihkan.",
    "This institution has no active owner, so it cannot be restored.",
  ],
  [
    "user_not_found",
    "userLookup",
    "Tidak ada pengguna dengan email itu.",
    "There is no user with that email.",
  ],
  ["note_required", "addNote", "Catatan wajib diisi.", "A note is required."],
  [
    "note_not_found",
    "editNote",
    "Catatan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "The note was not found. Reload the page, then try again.",
  ],
  ["invalid_note_target", "loadNotes", ...REQUEST_REFUSED],
  ["tier_invalid_payload", "raiseLevel", ...REQUEST_REFUSED],
  ["tier_invalid_target", "raiseLevel", ...REQUEST_REFUSED],
  ["tier_account_not_found", "raiseLevel", ...ACCOUNT_NOT_FOUND],
  [
    "tier_target_not_recruiter_verified",
    "raiseLevel",
    "Akun ini belum terverifikasi sebagai rekruter, jadi tingkatnya tidak dapat dinaikkan.",
    "This account is not verified as a recruiter yet, so its level cannot be raised.",
  ],
  [
    "tier_target_email_not_verified",
    "raiseLevel",
    "Akun ini belum memverifikasi emailnya, jadi tingkatnya tidak dapat dinaikkan.",
    "This account has not verified its email yet, so its level cannot be raised.",
  ],
  [
    "host_trust_reason_required",
    "removeTrust",
    "Alasan wajib diisi, maksimal 1000 karakter.",
    "A reason is required, up to 1,000 characters.",
  ],
  ["host_trust_account_not_found", "removeTrust", ...ACCOUNT_NOT_FOUND],
  [
    "host_trust_not_trusted",
    "removeTrust",
    "Akun ini sudah tidak tepercaya. Muat ulang halaman untuk melihat status terbaru.",
    "This account is no longer trusted. Reload the page to see the latest status.",
  ],
  [
    "email_required",
    "userLookup",
    "Masukkan email pengguna terlebih dahulu.",
    "Enter the email of the user first.",
  ],
  ["reason_required", "suspendUser", "Alasan wajib diisi.", "A reason is required."],
  [
    "cannot_suspend_platform_ops",
    "suspendUser",
    "Akun tim internal Lombakita tidak dapat ditangguhkan.",
    "Accounts of Lombakita staff cannot be suspended.",
  ],
  [
    "user_already_suspended",
    "suspendUser",
    "Pengguna ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
    "This user is already suspended. Reload the page to see the latest status.",
  ],
  [
    "user_not_suspended",
    "liftUser",
    "Pengguna ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
    "This user is not suspended. Reload the page to see the latest status.",
  ],
  [
    "slug_required",
    "institutionLookup",
    "Masukkan nama institusi terlebih dahulu.",
    "Enter the name of the institution first.",
  ],
  [
    "institution_not_found",
    "institutionLookup",
    "Tidak ada institusi yang cocok dengan pencarian itu.",
    "No institution matches that search.",
  ],
  [
    "competition_slugs_required",
    "competitionLookup",
    "Masukkan slug institusi dan slug lomba.",
    "Enter the institution slug and the competition slug.",
  ],
  [
    "competition_not_found",
    "competitionLookup",
    "Tidak ada lomba dengan slug itu.",
    "There is no competition with that slug.",
  ],
  [
    "institution_already_suspended",
    "suspendInstitution",
    "Institusi ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
    "This institution is already suspended. Reload the page to see the latest status.",
  ],
  [
    "institution_not_suspended",
    "restoreInstitution",
    "Institusi ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
    "This institution is not suspended. Reload the page to see the latest status.",
  ],
  ["operator_actor_not_found", "suspendUser", ...ACTOR_NOT_FOUND],
  ["operator_actor_not_platform_ops", "suspendUser", ...ACTOR_NOT_OPS],
  ["operator_actor_suspended", "suspendUser", ...ACTOR_SUSPENDED],
  [
    "operator_actor_is_target",
    "suspendUser",
    "Anda tidak dapat melakukan tindakan ini pada akun Anda sendiri.",
    "You cannot take this action on your own account.",
  ],
  [
    "operator_actor_conflicted",
    "suspendInstitution",
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
    "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.",
  ],
];

const DEIDENTIFY_REFUSALS: RefusalRow[] = [
  ["deidentify_invalid_payload", "deleteAccount", ...REQUEST_REFUSED],
  ["deidentify_reason_required", "deleteAccount", "Alasan wajib diisi.", "A reason is required."],
  [
    "deidentify_reason_too_long",
    "deleteAccount",
    "Alasan terlalu panjang (maksimal 500 karakter).",
    "The reason is too long (max. 500 characters).",
  ],
  ["deidentify_account_not_found", "deleteAccount", ...ACCOUNT_NOT_FOUND],
  [
    "deidentify_commit_failed",
    "deleteAccount",
    "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
    "The files have been deleted, but the account data has not been changed yet. Run this again to finish.",
  ],
  ["operator_actor_not_found", "deleteAccount", ...ACTOR_NOT_FOUND],
  ["operator_actor_not_platform_ops", "deleteAccount", ...ACTOR_NOT_OPS],
  ["operator_actor_suspended", "deleteAccount", ...ACTOR_SUSPENDED],
  [
    "deidentify_confirmation_mismatch",
    "deleteAccount",
    "Nama pengguna konfirmasi tidak cocok.",
    "The username you typed does not match.",
  ],
  [
    "deidentify_already_done",
    "deleteAccount",
    "Data akun ini sudah dihapus sebelumnya.",
    "The data of this account has already been deleted.",
  ],
  [
    "deidentify_target_is_operator",
    "deleteAccount",
    "Akun operator tidak dapat dihapus lewat tindakan ini.",
    "An account of Lombakita staff cannot be deleted with this action.",
  ],
  [
    "operator_actor_is_target",
    "deleteAccount",
    "Anda tidak dapat menghapus akun Anda sendiri.",
    "You cannot delete your own account.",
  ],
  [
    "deidentify_storage_unavailable",
    "deleteAccount",
    "Penyimpanan berkas tidak tersedia. Coba lagi nanti.",
    "File storage is not available. Try again later.",
  ],
  [
    "deidentify_storage_failed",
    "deleteAccount",
    "Sebagian berkas gagal dihapus. Jalankan lagi untuk menyelesaikan.",
    "Some files could not be deleted. Run this again to finish.",
  ],
  [
    "deidentify_rehearsal_failed",
    "deleteAccount",
    "Penghapusan tidak dapat diproses. Tidak ada data yang diubah. Laporkan ke tim teknis.",
    "The deletion could not be processed. No data was changed. Report this to the technical team.",
  ],
];

// A code without a sentence gets the fallback of the control that received it.
const FALLBACKS: [control: Control, indonesian: string, english: string][] = [
  [
    "userLookup",
    "Pencarian pengguna gagal. Coba lagi.",
    "Could not search for the user. Try again.",
  ],
  [
    "institutionLookup",
    "Pencarian institusi gagal. Coba lagi.",
    "Could not search for the institution. Try again.",
  ],
  [
    "competitionLookup",
    "Pencarian lomba gagal. Coba lagi.",
    "Could not search for the competition. Try again.",
  ],
  [
    "suspendUser",
    "Pengguna gagal ditangguhkan. Coba lagi.",
    "Could not suspend the user. Try again.",
  ],
  [
    "liftUser",
    "Penangguhan gagal dicabut. Coba lagi.",
    "Could not lift the suspension. Try again.",
  ],
  [
    "suspendInstitution",
    "Institusi gagal ditangguhkan. Coba lagi.",
    "Could not suspend the institution. Try again.",
  ],
  [
    "restoreInstitution",
    "Institusi gagal dipulihkan. Coba lagi.",
    "Could not restore the institution. Try again.",
  ],
  ["loadNotes", "Catatan gagal dimuat. Coba lagi.", "Could not load the notes. Try again."],
  ["addNote", "Catatan gagal ditambahkan. Coba lagi.", "Could not add the note. Try again."],
  ["editNote", "Catatan gagal disimpan. Coba lagi.", "Could not save the note. Try again."],
  [
    "raiseLevel",
    "Tingkat rekruter gagal dinaikkan. Coba lagi.",
    "Could not raise the recruiter level. Try again.",
  ],
  [
    "removeTrust",
    "Status tepercaya gagal dicabut. Coba lagi.",
    "Could not remove the trusted status. Try again.",
  ],
  [
    "deleteAccount",
    "Data akun gagal dihapus. Muat ulang halaman lalu periksa statusnya.",
    "Could not delete the account data. Reload the page, then check its status.",
  ],
];

describe("every refusal in both languages", () => {
  const driveInBothLanguages = async (
    control: Control,
    code: string,
    indonesian: string,
    english: string,
  ) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      const dialog = await CONTROLS[control](language, () => refused(code));
      await expectRefusal(dialog, sentence);
      reset();
    }
  };

  it("covers every code that has a sentence", () => {
    const codesOf = (rows: RefusalRow[]) => rows.map(([code]) => code).sort();

    expect(codesOf(OPERATOR_REFUSALS)).toEqual(Object.keys(MODERATION_WORDS.id.refusals).sort());
    expect(codesOf(DEIDENTIFY_REFUSALS)).toEqual(
      Object.keys(MODERATION_WORDS.id.deidentify.refusals).sort(),
    );
  });

  it.each([...OPERATOR_REFUSALS, ...DEIDENTIFY_REFUSALS])(
    "%s through %s",
    async (code, control, indonesian, english) => {
      await driveInBothLanguages(control, code, indonesian, english);
    },
  );

  it.each(FALLBACKS)("a code without a sentence through %s", async (control, id, en) => {
    await driveInBothLanguages(control, "unlisted_code", id, en);
  });
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("a change of the language", () => {
  it("keeps the account, its open note and its pop-up, and reads nothing again", async () => {
    answers.notesRead = () => json({ notes: [noteFixture] });
    await showAccount("id");
    press("Edit catatan ini", await noteList());
    press("Hapus data akun");
    const requestsBefore = sent.length;

    changeLanguage("en");
    await settle();

    expect(sent).toHaveLength(requestsBefore);
    const dialog = screen.getByRole("alertdialog");
    expect(textsOf("label", dialog)).toEqual([
      "Type the username of the account to confirm: bela_rahma * (required)",
      "Reason * (required)",
    ]);
    expect(screen.getByRole("textbox", { name: "Edit note" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Internal notes" })).toBeTruthy();
    expect(textsOf(".moderation-meta .status-badge")).toEqual(["Recruiter", "Active"]);
  });

  it("keeps the institution and the typed note, and reads nothing again", async () => {
    await showInstitution("id");
    typeInto(screen.getByRole("textbox", { name: "Tambah catatan internal" }), "Draf catatan");
    await settle();
    const requestsBefore = sent.length;

    changeLanguage("en");
    await settle();

    expect(sent).toHaveLength(requestsBefore);
    const field = screen.getByRole("textbox", { name: "Add an internal note" });
    expect((field as HTMLInputElement).value).toBe("Draf catatan");
    expect(textsOf(".moderation-meta .status-badge")).toEqual(["Verified", "Active"]);
  });

  it("keeps the competition and its log, and reads nothing again", async () => {
    answers.removals = () => json({ removals: [removalFixture], hasMore: false, page: 1 });
    showConsole("id");
    fillCompetitionSearch("id");
    await screen.findByText("Rina Wulandari");
    const requestsBefore = sent.length;

    changeLanguage("en");
    await settle();

    expect(sent).toHaveLength(requestsBefore);
    expect(screen.getByText("Rina Wulandari")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Participant removals" })).toBeTruthy();
  });

  it("keeps the open suggestions, and reads nothing again", async () => {
    answers.suggestions = () =>
      json({ suggestions: [{ email: "budi@example.test", name: "Budi", username: "budi_s" }] });
    showConsole("id");
    const field = screen.getByRole("combobox", { name: "Email atau username" });
    fireEvent.focus(field);
    typeInto(field, "bud");
    await screen.findByRole("option");
    const requestsBefore = sent.length;

    changeLanguage("en");
    await settle();

    expect(sent).toHaveLength(requestsBefore);
    expect(screen.getByRole("listbox", { name: "Email or username" })).toBeTruthy();
    expect(textsOf(".search-suggest-kind")).toEqual(["Account"]);
  });

  const NETWORK = "Something went wrong with the network.";

  it.each([
    ["userLookup", NETWORK],
    ["institutionLookup", NETWORK],
    ["competitionLookup", NETWORK],
    ["suspendUser", NETWORK],
    ["suspendInstitution", NETWORK],
    ["loadNotes", "Something went wrong with the network while loading the notes."],
    ["addNote", "Something went wrong with the network while adding the note."],
    ["editNote", "Something went wrong with the network while saving."],
    ["raiseLevel", NETWORK],
    ["removeTrust", NETWORK],
    ["deleteAccount", NETWORK],
  ] as const)(
    "says a failure of %s in the language shown when it happens",
    async (control, sentence) => {
      let fail: () => void = () => {};
      const pending: Answer = () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error("offline"));
        });
      const dialog = await CONTROLS[control]("id", pending);

      changeLanguage("en");
      await act(async () => fail());

      await expectRefusal(dialog, sentence);
    },
  );
});

describe("the heading of the moderation page", () => {
  it.each([
    [
      "id",
      "Moderasi & dukungan",
      "Cari pengguna atau institusi untuk menangguhkan, memulihkan, dan menambah catatan internal. Cari lomba untuk membaca log penghapusan pesertanya.",
    ],
    [
      "en",
      "Moderation & support",
      "Search for a user or an institution to suspend, restore and add internal notes. Search for a competition to read its participant removal log.",
    ],
  ] as const)("holds the title and the description in %s", async (language, title, description) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);
    const page = await AdminModerationPage({});

    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    expect(textsOf(".page-heading-description")).toEqual([description]);
  });
});

describe("a refusal that any route can send, on the moderation page", () => {
  const ENDED = "Your session has ended. Sign in again, then try again.";

  it("answers a note in English", async () => {
    await showAccount("en");
    answers.noteAdd = () => refused("unauthenticated", 401);

    addNote("en");

    await waitForToast("error", ENDED);
  });

  it("answers a deletion of account data in English", async () => {
    answers.action = () => refused("unauthenticated", 401);

    const dialog = await confirmDeletion("en");

    await waitFor(() => expect(dialog.textContent).toContain(ENDED));
  });
});

describe("what a deletion wrote, on the moderation page", () => {
  const SUSPENDED_AT = "2027-01-02T00:00:00.000Z";

  const showDeletedAccount = (language: AppLanguage) =>
    showAccount(language, {
      name: "Akun dihapus",
      suspendedAt: SUSPENDED_AT,
      suspensionReason: "Akun dihapus atas permintaan pemilik",
    });

  const answerDeletedInstitution = () => {
    const institution = institutionFixture({
      name: "Institusi dihapus",
      suspendedAt: SUSPENDED_AT,
      suspensionReason: "Pemilik akun meminta penghapusan data",
    });
    answers.institutionLookup = () => json({ institution });
  };

  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("heads a deleted account in %s", async (language, name) => {
    await showDeletedAccount(language);

    expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
  });

  it.each([
    ["id", "Alasan penangguhan: Akun dihapus atas permintaan pemilik"],
    ["en", "Reason for the suspension: Account deleted at the request of its owner"],
  ] as const)("gives the reason of a deleted account in %s", async (language, reasonLine) => {
    await showDeletedAccount(language);

    expect(screen.getByText(reasonLine)).toBeTruthy();
  });

  it.each([
    ["id", "— Akun dihapus ·"],
    ["en", "— Deleted account ·"],
  ] as const)("signs a note of a deleted account in %s", async (language, authorLead) => {
    answers.notesRead = () => json({ notes: [{ ...noteFixture, createdByName: "Akun dihapus" }] });

    await showAccount(language);

    const note = await noteList();
    expect(note.textContent).toContain(authorLead);
  });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("heads a deleted institution in %s", async (language, name) => {
    answerDeletedInstitution();

    showConsole(language, institutionProps);

    expect(await screen.findByRole("heading", { level: 2, name })).toBeTruthy();
  });

  it.each([
    ["id", "Alasan penangguhan: Pemilik akun meminta penghapusan data"],
    ["en", "Reason for the suspension: The account owner asked for the data to be deleted"],
  ] as const)("gives the reason of a deleted institution in %s", async (language, reasonLine) => {
    answerDeletedInstitution();

    showConsole(language, institutionProps);

    expect(await screen.findByText(reasonLine)).toBeTruthy();
  });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)(
    "names the deleted institution of a competition in %s",
    async (language, institutionName) => {
      answers.competitionLookup = () =>
        json({ competition: { ...competitionFixture, institutionName: "Institusi dihapus" } });
      showConsole(language);

      fillCompetitionSearch(language);

      const title = await screen.findByRole("heading", { level: 2, name: "Seed Design Sprint" });
      const card = title.closest("section") as HTMLElement;
      expect(within(card).getByText(institutionName)).toBeTruthy();
    },
  );
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

const openTrustRemoval = async (language: AppLanguage): Promise<HTMLElement> => {
  await showAccount(language, { recruiterVerificationTier: "elevated" });
  press(MODERATION_WORDS[language].trustRemoval.buttonName);
  return screen.getByRole("alertdialog");
};

describe("the note on which language to write in, on the moderation console", () => {
  it("describes the reason of removing the trusted status, beside its help", async () => {
    const dialog = await openTrustRemoval("en");

    const help = MODERATION_WORDS.en.trustRemoval.reasonHelp;
    const description = `${help} ${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
  });

  it("leaves that reason with its help alone on an Indonesian page", async () => {
    const dialog = await openTrustRemoval("id");

    const description = `${MODERATION_WORDS.id.trustRemoval.reasonHelp} 0 / 1000`;
    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
  });
});
