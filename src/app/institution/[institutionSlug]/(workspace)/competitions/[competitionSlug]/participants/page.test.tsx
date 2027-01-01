// @vitest-environment node

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { bulkPublishWaitMessageOf } from "@/lib/competitions/bulk-result-publish-window";
import { SUSPENDED_WORKSPACE_EXPORTS_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { CompetitionError } from "@/server/competitions/competition-core";
import { holdsEntryInCompetition } from "@/server/participants/competition-entry-reads";
import { notFound, redirect } from "next/navigation";

const DB = { name: "the-database" };

const {
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockGetCompetitionIdentity,
  mockLoadCompetitionPricing,
  mockListCompetitionParticipants,
  mockAssertInstitutionNotSuspended,
  mockListUnmetDocumentRegistrations,
  mockBatchDocumentRequestForm,
  mockLoadHostedCategories,
  mockResolveRequestedCabang,
  mockGetCabangParticipationSummary,
  mockCabangParticipationPanel,
  mockCabangResultsPublishButton,
  mockTileHeader,
} = vi.hoisted(() => ({
  mockBatchDocumentRequestForm: vi.fn(),
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockLoadCompetitionPricing: vi.fn(),
  mockListCompetitionParticipants: vi.fn(),
  mockAssertInstitutionNotSuspended: vi.fn(),
  mockListUnmetDocumentRegistrations: vi.fn(),
  mockLoadHostedCategories: vi.fn(),
  mockResolveRequestedCabang: vi.fn(),
  mockGetCabangParticipationSummary: vi.fn(),
  mockCabangParticipationPanel: vi.fn(),
  mockCabangResultsPublishButton: vi.fn(),
  mockTileHeader: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
// The reader of these pages holds no entry.
vi.mock("@/server/participants/competition-entry-reads", () => ({
  holdsEntryInCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({
  loadHostedCategories: mockLoadHostedCategories,
  resolveRequestedCabang: mockResolveRequestedCabang,
}));
vi.mock("@/server/competitions/competition-participation-service", () => ({
  getCabangParticipationSummary: mockGetCabangParticipationSummary,
}));
// The export link reads the toast context, which this server render has no provider for. The
// stand-in keeps the address it is given, which is what these tests read.
vi.mock("./export-download-link", () => ({
  ExportDownloadLink: ({ href, label }: { href: string; label: string }) => (
    <a href={href}>{label}</a>
  ),
}));
vi.mock("@/components/institution/cabang-participation-panel", () => ({
  CabangParticipationPanel: (props: Record<string, unknown>) => {
    mockCabangParticipationPanel(props);
    return null;
  },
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
  listDocumentRequestsForCompetition: vi.fn().mockResolvedValue([]),
  listDocumentRequestTargets: vi.fn().mockResolvedValue([]),
  listUnmetDocumentRegistrations: mockListUnmetDocumentRegistrations,
}));
vi.mock("@/server/competitions/competition-access", () => ({
  assertInstitutionNotSuspended: mockAssertInstitutionNotSuspended,
}));
vi.mock("./filter-form", () => ({ ParticipantsFilterForm: () => null }));
vi.mock("./batch-document-request-form", () => ({
  BatchDocumentRequestForm: (props: Record<string, unknown>) => {
    mockBatchDocumentRequestForm(props);
    return null;
  },
}));
vi.mock("./participant-team-members", () => ({ ParticipantTeamMembers: () => null }));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui")>()),
  TileHeader: (props: Record<string, unknown>) => {
    mockTileHeader(props);
    return null;
  },
}));

import ParticipantsPage from "./page";

const EXPORT_BASE = "/api/v1/institutions/komunitas-pena/competitions/comp-1/export";
const EXPORT_PATHS = [
  `${EXPORT_BASE}/registrants`,
  `${EXPORT_BASE}/submissions`,
  `${EXPORT_BASE}/results`,
];

const renderPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  const page = await ParticipantsPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi-2027",
    }),
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(page);
};

