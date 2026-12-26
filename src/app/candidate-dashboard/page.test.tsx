// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatWib } from "@/lib/dates/date-format";

const {
  mockGetCurrentSession,
  mockGetUnverifiedRoles,
  mockListIndividual,
  mockListTeam,
  mockListSaved,
  mockRedirect,
  mockGetCandidateProfile,
  mockReadAccountNameByUserId,
} = vi.hoisted(() => ({
  mockGetCurrentSession: vi.fn(),
  mockGetUnverifiedRoles: vi.fn(),
  mockListIndividual: vi.fn(),
  mockListTeam: vi.fn(),
  mockListSaved: vi.fn(),
  mockRedirect: vi.fn(),
  mockGetCandidateProfile: vi.fn().mockResolvedValue({ fullName: "Bela Rahma" }),
  mockReadAccountNameByUserId: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
// Render a real <a> so renderToStaticMarkup can assert href attributes.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/auth/role-verification", () => ({ getUnverifiedRoles: mockGetUnverifiedRoles }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// The page reads one paged list of own registrations; the fixtures below stay split by kind and
// are joined here into that list's one page, each with no news.
vi.mock("@/server/candidate-registrations/candidate-registration-service", () => ({
  listCandidateRegistrationsPage: async (userId: string, page: number) => {
    const individual = ((await mockListIndividual(userId)) ?? []) as Record<string, unknown>[];
    const team = ((await mockListTeam(userId)) ?? []) as Record<string, unknown>[];
    const registrations = [
      ...individual.map((reg) => ({
        ...reg,
        registrationType: "individual",
        teamId: null,
        teamName: null,
        teamStatus: null,
        isCaptain: false,
        newestActivity: null,
        unseen: false,
      })),
      ...team.map((reg) => ({
        ...reg,
        registrationType: "team",
        newestActivity: null,
        unseen: false,
      })),
    ];
    return {
      registrations: page === 1 ? registrations : [],
      total: registrations.length,
      unseenCount: 0,
    };
  },
}));
vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  listSavedCompetitions: mockListSaved,
}));
vi.mock("@/server/candidate/candidate-profile-service", () => ({
  getCandidateProfile: mockGetCandidateProfile,
}));
vi.mock("@/server/user-profile/profile-service", () => ({
  readAccountNameByUserId: mockReadAccountNameByUserId,
}));

import CandidateDashboardPage from "@/app/candidate-dashboard/page";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

// ─── shared fixtures ────────────────────────────────────────────────────────

const FUTURE = new Date("2026-12-01T00:00:00.000Z");
const NOW_TS = new Date("2026-06-01T12:00:00.000Z");

