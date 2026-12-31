// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { readRequestLanguage } from "@/server/language/request-language";

const {
  mockRequireRolePage,
  mockReadHostStatusForAccount,
  mockReadHostDashboard,
  mockGetCandidateProfile,
  mockReadAccountNameByUserId,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockReadHostStatusForAccount: vi.fn(),
  mockReadHostDashboard: vi.fn(),
  mockGetCandidateProfile: vi.fn(),
  mockReadAccountNameByUserId: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  usePathname: () => "/recruiter-dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/candidate/candidate-profile-service", () => ({
  getCandidateProfile: mockGetCandidateProfile,
}));
vi.mock("@/server/user-profile/profile-service", () => ({
  readAccountNameByUserId: mockReadAccountNameByUserId,
}));
vi.mock("@/server/host-trust/host-check-service", () => ({
  readHostStatusForAccount: mockReadHostStatusForAccount,
}));
vi.mock("@/server/host-dashboard/host-dashboard-service", () => ({
  readHostDashboard: mockReadHostDashboard,
}));

import RecruiterDashboardPage from "./page";

const NOW = new Date("2026-12-16T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number): Date => new Date(NOW.getTime() + days * DAY_MS);

const INSTITUTION = {
  institutionId: "inst-1",
  slug: "seed-academy",
  displayName: "Seed Academy",
  about: null,
  description: null,
  role: "institution_owner",
  isOwner: true,
  staffCount: 3,
  isSuspended: false,
  hasFrozenCompetition: false,
  nameProofDueAt: null,
  logoUrl: null,
  bannerUrl: null,
};

const lombaOf = (patch: Record<string, unknown> = {}) => ({
  id: "lomba-1",
  slug: "lomba-esai",
  title: "Lomba Esai",
  status: "published",
  institutionId: "inst-1",
  registrationEndAt: daysFromNow(3),
  eventStartAt: daysFromNow(10),
  eventEndAt: daysFromNow(11),
  resultAnnouncementAt: daysFromNow(20),
  cancelledAt: null,
  hasPublishedResult: false,
  participantCount: 12,
  newestRegistrationAt: daysFromNow(-2),
  awaitingProofCount: 0,
  newestAwaitingProofAt: null,
  submittedDocumentCount: 0,
  newestSubmittedDocumentAt: null,
  staffCheck: null,
  cabang: [],
  ...patch,
});

type DashboardReads = {
  institutions?: unknown[];
  lomba?: unknown[];
  hostStatus?: unknown;
  profile?: { fullName: string } | null;
};

const renderDashboard = async ({
  institutions = [INSTITUTION],
  lomba = [],
  hostStatus = { state: "trusted" },
  profile = { fullName: "Sari Wulandari" },
}: DashboardReads = {}) => {
  mockReadHostStatusForAccount.mockResolvedValue(hostStatus);
  mockReadHostDashboard.mockResolvedValue({
    institutions,
    institutionIdsWithDocumentsInReview: [],
    lomba,
  });
  mockGetCandidateProfile.mockResolvedValue(profile);
  const page = await RecruiterDashboardPage();
  return render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const summaryText = () => document.querySelector(".dashboard-summary")?.textContent;

const regionNamed = (name: string) => screen.getByRole("region", { name });

// A title also stands in the task list, so a row is found inside the competition section.
const rowOf = (title: string) => {
  const section = document.querySelector("section.registration-table") as HTMLElement;
  const cell = within(section).getByText(title, { selector: ".registration-table-title" });
  return cell.closest("tr") as HTMLElement;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  mockRequireRolePage.mockResolvedValue({ user: { id: "user_host" } });
  mockReadAccountNameByUserId.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the opening of the organizer dashboard in English", () => {
  it("greets by first name", async () => {
    await renderDashboard();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Hi, Sari.");
  });

  it("greets without a name when there is none", async () => {
    await renderDashboard({ profile: null });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Hi.");
  });

  it("counts one task and names the nearest deadline", async () => {
    await renderDashboard({ lomba: [lombaOf({ awaitingProofCount: 1 })] });

    expect(summaryText()).toBe(
      "1 thing is waiting for you. Coming up: registration for Lomba Esai closes Saturday (19 Dec).",
    );
  });

  it("counts several tasks", async () => {
    const lomba = lombaOf({ awaitingProofCount: 4, submittedDocumentCount: 2 });

    await renderDashboard({ lomba: [lomba] });

    expect(summaryText()).toContain("2 things are waiting for you. ");
  });

  it("says that no deadline is near", async () => {
    await renderDashboard();

    expect(summaryText()).toBe("No deadlines in the next two weeks.");
  });
});

describe("the tasks on the organizer dashboard in English", () => {
  const everyKindOfTask: DashboardReads = {
    institutions: [{ ...INSTITUTION, nameProofDueAt: daysFromNow(5) }],
    hostStatus: { state: "not_trusted" },
    lomba: [
      lombaOf({
        staffCheck: "turned_down",
        resultAnnouncementAt: daysFromNow(-1),
        awaitingProofCount: 4,
        submittedDocumentCount: 2,
      }),
    ],
  };

  it("shows each kind of task with its open link", async () => {
    await renderDashboard(everyKindOfTask);

    const tasks = within(regionNamed("Needs action"));
    const linkNames = tasks.getAllByRole("link").map((link) => link.getAttribute("aria-label"));
    expect(linkNames).toEqual([
      "Open: Result not published yet, Lomba Esai",
      "Open: Send the name proof of the institution, Seed Academy",
      "Open: Draft returned by staff, Lomba Esai",
      "Open: 4 proofs of transfer waiting for a decision, Lomba Esai",
      "Open: 2 participant documents waiting to be checked, Lomba Esai",
      "Open: Confirm your organization email so your competitions go live right away",
    ]);
    expect(tasks.getAllByRole("link")[0]?.textContent).toBe("Open");
    const dueTexts = tasks
      .getAllByRole("listitem")
      .map((row) => row.querySelector(".host-task-due")?.textContent)
      .filter(Boolean);
    expect(dueTexts).toEqual(["since 15 Dec 2026", "before 21 Dec 2026"]);
  });

  it("opens and folds the tasks past the sixth", async () => {
    const second = lombaOf({ id: "lomba-2", title: "Debat", awaitingProofCount: 1 });

    await renderDashboard({ ...everyKindOfTask, lomba: [...everyKindOfTask.lomba!, second] });

    fireEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByRole("button", { name: "Show fewer" })).toBeTruthy();
  });

  it("says that nothing waits", async () => {
    await renderDashboard({ lomba: [lombaOf()] });

    expect(screen.getByRole("heading", { name: "Needs action" })).toBeTruthy();
    expect(screen.getByText("Nothing is waiting for you")).toBeTruthy();
    expect(
      screen.getByText(
        "Proofs of transfer, participant documents and results that need your action will appear here.",
      ),
    ).toBeTruthy();
  });

  it("says that no deadline is coming", async () => {
    await renderDashboard();

    expect(screen.getByRole("heading", { name: "Upcoming deadlines" })).toBeTruthy();
    expect(screen.getByText("No upcoming deadlines")).toBeTruthy();
    expect(screen.getByText("Publish a competition to see its deadlines here.")).toBeTruthy();
  });
});