const exportHrefsIn = (html: string): string[] =>
  Array.from(html.matchAll(/href="([^"]*\/export\/[^"]*)"/g), (match) => match[1] ?? "");

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({
    institutionId: "inst-1",
    actorMembershipId: "m-1",
  });
  mockGetCompetitionIdentity.mockResolvedValue({
    id: "comp-1",
    title: "Lomba Puisi 2027",
    eventStartAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  mockLoadHostedCategories.mockResolvedValue([]);
  mockResolveRequestedCabang.mockResolvedValue({ kind: "no_cabang" });
  mockGetCabangParticipationSummary.mockResolvedValue(null);
  mockListUnmetDocumentRegistrations.mockResolvedValue([]);
  mockLoadCompetitionPricing.mockResolvedValue({
    feeAmount: null,
    feeCurrency: null,
    paymentWindowDays: 3,
  });
  mockListCompetitionParticipants.mockResolvedValue({
    participants: [],
    counts: {
      total: 0,
      confirmed: 0,
      cancelled: 0,
      removed: 0,
      withSubmissions: 0,
    },
    pagination: { page: 1, totalPages: 1, totalCount: 0 },
  });
});

const participantOf = (overrides: Record<string, unknown>) => ({
  registrationId: "reg-1",
  registrationType: "individual",
  status: "cancelled",
  removedByHost: false,
  registeredAt: "2027-01-04T03:00:00.000Z",
  candidate: { userId: "user-1", displayName: "Rina", username: "rina" },
  team: null,
  submission: null,
  internalReviewStatus: "pending_review",
  internalNotes: null,
  ...overrides,
});

describe("the organizer participants table", () => {
  it("stands on the page with its paging, not inside a card", async () => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
    mockListCompetitionParticipants.mockResolvedValue({
      participants: [participantOf({ status: "confirmed" })],
      counts: { total: 1, confirmed: 1, cancelled: 0, removed: 0, withSubmissions: 0 },
      pagination: { page: 1, totalPages: 1, totalCount: 1 },
    });

    const html = await renderPage();

    expect(html).toContain('<section class="ui-page-section participants-card"');
    expect(html).not.toContain("page-card participants-card");
    const section = html.slice(html.indexOf('class="ui-page-section participants-card"'));
    expect(section).toContain('<div class="ui-table-frame" data-stacked="true">');
    expect(section).toContain("registration-table-paging card-list-paging");
  });
});

describe("the organizer participants page removed rows", () => {
  beforeEach(() => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
  });

  it("shows a removed row as Dihapus, apart from a cancelled one", async () => {
    mockListCompetitionParticipants.mockResolvedValue({
      participants: [
        participantOf({ registrationId: "reg-1", removedByHost: true }),
        participantOf({
          registrationId: "reg-2",
          candidate: { userId: "user-2", displayName: "Andi", username: "andi" },
        }),
      ],
      counts: { total: 2, confirmed: 0, cancelled: 1, removed: 1, withSubmissions: 0 },
      pagination: { page: 1, totalPages: 1, totalCount: 2 },
    });

    const html = await renderPage();

    expect(html).toContain('data-status="closed">Dihapus</span>');
    expect(html).toContain('data-status="closed">Dibatalkan</span>');
    expect(html.match(/data-status="closed">Dihapus<\/span>/g)).toHaveLength(1);
    expect(html.match(/data-status="closed">Dibatalkan<\/span>/g)).toHaveLength(1);
  });

  it("counts removed rows apart from cancelled ones in the summary", async () => {
    mockListCompetitionParticipants.mockResolvedValue({
      participants: [],
      counts: { total: 3, confirmed: 1, cancelled: 1, removed: 1, withSubmissions: 0 },
      pagination: { page: 1, totalPages: 1, totalCount: 0 },
    });

    const html = await renderPage();

    expect(html).toContain("<dt>Dibatalkan</dt><dd>");
    expect(html).toMatch(/<dt>Dihapus<\/dt><dd>1<\/dd>/);
    expect(html).toMatch(/<dt>Dibatalkan<\/dt><dd>1<\/dd>/);
  });
});

