// @vitest-environment jsdom

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionError } from "@/server/competitions/competition-core";
import { readRequestLanguage } from "@/server/language/request-language";
import ParticipantsPage from "./page";

const {
  mockListCompetitionParticipants,
  mockListDocumentRequestsForCompetition,
  mockListDocumentRequestTargets,
  mockListUnmetDocumentRegistrations,
  mockAssertInstitutionNotSuspended,
  mockGetCompetitionIdentity,
  mockLoadHostedCategories,
  mockResolveRequestedCabang,
  mockCabangResultsPublishButton,
  mockLoadCompetitionPricing,
} = vi.hoisted(() => ({
  mockListCompetitionParticipants: vi.fn(),
  mockListDocumentRequestsForCompetition: vi.fn(),
  mockListDocumentRequestTargets: vi.fn(),
  mockListUnmetDocumentRegistrations: vi.fn(),
  mockAssertInstitutionNotSuspended: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockLoadHostedCategories: vi.fn(),
  mockResolveRequestedCabang: vi.fn(),
  mockCabangResultsPublishButton: vi.fn(),
  mockLoadCompetitionPricing: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/institution/komunitas-pena/competitions/lomba/participants",
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { id: "user-7" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
// The reader of these pages holds no entry.
vi.mock("@/server/participants/competition-entry-reads", () => ({
  holdsEntryInCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(async () => ({ institutionId: "inst-1" })),
}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({
  loadHostedCategories: mockLoadHostedCategories,
  resolveRequestedCabang: mockResolveRequestedCabang,
}));
vi.mock("@/server/competitions/competition-participation-service", () => ({
  getCabangParticipationSummary: vi.fn(async () => null),
}));
vi.mock("@/components/institution/cabang-participation-panel", () => ({
  CabangParticipationPanel: () => null,
}));
vi.mock("@/components/institution/cabang-results-publish-button", () => ({
  CabangResultsPublishButton: (props: Record<string, unknown>) => {
    mockCabangResultsPublishButton(props);
    return null;
  },
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: mockGetCompetitionIdentity,
  loadCompetitionPricing: mockLoadCompetitionPricing,
}));
vi.mock("@/server/participants/participant-service", () => ({
  listCompetitionParticipants: mockListCompetitionParticipants,
  PARTICIPANTS_PAGE_SIZE: 20,
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForCompetition: mockListDocumentRequestsForCompetition,
  listDocumentRequestTargets: mockListDocumentRequestTargets,
  listUnmetDocumentRegistrations: mockListUnmetDocumentRegistrations,
}));
vi.mock("@/server/competitions/competition-access", () => ({
  assertInstitutionNotSuspended: mockAssertInstitutionNotSuspended,
}));

const DAY_MS = 24 * 60 * 60 * 1000;

const participantOf = (overrides: Record<string, unknown>) => ({
  registrationId: "reg-1",
  registrationType: "individual",
  status: "confirmed",
  removedByHost: false,
  paymentState: "not_required",
  registeredAt: "2027-01-04T03:00:00.000Z",
  candidate: { userId: "user-1", displayName: "Rina", username: "rina" },
  team: null,
  submission: null,
  internalReviewStatus: "pending_review",
  internalNotes: null,
  ...overrides,
});

const TEAM = {
  teamId: "team-1",
  teamName: "Alpha",
  captainDisplayName: "Budi",
  activeMemberCount: 1,
  members: [{ userId: "u-1", displayName: "Budi", username: "budi", isCaptain: true }],
  pendingTeammates: [
    { invitationId: "inv-1", username: "dewi_lomba" },
    { invitationId: "inv-2", username: null },
  ],
};

const listOf = (participants: unknown[], totalCount = participants.length) => ({
  participants,
  counts: { total: 3, confirmed: 1, cancelled: 1, removed: 1, withSubmissions: 1 },
  pagination: { page: 1, totalPages: 1, totalCount },
});

const requestOf = (registrationId: string, status: string) => ({
  registrationId,
  dueAt: new Date(Date.now() + 30 * DAY_MS),
  display: { status, isOverdue: false, isLate: false },
});

const showPage = async (
  searchParams: Record<string, string> = {},
  language: AppLanguage = "en",
) => {
  const page = await ParticipantsPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi",
    }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  mockGetCompetitionIdentity.mockResolvedValue({
    id: "comp-1",
    title: "Lomba Puisi",
    status: "published",
    registrationEndAt: new Date(Date.now() + DAY_MS),
    eventStartAt: new Date(Date.now() + 7 * DAY_MS),
    eventEndAt: null,
  });
  mockLoadHostedCategories.mockResolvedValue([]);
  mockResolveRequestedCabang.mockResolvedValue({ kind: "no_cabang" });
  mockLoadCompetitionPricing.mockResolvedValue({ feeAmount: 50000 });
  mockListCompetitionParticipants.mockResolvedValue(listOf([]));
  mockListDocumentRequestsForCompetition.mockResolvedValue([]);
  mockListDocumentRequestTargets.mockResolvedValue([]);
  mockListUnmetDocumentRegistrations.mockResolvedValue([]);
  mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the participant list on an English page", () => {
  it("names the heading, the back arrow, the summary, the exports and the payment link", async () => {
    await showPage();

    expect(screen.getByRole("heading", { name: "Participants of Lomba Puisi" })).toBeTruthy();
    expect(screen.getByText("Review registrations, submissions and results.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Lomba Puisi" })).toBeTruthy();
    const summary = screen.getByRole("region", { name: "Participant summary" });
    const terms = Array.from(summary.querySelectorAll("dt"), (term) => term.textContent);
    expect(terms).toEqual(["Total", "Confirmed", "Canceled", "Removed", "With a submission"]);
    const exports = screen.getByRole("navigation", { name: "Export" });
    const links = within(exports)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(links).toEqual(["Registered participants", "Submissions", "Results"]);
    expect(screen.getByRole("link", { name: "Payment verification" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Participant list" })).toBeTruthy();
  });

  it.each([
    [
      "four figures without the number of submissions",
      { total: 3, confirmed: 1, cancelled: 1, removed: 1 },
      ["Total", "Confirmed", "Canceled", "Removed"],
      ["3", "1", "1", "1"],
    ],
    [
      "five figures with it, 0 as 0",
      { total: 0, confirmed: 0, cancelled: 0, removed: 0, withSubmissions: 0 },
      ["Total", "Confirmed", "Canceled", "Removed", "With a submission"],
      ["0", "0", "0", "0", "0"],
    ],
  ])("shows %s", async (_case, counts, terms, values) => {
    mockListCompetitionParticipants.mockResolvedValue({ ...listOf([]), counts });

    await showPage();

    const summary = screen.getByRole("region", { name: "Participant summary" });
    const shownTerms = Array.from(summary.querySelectorAll("dt"), (term) => term.textContent);
    const shownValues = Array.from(summary.querySelectorAll("dd"), (value) => value.textContent);
    expect(shownTerms).toEqual(terms);
    expect(shownValues).toEqual(values);
  });

  it("says why the exports are withheld", async () => {
    mockAssertInstitutionNotSuspended.mockRejectedValue(
      new CompetitionError("institution_suspended", 403, "x"),
    );

    await showPage();

    expect(
      screen.getByText("Data export is not available while the institution is suspended."),
    ).toBeTruthy();
  });

  it("names each column, status and row control", async () => {
    mockListCompetitionParticipants.mockResolvedValue(
      listOf([
        participantOf({ registrationId: "reg-1", submission: { version: 1 } }),
        participantOf({ registrationId: "reg-2", status: "cancelled" }),
        participantOf({ registrationId: "reg-3", status: "cancelled", removedByHost: true }),
        participantOf({
          registrationId: "reg-4",
          registrationType: "team",
          candidate: null,
          team: TEAM,
        }),
        participantOf({ registrationId: "reg-5", candidate: null }),
      ]),
    );
    mockListDocumentRequestsForCompetition.mockResolvedValue([
      requestOf("reg-1", "requested"),
      requestOf("reg-2", "unfulfilled"),
      requestOf("reg-3", "submitted"),
      requestOf("reg-4", "accepted"),
      requestOf("reg-5", "rejected"),
    ]);

    await showPage();

    const table = screen.getByRole("region", { name: "Participants" });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Participant",
      "Type",
      "Status",
      "Members",
      "Submission",
      "Notes",
      "Documents",
      "Registered",
    ]);
    for (const text of [
      "Confirmed",
      "Canceled",
      "Removed",
      "Individual",
      "Team",
      "Uploaded",
      "None",
      "Waiting for review",
      "Requested",
      "Not provided",
      "Accepted",
      "Rejected",
    ]) {
      expect(within(table).getAllByText(text).length, text).toBeGreaterThan(0);
    }
    expect(
      within(table).getAllByRole("link", { name: "Review the registration of Rina" }),
    ).toHaveLength(3);
    expect(
      within(table).getByRole("link", { name: "Review the registration of Participant" }),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("5 participants");
    fireEvent.click(within(table).getByRole("button", { name: /Members of Alpha/ }));
    expect(screen.getByText("Budi (Captain)")).toBeTruthy();
    expect(screen.getByText("dewi_lomba (not joined yet)")).toBeTruthy();
    expect(screen.getByText("Invited by email, no account yet")).toBeTruthy();
  });

  it("says that the account of a captain is deleted", async () => {
    const deletedCaptain = { ...TEAM.members[0], accountDeleted: true };
    mockListCompetitionParticipants.mockResolvedValue(
      listOf([
        participantOf({
          registrationType: "team",
          candidate: null,
          team: { ...TEAM, members: [deletedCaptain] },
        }),
      ]),
    );

    await showPage();
    fireEvent.click(screen.getByRole("button", { name: /Members of Alpha/ }));

    expect(screen.getByText("This account has been deleted. (Captain)")).toBeTruthy();
  });

  it("names the page controls of a long list", async () => {
    mockListCompetitionParticipants.mockResolvedValue({
      ...listOf([participantOf({})]),
      pagination: { page: 1, totalPages: 3, totalCount: 45 },
    });

    await showPage();

    expect(screen.getByRole("navigation", { name: "Participant pages" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("45 participants");
  });

  it("counts one participant in the singular and names the paid states of a branch", async () => {
    mockLoadHostedCategories.mockResolvedValue([
      {
        id: "cat_1",
        title: "Fisika",
        feeWaves: [{ amount: 50000, endsOn: null }],
        registrationEnd: null,
      },
      { id: "cat_2", title: "Kimia", feeWaves: [], registrationEnd: null },
    ]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    mockListCompetitionParticipants.mockResolvedValue(
      listOf([participantOf({ paymentState: "paid" })]),
    );

    await showPage({ cabang: "cat_1" });

    expect(
      screen.getByText(
        "Branch Fisika in Lomba Puisi. Review registrations, submissions and results.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Lomba Puisi" })).toBeTruthy();
    const table = screen.getByRole("region", { name: "Participants" });
    expect(within(table).getByRole("columnheader", { name: "Payment" })).toBeTruthy();
    expect(within(table).getByText("Paid")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("1 participant");
  });

  it("names an unpaid registration of a paid branch", async () => {
    mockLoadHostedCategories.mockResolvedValue([
      {
        id: "cat_1",
        title: "Fisika",
        feeWaves: [{ amount: 50000, endsOn: null }],
        registrationEnd: null,
      },
    ]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    mockListCompetitionParticipants.mockResolvedValue(
      listOf([participantOf({ paymentState: "unpaid" })]),
    );

    await showPage();

    expect(
      within(screen.getByRole("region", { name: "Participants" })).getByText("Not paid"),
    ).toBeTruthy();
    expect(mockCabangResultsPublishButton).toHaveBeenCalledWith(
      expect.objectContaining({
        publishWaitMessage: "All results can be published at once after the event ends.",
      }),
    );
  });

  it("hands no wait message once the event has ended", async () => {
    mockLoadHostedCategories.mockResolvedValue([
      { id: "cat_1", title: "Fisika", feeWaves: [], registrationEnd: null },
    ]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    mockGetCompetitionIdentity.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Puisi",
      status: "published",
      eventStartAt: new Date(Date.now() - 7 * DAY_MS),
      eventEndAt: new Date(Date.now() - DAY_MS),
    });

    await showPage();

    expect(mockCabangResultsPublishButton).toHaveBeenCalledWith(
      expect.objectContaining({ publishWaitMessage: null }),
    );
  });

  it("says the list is empty", async () => {
    await showPage();

    expect(screen.getByText("No participants yet")).toBeTruthy();
    expect(screen.getByText("Participants will appear here after someone registers.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("0 participants");
  });

  it("says nothing matches and offers to clear the filters", async () => {
    await showPage({ q: "zzz" });

    expect(screen.getByText("No matching participants yet")).toBeTruthy();
    expect(
      screen.getByText("Try changing the search or the filters to see other participants."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" })).toBeTruthy();
  });

  it.each([
    [
      new Date(Date.now() + 7 * DAY_MS),
      "Check these documents, then remove participants who do not meet the requirements before the event starts.",
    ],
    [
      new Date(Date.now() - DAY_MS),
      "The event has started. Participants can no longer be removed.",
    ],
  ])("lists the documents not provided (event start %s)", async (eventStartAt, sentence) => {
    mockGetCompetitionIdentity.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Puisi",
      status: "published",
      eventStartAt,
    });
    mockListUnmetDocumentRegistrations.mockResolvedValue([
      {
        teamName: null,
        members: [
          {
            registrationId: "reg-1",
            name: "Rina",
            documents: [{ title: "Kartu pelajar", status: "rejected" }],
          },
        ],
      },
    ]);

    await showPage();

    const section = screen.getByRole("region", { name: "Documents not yet accepted" });
    expect(within(section).getByText(sentence)).toBeTruthy();
    expect(within(section).getByText("Kartu pelajar")).toBeTruthy();
    expect(within(section).getByText("Rejected")).toBeTruthy();
  });

  it.each([
    ["a refusal", async () => new Response("{}", { status: 500 })],
    [
      "a lost connection",
      async (): Promise<Response> => {
        throw new TypeError("offline");
      },
    ],
  ])("says an export failed on %s", async (_case, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    await showPage();

    fireEvent.click(screen.getByRole("link", { name: "Results" }));

    expect(await screen.findByText("Could not download the export. Try again.")).toBeTruthy();
  });
});

describe("the name of an exported file", () => {
  it.each([
    ["Registered participants", "pendaftar.csv"],
    ["Submissions", "karya.csv"],
    ["Results", "hasil.csv"],
  ])("stays as it is for %s when the server names none", async (linkName, fileName) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("a,b")),
    );
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: vi.fn() });
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      if (this.download) saved.push(this.download);
    });
    await showPage();

    fireEvent.click(screen.getByRole("link", { name: linkName }));

    await vi.waitFor(() => expect(saved).toEqual([fileName]));
    click.mockRestore();
  });
});

describe("a deleted account on the participant list", () => {
  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("is searched by its name in %s", async (language, typed) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);

    await showPage({ q: typed }, language);

    const filters = mockListCompetitionParticipants.mock.calls[0]?.[3];
    expect(filters.candidateNamesNamedByText).toEqual(["Akun dihapus"]);
  });

  it.each([
    ["id", "Akun dihapus", "Tinjau pendaftaran Akun dihapus"],
    ["en", "Deleted account", "Review the registration of Deleted account"],
  ] as const)("is named in its row in %s", async (language, shownName, spokenName) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);
    const candidate = { userId: "user-1", displayName: "Akun dihapus", username: "deleted-user-1" };
    mockListCompetitionParticipants.mockResolvedValue(listOf([participantOf({ candidate })]));

    await showPage({}, language);

    expect(screen.getByRole("link", { name: spokenName }).textContent).toBe(shownName);
  });

  it.each([
    ["id", "Akun dihapus", "Dokumen belum terpenuhi"],
    ["en", "Deleted account", "Documents not yet accepted"],
  ] as const)(
    "is named among the missing documents in %s",
    async (language, shownName, heading) => {
      vi.mocked(readRequestLanguage).mockResolvedValue(language);
      const member = {
        registrationId: "reg-1",
        name: "Akun dihapus",
        documents: [{ title: "Kartu pelajar", status: "rejected" }],
      };
      mockListUnmetDocumentRegistrations.mockResolvedValue([{ teamName: null, members: [member] }]);

      await showPage({}, language);

      const section = screen.getByRole("region", { name: heading });
      expect(within(section).getByRole("link").textContent).toBe(shownName);
    },
  );
});