const validSession = {
  user: {
    id: "u_candidate",
    email: "c@example.com",
    role: "candidate",
    verifiedRoles: ["candidate"],
  },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const emptySaved = { data: [], meta: { total: 0, page: 1, limit: 5, totalPages: 0 } };

const confirmedIndReg = {
  id: "reg_i1",
  competitionId: "comp_1",
  registrationStatus: "confirmed" as const,
  registeredAt: NOW_TS,
  cancelledAt: null,
  createdAt: NOW_TS,
  competitionTitle: "Hackathon Nasional 2026",
  competitionSlug: "hackathon-2026",
  competitionMode: "individual" as const,
  categoryId: null,
  cabangTitle: null,
  registrationEndAt: FUTURE,
  eventStartAt: FUTURE,
  eventEndAt: FUTURE,
  submissionClosesAt: FUTURE,
  institutionSlug: "ui",
};

const cancelledIndReg = {
  ...confirmedIndReg,
  id: "reg_i2",
  registrationStatus: "cancelled" as const,
  cancelledAt: NOW_TS,
  competitionTitle: "Lomba Lama",
  competitionSlug: "kompetisi-lama",
};

const captainTeamReg = {
  id: "reg_t1",
  competitionId: "comp_2",
  registrationStatus: "confirmed" as const,
  registeredAt: NOW_TS,
  cancelledAt: null,
  createdAt: NOW_TS,
  competitionTitle: "Battle of Minds",
  competitionSlug: "battle-of-minds",
  competitionMode: "team" as const,
  categoryId: null,
  cabangTitle: null,
  registrationEndAt: FUTURE,
  eventStartAt: FUTURE,
  eventEndAt: FUTURE,
  submissionClosesAt: FUTURE,
  institutionSlug: "itb",
  teamId: "team_1",
  teamName: "Regu Alpha",
  teamStatus: "submitted" as const,
  isCaptain: true,
};

const memberTeamReg = {
  ...captainTeamReg,
  id: "reg_t2",
  teamId: "team_2",
  teamName: "Regu Beta",
  isCaptain: false,
};

const savedItem = (n: number, savedStatus: "available" | "unavailable" = "available") => ({
  competitionId: `comp_s${n}`,
  slug: `saved-comp-${n}`,
  title: `Saved Competition ${n}`,
  institutionSlug: "ugm",
  institutionName: "Universitas Gadjah Mada",
  topics: [],
  mode: null,
  registrationEndAt: null,
  savedAt: NOW_TS,
  savedStatus,
});

const setupValidCandidate = () => {
  mockGetCurrentSession.mockResolvedValue(validSession);
  mockGetUnverifiedRoles.mockResolvedValue([]);
};

// ─── GUARD TESTS (Steps 9, 10) ──────────────────────────────────────────────

describe("Step 9 & 10 — Session guard redirects", () => {
  afterEach(() => vi.clearAllMocks());

  it("Step 10 — redirects unauthenticated sessions to sign-in", async () => {
    mockGetCurrentSession.mockResolvedValue(null);
    mockRedirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(CandidateDashboardPage()).rejects.toThrow("NEXT_REDIRECT");
    // F2 (Step 6.5b): unauthenticated guards send users to the login view at /auth/login.
    expect(mockRedirect).toHaveBeenCalledWith(expect.stringContaining("/auth/login"));
  });

  it("Step 9 — redirects recruiter-only session (unverified candidate) to verify-role", async () => {
    mockGetCurrentSession.mockResolvedValue({
      user: {
        id: "u_recruiter",
        email: "r@example.com",
        role: "recruiter",
        verifiedRoles: ["recruiter"],
      },
      expires: new Date(Date.now() + 60_000).toISOString(),
    });
    mockGetUnverifiedRoles.mockResolvedValue(["candidate"]);
    mockRedirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(CandidateDashboardPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith("/auth/verify-role?as=candidate");
  });
});

describe("The greeting name", () => {
  afterEach(() => vi.clearAllMocks());

  it("greets with the account name when there is no profile name and no session name", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);
    mockGetCandidateProfile.mockResolvedValueOnce(null);
    mockReadAccountNameByUserId.mockResolvedValueOnce("Dewi Lestari");

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(mockReadAccountNameByUserId).toHaveBeenCalledWith("u_candidate");
    expect(html).toContain("Halo, Dewi.");
  });

  it("greets with the profile name and does not read the account", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);
    mockGetCandidateProfile.mockResolvedValueOnce({ fullName: "Bela Rahma" });

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(mockReadAccountNameByUserId).not.toHaveBeenCalled();
    expect(html).toContain("Halo, Bela.");
  });
});

// ─── CONTENT RENDERING TESTS (Steps 1, 2, 3, 4, 6, 8, 11) ──────────────────

describe("Content rendering — individual registrations", () => {
  afterEach(() => vi.clearAllMocks());

  it("Step 1 — renders a confirmed individual registration with its title and no status column", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([confirmedIndReg]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Hackathon Nasional 2026");
    expect(html).not.toContain("Terdaftar");
  });

  it("Step 2 — keeps a cancelled registration behind the cancelled toggle", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([confirmedIndReg, cancelledIndReg]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).not.toContain("Lomba Lama");
    expect(html).toContain("Tampilkan 1 pendaftaran yang dibatalkan");
    expect(html).toContain("Hackathon Nasional 2026");
  });
});