describe("the organizer participants page figures", () => {
  const figuresOf = (html: string): string[][] =>
    Array.from(html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g), (match) => [
      match[1] ?? "",
      match[2] ?? "",
    ]);

  const listWithCounts = (counts: Record<string, number>) => ({
    participants: [],
    counts,
    pagination: { page: 1, totalPages: 0, totalCount: 0 },
  });

  beforeEach(() => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
  });

  it("shows four figures when the counts hold no number of submissions", async () => {
    mockListCompetitionParticipants.mockResolvedValue(
      listWithCounts({ total: 3, confirmed: 1, cancelled: 1, removed: 1 }),
    );

    const html = await renderPage();

    expect(figuresOf(html)).toEqual([
      ["Total", "3"],
      ["Dikonfirmasi", "1"],
      ["Dibatalkan", "1"],
      ["Dihapus", "1"],
    ]);
  });

  it("shows five figures with the number of submissions, and 0 as 0", async () => {
    mockListCompetitionParticipants.mockResolvedValue(
      listWithCounts({ total: 0, confirmed: 0, cancelled: 0, removed: 0, withSubmissions: 0 }),
    );

    const html = await renderPage();

    expect(figuresOf(html)).toEqual([
      ["Total", "0"],
      ["Dikonfirmasi", "0"],
      ["Dibatalkan", "0"],
      ["Dihapus", "0"],
      ["Ada karya", "0"],
    ]);
  });
});

describe("the organizer participants page exports", () => {
  it("hides the three exports and says why while the workspace is suspended", async () => {
    mockAssertInstitutionNotSuspended.mockRejectedValue(
      new CompetitionError("institution_suspended", 403, "x"),
    );

    const html = await renderPage();

    const noticeStart = html.indexOf('class="participant-summary-withheld"');
    expect(noticeStart).toBeGreaterThan(-1);
    const noticeEnd = html.indexOf("</p>", noticeStart);
    expect(html.slice(noticeStart, noticeEnd)).toContain(SUSPENDED_WORKSPACE_EXPORTS_MESSAGE);
    for (const exportPath of EXPORT_PATHS) {
      expect(html).not.toContain(exportPath);
    }
    expect(mockAssertInstitutionNotSuspended).toHaveBeenCalledExactlyOnceWith("inst-1", DB);
  });

  it("names the export links Ekspor for screen readers", async () => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);

    const html = await renderPage();

    expect(html).toContain('<nav class="participant-summary-exports" aria-label="Ekspor">');
    expect(html).not.toContain("<span>Ekspor</span>");
  });

  it("keeps the three exports while the workspace is not suspended", async () => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);

    const html = await renderPage();

    expect(exportHrefsIn(html)).toEqual(EXPORT_PATHS);
    expect(html).not.toContain(SUSPENDED_WORKSPACE_EXPORTS_MESSAGE);
  });

  it("lets an unexpected failure of the suspension read through", async () => {
    const failure = new Error("boom");
    mockAssertInstitutionNotSuspended.mockRejectedValue(failure);

    await expect(renderPage()).rejects.toBe(failure);
  });
});