describe("the competition table of the organizer dashboard in English", () => {
  const suspended = {
    ...INSTITUTION,
    institutionId: "inst-2",
    slug: "old-club",
    displayName: "Old Club",
    isSuspended: true,
  };
  const everyStatus: DashboardReads = {
    institutions: [INSTITUTION, suspended],
    lomba: [
      lombaOf({
        id: "a",
        title: "Proofs",
        participantCount: 1234,
        awaitingProofCount: 1,
        newestAwaitingProofAt: daysFromNow(-1),
      }),
      lombaOf({
        id: "b",
        title: "Documents",
        status: "draft",
        submittedDocumentCount: 1,
        newestSubmittedDocumentAt: daysFromNow(-1),
      }),
      lombaOf({ id: "c", title: "Canceled one", cancelledAt: daysFromNow(-1) }),
      lombaOf({
        id: "d",
        title: "Finished one",
        registrationEndAt: daysFromNow(-9),
        eventStartAt: daysFromNow(-5),
        eventEndAt: daysFromNow(-4),
        newestRegistrationAt: null,
      }),
      lombaOf({ id: "e", title: "Suspended one", institutionId: "inst-2" }),
    ],
  };

  it("names each status and each activity", async () => {
    await renderDashboard(everyStatus);

    const statusOf = (title: string) => rowOf(title).querySelector(".status-badge")?.textContent;
    expect(statusOf("Proofs")).toBe("Published");
    expect(statusOf("Documents")).toBe("Draft");
    expect(statusOf("Canceled one")).toBe("Canceled");
    expect(statusOf("Finished one")).toBe("Finished");
    expect(statusOf("Suspended one")).toBe("Suspended");

    const activityOf = (title: string) =>
      rowOf(title).querySelector(".registration-table-activity")?.textContent;
    expect(activityOf("Proofs")).toBe("Proof of transfer receivedNew");
    expect(activityOf("Documents")).toBe("Participant document receivedNew");
    expect(activityOf("Canceled one")).toBe("Registration received");
    expect(activityOf("Finished one")).toBeUndefined();
  });

  it("names its columns, its controls and each row", async () => {
    await renderDashboard(everyStatus);

    // The section by its heading, and the frame of the table by its label.
    expect(screen.getAllByRole("region", { name: "Your competitions" })).toHaveLength(2);

    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual([
      "Competition",
      "Status",
      "Date",
      "Participants",
      "Latest activity",
      "Open",
    ]);
    const filter = screen.getByRole("group", { name: "Competition status" });
    expect(within(filter).getByRole("button", { name: "All 5" })).toBeTruthy();
    expect(within(filter).getByRole("button", { name: "Published 4" })).toBeTruthy();
    expect(within(filter).getByRole("button", { name: "Draft 1" })).toBeTruthy();
    expect(within(rowOf("Proofs")).getByText("1,234")).toBeTruthy();
    expect(within(rowOf("Proofs")).getByText("in 3 days")).toBeTruthy();
    expect(within(rowOf("Proofs")).getByRole("link", { name: "Manage Proofs" })).toBeTruthy();
    expect(within(rowOf("Finished one")).getByText("No active deadline")).toBeTruthy();
  });

  it("names the pages of a long table", async () => {
    const lomba = Array.from({ length: 11 }, (_unused, index) => lombaOf({ id: `lomba-${index}` }));

    await renderDashboard({ lomba });

    expect(screen.getByRole("navigation", { name: "Competition pages" })).toBeTruthy();
  });

  it("says that the organizer has no competition", async () => {
    await renderDashboard();

    expect(screen.getByRole("heading", { name: "Your competitions" })).toBeTruthy();
    expect(screen.getByText("No competitions yet")).toBeTruthy();
    expect(
      screen.getByText("Competitions created in your institutions will appear here."),
    ).toBeTruthy();
  });

  it("says that no competition has the chosen status", async () => {
    await renderDashboard({ lomba: [lombaOf()] });

    fireEvent.click(screen.getByRole("button", { name: "Draft 0" }));

    expect(screen.getByText("No competitions with this status")).toBeTruthy();
  });
});