describe("Content rendering — team registrations", () => {
  afterEach(() => vi.clearAllMocks());

  it("Step 3 — renders Kapten indicator for a captain team registration", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([captainTeamReg]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Regu Alpha");
    expect(html).toContain("Kapten");
  });

  it("Step 4 — renders Anggota indicator for a non-captain member (no Kapten label)", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([memberTeamReg]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Regu Beta");
    expect(html).toContain("Anggota");
    expect(html).not.toContain("Kapten");
  });

  it("Step 3+4 combined — correct indicator per row when both captain and member rows present", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([captainTeamReg, memberTeamReg]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Kapten");
    expect(html).toContain("Anggota");
    expect(html).toContain("Regu Alpha");
    expect(html).toContain("Regu Beta");
  });
});

describe("Content rendering — registrations by cabang", () => {
  afterEach(() => vi.clearAllMocks());

  const renderWithIndividualRows = async (rows: unknown[]) => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue(rows);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);
    return renderToStaticMarkup(await CandidateDashboardPage());
  };

  it("names the cabang of a registration in a competition of several", async () => {
    const html = await renderWithIndividualRows([
      { ...confirmedIndReg, categoryId: "cat_1", cabangTitle: "Biologi" },
    ]);

    expect(html).toContain('<span class="record-meta">Biologi</span>');
    expect(html).toContain('href="/candidate-dashboard/registrations/reg_i1"');
  });

  it("names the cabang of an upcoming deadline", async () => {
    const html = await renderWithIndividualRows([
      {
        ...confirmedIndReg,
        categoryId: "cat_1",
        cabangTitle: "Biologi",
        registrationEndAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      },
    ]);

    expect(html).toContain(
      '<span class="deadline-timeline-title">Hackathon Nasional 2026 · Biologi</span>',
    );
  });

  it("keeps today's row for a competition of one cabang", async () => {
    const html = await renderWithIndividualRows([
      { ...confirmedIndReg, categoryId: "cat_1", cabangTitle: null },
    ]);

    expect(html).toContain('href="/candidate-dashboard/registrations/reg_i1"');
    expect(html).not.toContain("?cabang=");
    expect(html).not.toContain("Biologi");
  });
});

describe("Saved competitions preview", () => {
  afterEach(() => vi.clearAllMocks());

  it("Step 6 — reads up to 50 saved competitions to find the ones that close soonest", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue({
      data: Array.from({ length: 5 }, (_, i) => savedItem(i + 1)),
      meta: { total: 6, page: 1, limit: 5, totalPages: 2 },
    });

    await CandidateDashboardPage();

    expect(mockListSaved).toHaveBeenCalledWith("u_candidate", { limit: 50 });
  });

  it("renders unavailable saved item as plain text (no broken link)", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue({
      data: [savedItem(1, "unavailable")],
      meta: { total: 1, page: 1, limit: 5, totalPages: 1 },
    });

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Saved Competition 1");
    expect(html).toContain("Tidak tersedia");
    // unavailable item must not render a link to the competition page
    expect(html).not.toContain('href="/competitions/ugm/saved-comp-1"');
  });

  it("renders 'View all' link targeting /saved exactly", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue({
      data: [savedItem(1)],
      meta: { total: 1, page: 1, limit: 5, totalPages: 1 },
    });

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain('href="/saved"');
  });
});

describe("Step 8 — Empty states", () => {
  afterEach(() => vi.clearAllMocks());

  it("renders the three empty state messages when all services return no data", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Tidak ada tenggat mendatang");
    expect(html).toContain("Belum ada pendaftaran");
    expect(html).toContain("Belum ada lomba yang disimpan");
  });

  it("offers no Jelajahi lomba link and hides Lihat semua while every section is empty", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).not.toContain("Jelajahi lomba");
    expect(html).not.toContain("Lihat semua");
  });
});