describe("the organizer participants page unmet documents", () => {
  const unmetEntries = [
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
  ];

  beforeEach(() => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
  });

  it("lists who has not met a document, with the before-start sentence", async () => {
    mockListUnmetDocumentRegistrations.mockResolvedValue(unmetEntries);

    const html = await renderPage();

    expect(html).toContain("Dokumen belum terpenuhi");
    expect(html).toContain("Rina");
    expect(html).toContain("Kartu pelajar");
    expect(html).toContain("Hapus peserta yang belum memenuhi dokumen sebelum acara dimulai.");
    expect(html).not.toContain("Peserta tidak dapat dihapus lagi.");
    expect(mockListUnmetDocumentRegistrations).toHaveBeenCalledExactlyOnceWith(
      "inst-1",
      "user-7",
      "comp-1",
      DB,
      undefined,
    );
  });

  it("says the event started once it has", async () => {
    mockListUnmetDocumentRegistrations.mockResolvedValue(unmetEntries);
    mockGetCompetitionIdentity.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Puisi 2027",
      eventStartAt: new Date(Date.now() - 60 * 1000),
    });

    const html = await renderPage();

    expect(html).toContain("Acara sudah dimulai. Peserta tidak dapat dihapus lagi.");
    expect(html).not.toContain("sebelum acara dimulai.");
  });

  it("links each member's name to their own page, and offers no removal on the list", async () => {
    mockListUnmetDocumentRegistrations.mockResolvedValue(unmetEntries);

    const html = await renderPage();

    const section = html.slice(html.indexOf("Dokumen belum terpenuhi"));
    const [nameLink] =
      section.match(/<a\b[^>]*href="[^"]*\/participants\/reg-1"[^>]*>(?:(?!<\/a>).)*<\/a>/) ?? [];
    expect(nameLink).toContain(
      'href="/institution/komunitas-pena/competitions/lomba-puisi-2027/participants/reg-1"',
    );
    expect(nameLink).toContain(">Rina<");
    expect(html).not.toContain('aria-label="Lihat Rina"');
    expect(html).not.toContain("Hapus peserta Rina");
    expect(html).not.toMatch(/<button[^>]*>Hapus<\/button>/);
  });

  it("shows no section when nobody owes a document", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Dokumen belum terpenuhi");
  });
});

describe("the organizer participants page batch document section", () => {
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  const askingPausedPropAfterRender = async (
    registrationEndAt: Date,
    status = "published",
  ): Promise<unknown> => {
    mockGetCompetitionIdentity.mockResolvedValue({
      id: "comp-1",
      title: "Lomba Puisi 2027",
      status,
      registrationEndAt,
      eventStartAt: new Date(Date.now() + 2 * DAY_MS),
    });
    mockBatchDocumentRequestForm.mockClear();

    await renderPage();

    const props = mockBatchDocumentRequestForm.mock.calls[0]?.[0] as Record<string, unknown>;
    return props.askingPausedUntilStart;
  };

  it("tells the batch section that asking is paused in the window", async () => {
    const paused = await askingPausedPropAfterRender(new Date(Date.now() - HOUR_MS));
    const open = await askingPausedPropAfterRender(new Date(Date.now() + DAY_MS));

    expect(paused).toBe(true);
    expect(open).toBe(false);
  });

  it("does not tell the batch section that asking is paused for an archived competition in the window", async () => {
    const archivedInTheWindow = await askingPausedPropAfterRender(
      new Date(Date.now() - HOUR_MS),
      "archived",
    );

    expect(archivedInTheWindow).toBe(false);
  });
});