describe("the institutions on the organizer dashboard in English", () => {
  const cardOf = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("shows the role and the members of each institution", async () => {
    const staffed = {
      ...INSTITUTION,
      institutionId: "inst-2",
      slug: "club",
      displayName: "Debate Club",
      role: "institution_staff",
      isOwner: false,
      staffCount: 1,
    };

    await renderDashboard({ institutions: [INSTITUTION, staffed] });

    expect(screen.getByRole("heading", { name: "Your institutions" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create institution" })).toBeTruthy();
    expect(cardOf("Seed Academy").querySelector(".record-meta")?.textContent).toBe(
      "Owner · 3 members",
    );
    expect(cardOf("Debate Club").querySelector(".record-meta")?.textContent).toBe(
      "Staff · 1 member",
    );
  });

  it("marks a suspended institution and links it to its English page", async () => {
    await renderDashboard({ institutions: [{ ...INSTITUTION, isSuspended: true }] });

    const card = cardOf("Seed Academy");
    expect(card.querySelector(".status-badge")?.textContent).toBe("Suspended");
    expect(within(card).getByRole("link").getAttribute("href")).toBe(
      "/en/institution/seed-academy",
    );
  });

  it.each([
    { state: "suspended and frozen", isSuspended: true, hasFrozenCompetition: true },
    { state: "restored and frozen", isSuspended: false, hasFrozenCompetition: true },
    { state: "suspended with nothing frozen", isSuspended: true, hasFrozenCompetition: false },
  ])(
    "says what stays frozen on an institution that is $state",
    async ({ isSuspended, hasFrozenCompetition }) => {
      await renderDashboard({
        institutions: [{ ...INSTITUTION, isSuspended, hasFrozenCompetition }],
      });

      const card = cardOf("Seed Academy");
      const line = within(card).queryByText(
        "Frozen competitions stay frozen until staff lift each one.",
      );
      expect(line !== null).toBe(hasFrozenCompetition);
      expect(within(card).queryByText("Suspended") !== null).toBe(isSuspended);
    },
  );

  it("says that the account is in no institution", async () => {
    await renderDashboard({ institutions: [] });

    expect(screen.getByText("You have not joined any institution yet.")).toBeTruthy();
  });
});