describe("Step 11 — Link hrefs", () => {
  afterEach(() => vi.clearAllMocks());

  it("individual registration row: the arrow opens the registration's page and the link action opens its Karya tab", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([confirmedIndReg]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain('href="/candidate-dashboard/registrations/reg_i1"');
    expect(html).toContain('href="/candidate-dashboard/registrations/reg_i1?tab=karya"');
    expect(html).not.toContain('href="/competitions/ui/hackathon-2026/registration/"');
    expect(html).not.toContain('href="/competitions/ui/hackathon-2026"');
  });

  it("team registration row: the arrow opens the registration's page and the link action opens its Karya tab", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([captainTeamReg]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain('href="/candidate-dashboard/registrations/reg_t1"');
    expect(html).toContain('href="/candidate-dashboard/registrations/reg_t1?tab=karya"');
    expect(html).not.toContain('href="/competitions/itb/battle-of-minds/registration/"');
    expect(html).not.toContain('href="/competitions/itb/battle-of-minds"');
  });

  describe("submission link action", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const openWindow = {
      eventStartAt: new Date(Date.now() - DAY_MS),
      eventEndAt: new Date(Date.now() + DAY_MS),
      submissionClosesAt: new Date(Date.now() + DAY_MS),
    };

    it("says Kirim karya while the submission window is open", async () => {
      setupValidCandidate();
      mockListIndividual.mockResolvedValue([{ ...confirmedIndReg, ...openWindow }]);
      mockListTeam.mockResolvedValue([]);
      mockListSaved.mockResolvedValue(emptySaved);

      const html = renderToStaticMarkup(await CandidateDashboardPage());

      expect(html).toContain("Kirim karya");
      expect(html).not.toContain("Lihat karya");
    });

    it("keeps the Kirim karya link outside the row's title link", async () => {
      setupValidCandidate();
      mockListIndividual.mockResolvedValue([{ ...confirmedIndReg, ...openWindow }]);
      mockListTeam.mockResolvedValue([]);
      mockListSaved.mockResolvedValue(emptySaved);

      const html = renderToStaticMarkup(await CandidateDashboardPage());

      const titleLinkStart = html.indexOf('<a href="/candidate-dashboard/registrations/reg_i1"');
      expect(titleLinkStart).toBeGreaterThan(-1);
      const titleLinkEnd = html.indexOf("</a>", titleLinkStart);
      const titleLinkMarkup = html.slice(titleLinkStart, titleLinkEnd);
      expect(titleLinkMarkup).not.toContain("Kirim karya");
      expect(html).toContain("Kirim karya");
    });

    it("says Lihat karya once the submission window has closed", async () => {
      setupValidCandidate();
      mockListIndividual.mockResolvedValue([
        {
          ...confirmedIndReg,
          eventStartAt: new Date(Date.now() - 3 * DAY_MS),
          eventEndAt: new Date(Date.now() - DAY_MS),
          submissionClosesAt: new Date(Date.now() - DAY_MS),
        },
      ]);
      mockListTeam.mockResolvedValue([]);
      mockListSaved.mockResolvedValue(emptySaved);

      const html = renderToStaticMarkup(await CandidateDashboardPage());

      expect(html).toContain("Lihat karya");
      expect(html).not.toContain("Kirim karya");
    });

    // The cancelled row itself sits behind the toggle; registration-table.test.tsx opens it and
    // reads its Lihat karya.
    it("offers no Kirim karya for a cancelled registration even inside the window", async () => {
      setupValidCandidate();
      mockListIndividual.mockResolvedValue([
        { ...confirmedIndReg, ...openWindow, registrationStatus: "cancelled" as const },
      ]);
      mockListTeam.mockResolvedValue([]);
      mockListSaved.mockResolvedValue(emptySaved);

      const html = renderToStaticMarkup(await CandidateDashboardPage());

      expect(html).not.toContain("Kirim karya");
      expect(html).toContain("Tampilkan 1 pendaftaran yang dibatalkan");
    });
  });

  it("available saved competition renders as a link to its competition page", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue({
      data: [savedItem(1)],
      meta: { total: 1, page: 1, limit: 5, totalPages: 1 },
    });

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain('href="/competitions/ugm/saved-comp-1"');
  });

  it("upcoming deadline section shows future dates from non-cancelled registrations", async () => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([confirmedIndReg]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    // Upcoming deadlines section renders the competition title
    expect(html).toContain("Hackathon Nasional 2026");
    // Past-deadline: component uses live new Date() so we can only assert section renders
    expect(html).toContain("Tenggat mendatang");
  });

  it("cancelled registration does not contribute to upcoming deadlines", async () => {
    setupValidCandidate();
    // Only a cancelled reg with future dates — should produce no deadlines
    mockListIndividual.mockResolvedValue([{ ...cancelledIndReg, registrationEndAt: FUTURE }]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());

    expect(html).toContain("Tidak ada tenggat mendatang");
  });
});