describe("the organizer participants page per cabang", () => {
  const COMPETITION_PATH = "/institution/komunitas-pena/competitions/lomba-puisi-2027";
  const BIOLOGI = {
    id: "cat_1",
    title: "Biologi",
    position: 0,
    registrationEnd: null,
    feeWaves: [],
  };
  const FISIKA = {
    id: "cat_2",
    title: "Fisika",
    position: 1,
    registrationEnd: null,
    feeWaves: [{ amount: 60000, endsOn: null }],
  };
  const DECISION_DUE_SUMMARY = {
    minimumParticipantEntries: 5,
    participantEntryCount: 2,
    state: "decision_due",
    canCancel: true,
    canConfirmProceed: true,
    registrationEndAt: new Date("2027-03-10T16:59:00.000Z"),
    participationConfirmedAt: null,
  };

  const pickCabang = (categories: unknown[], categoryId: string) => {
    mockLoadHostedCategories.mockResolvedValue(categories);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId });
  };

  const throwOnce = (mocked: unknown, message: string) => {
    vi.mocked(mocked as () => never).mockImplementationOnce(() => {
      throw new Error(message);
    });
  };

  const hrefsMatching = (html: string, part: string): string[] =>
    Array.from(html.matchAll(/href="([^"]*)"/g), (match) => match[1] ?? "").filter((href) =>
      href.includes(part),
    );

  beforeEach(() => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
  });

  it("keeps today's header for the only cabang", async () => {
    pickCabang([BIOLOGI], "cat_1");

    const html = await renderPage();

    expect(mockTileHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Peserta Lomba Puisi 2027",
        subLine: "Tinjau pendaftaran, karya, dan hasil.",
      }),
    );
    const exportHrefs = exportHrefsIn(html);
    expect(exportHrefs).toHaveLength(3);
    for (const href of exportHrefs) expect(href.endsWith("?categoryId=cat_1")).toBe(true);
    expect(mockListCompetitionParticipants).toHaveBeenCalledWith(
      "inst-1",
      "user-7",
      "comp-1",
      expect.objectContaining({ categoryId: "cat_1" }),
      DB,
    );
  });

  it("sends a competition of several cabang without a cabang to its dashboard", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "choice_required" });
    throwOnce(redirect, "NEXT_REDIRECT");

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith(COMPETITION_PATH);
    expect(mockListCompetitionParticipants).not.toHaveBeenCalled();
  });

  it("names the cabang in the header", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_2");

    await renderPage({ cabang: "cat_2" });

    expect(mockTileHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Fisika",
        subLine: "Cabang Fisika di Lomba Puisi 2027. Tinjau pendaftaran, karya, dan hasil.",
        backHref: COMPETITION_PATH,
        backName: "Lomba Puisi 2027",
      }),
    );
  });

  it("names the cabang and offers no review to a host who holds an entry", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_2");
    vi.mocked(holdsEntryInCompetition).mockResolvedValueOnce(true);

    await renderPage({ cabang: "cat_2" });

    expect(mockTileHeader).toHaveBeenCalledWith(
      expect.objectContaining({ subLine: "Cabang Fisika di Lomba Puisi 2027." }),
    );
  });

  it("answers not found for a cabang of another competition", async () => {
    mockLoadHostedCategories.mockResolvedValue([BIOLOGI, FISIKA]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "not_found" });
    throwOnce(notFound, "NEXT_NOT_FOUND");

    await expect(renderPage({ cabang: "cat_other" })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(notFound).toHaveBeenCalled();
    expect(mockListCompetitionParticipants).not.toHaveBeenCalled();
  });

  it("passes the search and filters of a paid cabang", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_2");
    mockListCompetitionParticipants.mockResolvedValue({
      participants: [
        participantOf({ registrationId: "reg-9", status: "confirmed", paymentState: "unpaid" }),
      ],
      counts: { total: 1, confirmed: 1, cancelled: 0, removed: 0, withSubmissions: 0 },
      pagination: { page: 1, totalPages: 1, totalCount: 1 },
    });

    const html = await renderPage({
      cabang: "cat_2",
      q: " garuda ",
      bayar: "unpaid",
      dokumen: "missing",
      catatan: "shortlisted",
    });

    expect(mockListCompetitionParticipants).toHaveBeenCalledWith(
      "inst-1",
      "user-7",
      "comp-1",
      expect.objectContaining({
        categoryId: "cat_2",
        q: "garuda",
        payment: "unpaid",
        documents: "missing",
        reviewStatus: "shortlisted",
        cabangIsPaid: true,
      }),
      DB,
    );
    expect(mockListUnmetDocumentRegistrations).toHaveBeenCalledWith(
      "inst-1",
      "user-7",
      "comp-1",
      DB,
      "cat_2",
    );
    const exportHrefs = exportHrefsIn(html);
    expect(exportHrefs).toHaveLength(3);
    for (const href of exportHrefs) expect(href.endsWith("?categoryId=cat_2")).toBe(true);
    const [paymentsHref] = hrefsMatching(html, "/payments");
    expect(paymentsHref?.endsWith("/payments?cabang=cat_2")).toBe(true);
    expect(html).toContain("Pembayaran");
    expect(html).toContain("Belum bayar");
  });

  it("gives the cabang its decision and its bulk publish", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_2");
    mockGetCabangParticipationSummary.mockResolvedValue(DECISION_DUE_SUMMARY);

    await renderPage({ cabang: "cat_2" });

    expect(mockCabangParticipationPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: "cat_2",
        categoryTitle: "Fisika",
        summary: expect.objectContaining({ state: "decision_due" }),
      }),
    );
    expect(mockCabangParticipationPanel).toHaveBeenCalledWith(
      expect.not.objectContaining({ canDecide: expect.anything() }),
    );
    expect(mockCabangResultsPublishButton).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: "cat_2" }),
    );

    mockCabangResultsPublishButton.mockClear();
    mockGetCabangParticipationSummary.mockResolvedValue({
      ...DECISION_DUE_SUMMARY,
      state: "cancelled",
    });
    await renderPage({ cabang: "cat_2" });
    expect(mockCabangResultsPublishButton).not.toHaveBeenCalled();
  });

  it("hands the id of the session to each control that takes it", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_2");
    mockGetCabangParticipationSummary.mockResolvedValue(DECISION_DUE_SUMMARY);

    await renderPage({ cabang: "cat_2" });

    const accountGivenTo = (control: typeof mockCabangResultsPublishButton): unknown =>
      control.mock.calls[0]?.[0]?.expectedUserId;
    expect({
      decision: accountGivenTo(mockCabangParticipationPanel),
      publish: accountGivenTo(mockCabangResultsPublishButton),
      documents: accountGivenTo(mockBatchDocumentRequestForm),
    }).toEqual({ decision: "user-7", publish: "user-7", documents: "user-7" });
  });

  describe("the wait line of the bulk publish", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const identityEndingAt = (eventEndAt: Date | null) =>
      mockGetCompetitionIdentity.mockResolvedValue({
        id: "comp-1",
        title: "Lomba Puisi 2027",
        eventStartAt: new Date(Date.now() - 4 * DAY),
        eventEndAt,
      });

    const publishPropsAfterRendering = async () => {
      pickCabang([BIOLOGI, FISIKA], "cat_2");
      mockGetCabangParticipationSummary.mockResolvedValue(DECISION_DUE_SUMMARY);
      await renderPage({ cabang: "cat_2" });
      return mockCabangResultsPublishButton.mock.calls[0]![0];
    };

    it("hands the publish button the wait line before the event end", async () => {
      const eventEndAt = new Date(Date.now() + 3 * DAY);
      identityEndingAt(eventEndAt);

      const props = await publishPropsAfterRendering();

      expect(props.publishWaitMessage).toBe(bulkPublishWaitMessageOf(eventEndAt, "id"));
    });

    it("hands the publish button no wait line after the event end", async () => {
      identityEndingAt(new Date(Date.now() - DAY));

      const props = await publishPropsAfterRendering();

      expect(props.publishWaitMessage).toBeNull();
    });

    it("hands the publish button the wait line when the competition has no event end", async () => {
      identityEndingAt(null);

      const props = await publishPropsAfterRendering();

      expect(props.publishWaitMessage).toBe(bulkPublishWaitMessageOf(null, "id"));
    });
  });

  it("gives a free cabang no payment filter and no payments link", async () => {
    pickCabang([BIOLOGI, FISIKA], "cat_1");

    const html = await renderPage({ cabang: "cat_1", bayar: "unpaid" });

    expect(mockListCompetitionParticipants).toHaveBeenCalledWith(
      "inst-1",
      "user-7",
      "comp-1",
      expect.objectContaining({ payment: "all", cabangIsPaid: false }),
      DB,
    );
    expect(html).not.toContain("/payments");
  });
});

describe("the participants table on a phone", () => {
  it("shows the participants as cards on a phone", async () => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
    mockListCompetitionParticipants.mockResolvedValue({
      participants: [participantOf({ registrationId: "reg-1" })],
      counts: { total: 1, confirmed: 0, cancelled: 1, removed: 0, withSubmissions: 0 },
      pagination: { page: 1, totalPages: 1, totalCount: 1 },
    });

    const html = await renderPage();

    expect(html).toContain('class="ui-table-frame" data-stacked="true"');
  });
});

describe("the organizer participants paging", () => {
  const pagedResult = (shown: number, totalCount: number, totalPages: number) => ({
    participants: Array.from({ length: shown }, (_, index) =>
      participantOf({ registrationId: `reg-${index}` }),
    ),
    counts: {
      total: totalCount,
      confirmed: 0,
      cancelled: totalCount,
      removed: 0,
      withSubmissions: 0,
    },
    pagination: { page: 1, totalPages, totalCount },
  });

  beforeEach(() => {
    mockAssertInstitutionNotSuspended.mockResolvedValue(undefined);
  });

  it("shows the range pill, the arrows and the rows choice, and the next page keeps the filter and the rows", async () => {
    mockListCompetitionParticipants.mockResolvedValue(pagedResult(5, 12, 3));

    const html = await renderPage({ status: "cancelled", baris: "5" });

    expect(html).toContain("1–5 dari 12");
    expect(html).toContain("Halaman 1 dari 3");
    expect(html).toContain("5 baris");
    expect(html).toContain(
      'href="/institution/komunitas-pena/competitions/lomba-puisi-2027/participants?status=cancelled&amp;baris=5&amp;page=2"',
    );
  });

  it("reads the rows the address names, 20 when it names none, and 20 for a number that is not one of the four choices", async () => {
    await renderPage({ baris: "5" });
    await renderPage();
    await renderPage({ baris: "100000" });

    expect(mockListCompetitionParticipants.mock.calls.map((call) => call[3].limit)).toEqual([
      5, 20, 20,
    ]);
  });

  it("shows no paging when the competition has no participants", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Baris per halaman");
  });

  it("sends a page past the end to the last page with the filter and the rows kept", async () => {
    mockListCompetitionParticipants.mockResolvedValue(pagedResult(0, 12, 3));

    await renderPage({ status: "cancelled", baris: "5", page: "9" });

    expect(redirect).toHaveBeenCalledWith(
      "/institution/komunitas-pena/competitions/lomba-puisi-2027/participants?status=cancelled&baris=5&page=3",
    );
  });

  it("does not redirect the last page, nor a competition with no participants", async () => {
    mockListCompetitionParticipants.mockResolvedValue(pagedResult(2, 12, 3));
    await renderPage({ baris: "5", page: "3" });
    mockListCompetitionParticipants.mockResolvedValue(pagedResult(0, 0, 0));
    await renderPage({ page: "4" });

    expect(redirect).not.toHaveBeenCalled();
  });

  const clearLinkOf = (html: string): string | undefined => {
    const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const clearAnchor = anchors.find((anchor) => anchor.includes("Bersihkan filter"));
    return clearAnchor?.match(/href="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&");
  };

  it("clears the search and the filters from the empty state, keeps the rows and opens page 1", async () => {
    const html = await renderPage({ q: "tidak ada", status: "cancelled", baris: "5", page: "2" });

    expect(clearLinkOf(html)).toBe(
      "/institution/komunitas-pena/competitions/lomba-puisi-2027/participants?baris=5",
    );
  });

  it("clears to the bare page when the address names no rows", async () => {
    const html = await renderPage({ q: "tidak ada" });

    expect(clearLinkOf(html)).toBe(
      "/institution/komunitas-pena/competitions/lomba-puisi-2027/participants",
    );
  });

  it("keeps the cabang and the rows through the clear link of a competition of several cabang", async () => {
    mockLoadHostedCategories.mockResolvedValue([
      { id: "cat_1", title: "Biologi", position: 0, registrationEnd: null, feeWaves: [] },
      { id: "cat_2", title: "Fisika", position: 1, registrationEnd: null, feeWaves: [] },
    ]);
    mockResolveRequestedCabang.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });

    const html = await renderPage({ cabang: "cat_1", q: "tidak ada", baris: "10", page: "3" });

    expect(clearLinkOf(html)).toBe(
      "/institution/komunitas-pena/competitions/lomba-puisi-2027/participants?cabang=cat_1&baris=10",
    );
  });

  it("opens page 1 for a page number of twenty digits", async () => {
    await renderPage({ page: "12345678901234567890" });

    expect(mockListCompetitionParticipants.mock.calls[0]?.[3].page).toBe(1);
  });

  it("opens page 1 for a page number that is not a whole number from 1", async () => {
    await renderPage({ page: "abc" });
    await renderPage({ page: "0" });

    expect(mockListCompetitionParticipants.mock.calls.map((call) => call[3].page)).toEqual([1, 1]);
  });
});