describe("the next date of a registration", () => {
  afterEach(() => vi.clearAllMocks());

  const DAY_MS = 24 * 60 * 60 * 1000;
  const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS);

  // The timeline strip above the table also names these dates, so only the table is read.
  const renderTableOfRegistration = async (dates: Record<string, Date>) => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([{ ...confirmedIndReg, ...dates }]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);
    const html = renderToStaticMarkup(await CandidateDashboardPage());
    return html.slice(html.indexOf('aria-labelledby="registrations-heading"'));
  };

  it("names the registration close while it is ahead", async () => {
    const table = await renderTableOfRegistration({
      registrationEndAt: daysFromNow(3),
      eventStartAt: daysFromNow(10),
      eventEndAt: daysFromNow(12),
    });

    expect(table).toContain("Pendaftaran ditutup");
  });

  it("names the event start once the close has passed", async () => {
    const table = await renderTableOfRegistration({
      registrationEndAt: daysFromNow(-2),
      eventStartAt: daysFromNow(5),
      eventEndAt: daysFromNow(9),
    });

    expect(table).toContain("Acara dimulai");
    expect(table).not.toContain("Pendaftaran ditutup");
  });

  it("names the event end once the event started", async () => {
    const table = await renderTableOfRegistration({
      registrationEndAt: daysFromNow(-9),
      eventStartAt: daysFromNow(-2),
      eventEndAt: daysFromNow(4),
    });

    expect(table).toContain("Acara berakhir");
  });

  it("shows no deadline when every date has passed", async () => {
    const table = await renderTableOfRegistration({
      registrationEndAt: daysFromNow(-9),
      eventStartAt: daysFromNow(-5),
      eventEndAt: daysFromNow(-2),
    });

    expect(table).toContain("Tanpa tenggat aktif");
    expect(table).not.toContain("Pendaftaran ditutup");
    expect(table).not.toContain("Acara dimulai");
    expect(table).not.toContain("Acara berakhir");
  });

  it("takes the date of the cabang the registration is in", async () => {
    const cabangClose = daysFromNow(3);
    setupValidCandidate();
    mockListIndividual.mockResolvedValue([
      {
        ...confirmedIndReg,
        categoryId: "cat_1",
        cabangTitle: "Biologi",
        registrationEndAt: cabangClose,
        eventStartAt: daysFromNow(10),
        eventEndAt: daysFromNow(12),
      },
    ]);
    mockListTeam.mockResolvedValue([]);
    mockListSaved.mockResolvedValue(emptySaved);

    const html = renderToStaticMarkup(await CandidateDashboardPage());
    const table = html.slice(html.indexOf('aria-labelledby="registrations-heading"'));

    expect(table).toContain("Pendaftaran ditutup");
    expect(table).toContain(formatWib(cabangClose, "shortDate"));
  });
});

describe("the dashboard page in English", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const NOW = new Date("2026-12-08T03:00:00.000Z");
  const tomorrow = new Date(NOW.getTime() + DAY_MS);
  const farAhead = new Date(NOW.getTime() + 100 * DAY_MS);
  const registration = {
    ...confirmedIndReg,
    registrationEndAt: tomorrow,
    eventStartAt: farAhead,
    eventEndAt: farAhead,
    submissionClosesAt: farAhead,
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const renderInEnglish = async (
    individual: unknown[],
    team: unknown[] = [],
    saved: unknown = emptySaved,
  ) => {
    setupValidCandidate();
    mockListIndividual.mockResolvedValue(individual);
    mockListTeam.mockResolvedValue(team);
    mockListSaved.mockResolvedValue(saved);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    return renderToStaticMarkup(
      <LanguageProvider language="en">{await CandidateDashboardPage()}</LanguageProvider>,
    );
  };

  it("greets the candidate", async () => {
    const html = await renderInEnglish([]);

    expect(html).toContain("Hi, Bela.");
    expect(html).toContain("No deadlines in the next two weeks.");
    expect(html).toContain("No upcoming deadlines");
    expect(html).toContain("No saved competitions yet");
  });

  it("sums up one deadline", async () => {
    const html = await renderInEnglish([registration]);

    expect(html).toContain(
      "You have <strong>1 deadline</strong> in the next two weeks. The next one: registration for Hackathon Nasional 2026 closes <mark",
    );
    expect(html).toContain(">tomorrow</mark>");
  });

  it("sums up two deadlines", async () => {
    const html = await renderInEnglish([
      { ...registration, eventStartAt: new Date(NOW.getTime() + 2 * DAY_MS) },
    ]);

    expect(html).toContain("You have <strong>2 deadlines</strong> in the next two weeks.");
  });

  it("names the role on a team", async () => {
    const html = await renderInEnglish([], [captainTeamReg, memberTeamReg]);

    expect(html).toContain('<span class="record-meta">Captain</span>');
    expect(html).toContain('<span class="record-meta">Member</span>');
  });

  it("names the newest activity in a row", async () => {
    const html = await renderInEnglish([registration]);

    expect(html).toContain("Registration confirmed");
  });

  it("links a saved card to the English address of its competition", async () => {
    const html = await renderInEnglish([], [], {
      data: [savedItem(1)],
      meta: { total: 1, page: 1, limit: 5, totalPages: 1 },
    });

    expect(html).toContain('href="/en/competitions/ugm/saved-comp-1"');
    expect(html).toContain('<p class="record-meta">1 competition</p>');
    expect(html).toContain("See all");
    expect(html).toContain("No active deadline");
  });

  // The title and the sentence are read by their own elements, so that a swap of the two fails.
  const emptyStateMarkup = (title: string, sentence: string): string =>
    `<p class="empty-state-title">${title}</p><p class="empty-state-sentence">${sentence}</p>`;

  it("says what to do when there is no deadline", async () => {
    const html = await renderInEnglish([]);

    expect(html).toContain(
      emptyStateMarkup(
        "No upcoming deadlines",
        "Register for a competition to see its deadlines here.",
      ),
    );
  });

  it("says how to fill the empty saved list", async () => {
    const html = await renderInEnglish([]);

    expect(html).toContain(
      emptyStateMarkup(
        "No saved competitions yet",
        "Save a competition from its page to find it here again.",
      ),
    );
  });

  it("greets a candidate who has no name", async () => {
    mockGetCandidateProfile.mockResolvedValueOnce(null);
    mockReadAccountNameByUserId.mockResolvedValueOnce(null);

    const html = await renderInEnglish([]);

    expect(html).toContain("<h1>Hi.</h1>");
  });

  it("names the link to the private details", async () => {
    const html = await renderInEnglish([]);

    expect(html).toMatch(
      /<a href="\/profile\/edit#data-pribadi"[^>]* aria-label="Private details"/,
    );
  });

  it("sums up the start of an event", async () => {
    const html = await renderInEnglish([
      {
        ...registration,
        registrationEndAt: new Date(NOW.getTime() - DAY_MS),
        eventStartAt: tomorrow,
      },
    ]);

    expect(html).toContain("The next one: the event for Hackathon Nasional 2026 starts <mark");
  });

  it("names the registrations, their filter and the link to the history", async () => {
    const html = await renderInEnglish([registration]);

    expect(html).toContain('<h2 id="registrations-heading">Your registrations</h2>');
    expect(html).toContain('role="group" aria-label="Registration type"');
    expect(html).toMatch(
      /<a href="\/candidate-dashboard\/results"[^>]* aria-label="View competition history"/,
    );
  });

  it("names the paging of more than one page of registrations", async () => {
    const registrations = Array.from({ length: 11 }, (_, index) => ({
      ...registration,
      id: `reg_${index}`,
    }));

    const html = await renderInEnglish(registrations);

    expect(html).toContain('<nav class="pagination" aria-label="Registration pages">');
  });

  it("says that no registration is active when every one is canceled", async () => {
    const html = await renderInEnglish([cancelledIndReg]);

    expect(html).toContain('<p class="registration-table-none">No active registrations.</p>');
  });
});
