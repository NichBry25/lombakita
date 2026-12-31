// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  mockReadHostStatusForAccount,
  mockReadHostDashboard,
  mockGetCandidateProfile,
  mockReadAccountNameByUserId,
  mockHostStatusCard,
  mockLombaTable,
  mockHostTaskList,
  mockDeadlineTimeline,
} = vi.hoisted(() => ({
  mockReadHostStatusForAccount: vi.fn(),
  mockReadHostDashboard: vi.fn(),
  mockGetCandidateProfile: vi.fn(),
  mockReadAccountNameByUserId: vi.fn(),
  mockHostStatusCard: vi.fn<(props: unknown) => null>(() => null),
  mockLombaTable: vi.fn<(props: unknown) => null>(() => null),
  mockHostTaskList: vi.fn<(props: unknown) => null>(() => null),
  mockDeadlineTimeline: vi.fn<(props: unknown) => null>(() => null),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn().mockResolvedValue({ user: { id: "user_host", name: "Akun Google" } }),
}));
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
vi.mock("@/components/host/host-status-card", () => ({ HostStatusCard: mockHostStatusCard }));
vi.mock("@/app/recruiter-dashboard/lomba-table", () => ({ LombaTable: mockLombaTable }));
vi.mock("@/app/recruiter-dashboard/host-task-list", () => ({ HostTaskList: mockHostTaskList }));
vi.mock("@/app/candidate-dashboard/deadline-timeline", () => ({
  DeadlineTimeline: mockDeadlineTimeline,
}));

import RecruiterDashboardPage from "@/app/recruiter-dashboard/page";
import { requireRolePage } from "@/server/auth/page-guard";

const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS);

const TRUSTED_STATUS = { state: "trusted" };
const NOT_TRUSTED_STATUS = { state: "not_trusted" };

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

const renderDashboard = async ({
  hostStatus = TRUSTED_STATUS,
  institutions = [INSTITUTION],
  lomba = [],
  profile = { fullName: "Sari Wulandari" },
}: {
  profile?: { fullName: string } | null;
  hostStatus?: unknown;
  institutions?: unknown[];
  lomba?: unknown[];
} = {}) => {
  mockReadHostStatusForAccount.mockResolvedValue(hostStatus);
  mockReadHostDashboard.mockResolvedValue({
    institutions,
    institutionIdsWithDocumentsInReview: [],
    lomba,
  });
  mockGetCandidateProfile.mockResolvedValue(profile);
  return renderToStaticMarkup(await RecruiterDashboardPage());
};

const linkHolding = (html: string, text: string) => {
  const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
  return anchors.find((anchor) => anchor.includes(text));
};

const textOf = (html: string): string => html.replace(/<[^>]+>/g, "");

describe("the organizer dashboard", () => {
  afterEach(() => vi.clearAllMocks());

  it("reads the dashboard and the host status of the signed-in account", async () => {
    await renderDashboard();

    expect(mockReadHostDashboard).toHaveBeenCalledWith("user_host");
    expect(mockReadHostStatusForAccount).toHaveBeenCalledWith("user_host");
  });

  it("greets the organizer by first name with one sentence and no page description", async () => {
    const html = await renderDashboard({ lomba: [lombaOf({ awaitingProofCount: 4 })] });

    expect(html).toContain("Halo, Sari.");
    expect(textOf(html)).toContain(
      "1 hal menunggu Anda. Paling dekat: pendaftaran Lomba Esai tutup",
    );
    expect(html).not.toContain("Kelola institusi dan kompetisi Anda");
  });

  it("greets by the sign-in name when the account has no profile yet", async () => {
    const html = await renderDashboard({ profile: null });

    expect(mockGetCandidateProfile).toHaveBeenCalledWith("user_host");
    expect(html).toContain("Halo, Akun.");
  });

  it("greets with the account name when there is no profile name and no session name", async () => {
    vi.mocked(requireRolePage).mockResolvedValueOnce({ user: { id: "user_host" } } as never);
    mockReadAccountNameByUserId.mockResolvedValueOnce("Dewi Lestari");

    const html = await renderDashboard({ profile: null });

    expect(mockReadAccountNameByUserId).toHaveBeenCalledWith("user_host");
    expect(html).toContain("Halo, Dewi.");
  });

  it("does not read the account name when the session has one", async () => {
    await renderDashboard({ profile: null });

    expect(mockReadAccountNameByUserId).not.toHaveBeenCalled();
  });

  it("says there is no deadline in two weeks when the nearest one is later", async () => {
    const lomba = lombaOf({ registrationEndAt: daysFromNow(20), eventStartAt: daysFromNow(30) });

    const html = await renderDashboard({ lomba: [lomba] });

    expect(textOf(html)).toContain("Tidak ada tenggat dalam dua minggu ke depan.");
    expect(textOf(html)).not.toContain("hal menunggu Anda");
  });

  it("passes the tasks to Perlu tindakan, most urgent first", async () => {
    const lomba = lombaOf({
      awaitingProofCount: 4,
      resultAnnouncementAt: daysFromNow(-1),
      eventEndAt: daysFromNow(-9),
    });

    await renderDashboard({ hostStatus: NOT_TRUSTED_STATUS, lomba: [lomba] });

    const props = mockHostTaskList.mock.calls[0]?.[0] as { tasks: { kind: string }[] };
    expect(props.tasks.map((task) => task.kind)).toEqual([
      "results_due",
      "transfer_proofs",
      "organization_email",
    ]);
  });

  it("says nothing waits when there is no task", async () => {
    const html = await renderDashboard({ lomba: [lombaOf()] });

    expect(mockHostTaskList).not.toHaveBeenCalled();
    expect(html).toContain("Perlu tindakan");
    expect(html).toContain("Tidak ada yang menunggu Anda");
  });

  it("passes the coming dates of published lomba to the timeline", async () => {
    await renderDashboard({ lomba: [lombaOf(), lombaOf({ id: "lomba-2", status: "draft" })] });

    const props = mockDeadlineTimeline.mock.calls[0]?.[0] as {
      deadlines: { kind: string; title: string }[];
    };
    expect(props.deadlines.map(({ kind, title }) => ({ kind, title }))).toEqual([
      { kind: "registration_closes", title: "Lomba Esai" },
      { kind: "event_starts", title: "Lomba Esai" },
    ]);
  });

  it("says there is no coming deadline when no published lomba has one", async () => {
    const html = await renderDashboard({ lomba: [lombaOf({ status: "draft" })] });

    expect(mockDeadlineTimeline).not.toHaveBeenCalled();
    expect(html).toContain("Tidak ada tenggat mendatang");
  });

  it("passes every lomba to the Lomba Anda table with its manage address", async () => {
    await renderDashboard({ lomba: [lombaOf(), lombaOf({ id: "lomba-2", status: "draft" })] });

    const props = mockLombaTable.mock.calls[0]?.[0] as {
      rows: { id: string; manageHref: string }[];
    };
    expect(props.rows.map((row) => row.id)).toEqual(["lomba-1", "lomba-2"]);
    expect(props.rows[0]?.manageHref).toBe("/institution/seed-academy/competitions/lomba-esai");
  });

  describe("Institusi Anda", () => {
    it("shows each institution with its role and members, and no separate Kelola lomba button", async () => {
      const html = await renderDashboard();

      expect(linkHolding(html, "Seed Academy")).toBeDefined();
      expect(textOf(html)).toContain("Pemilik · 3 anggota");
      expect(textOf(html)).not.toContain("Kelola lomba");
    });

    it("opens the institution competitions from the whole Institusi Anda card", async () => {
      const html = await renderDashboard();

      const card = linkHolding(html, "Seed Academy");
      expect(card).toContain('href="/institution/seed-academy/competitions"');
      const toCompetitions = html.match(/href="\/institution\/seed-academy\/competitions"/g) ?? [];
      expect(toCompetitions).toHaveLength(1);
      expect(html).toContain("ui-link-card-chevron");
    });

    it("marks a suspended institution and links its card to the institution page", async () => {
      const html = await renderDashboard({ institutions: [{ ...INSTITUTION, isSuspended: true }] });

      expect(html).toContain("Ditangguhkan");
      expect(linkHolding(html, "Seed Academy")).toContain('href="/institution/seed-academy"');
      expect(html).not.toContain("/institution/seed-academy/competitions");
    });

    const FROZEN_LINE = "Lomba yang dibekukan tetap beku sampai staf membukanya satu per satu.";

    it.each([
      { state: "suspended and frozen", isSuspended: true, hasFrozenCompetition: true },
      { state: "restored and frozen", isSuspended: false, hasFrozenCompetition: true },
      { state: "suspended with nothing frozen", isSuspended: true, hasFrozenCompetition: false },
    ])(
      "says what stays frozen on an institution that is $state",
      async ({ isSuspended, hasFrozenCompetition }) => {
        const institution = { ...INSTITUTION, isSuspended, hasFrozenCompetition };

        const html = await renderDashboard({ institutions: [institution] });

        // The one institution of the page, so the text of the page is the text of its card.
        const shownText = textOf(html);
        expect(shownText.includes(FROZEN_LINE)).toBe(hasFrozenCompetition);
        expect(shownText.includes("Ditangguhkan")).toBe(isSuspended);
        if (isSuspended && hasFrozenCompetition) {
          expect(shownText.indexOf("Ditangguhkan")).toBeLessThan(shownText.indexOf(FROZEN_LINE));
        }
      },
    );

    it("offers Buat institusi once, as an icon button at the heading", async () => {
      const html = await renderDashboard();

      const anchors = html.match(/<a\b[^>]*href="\/institution\/create"[^>]*>/g) ?? [];
      expect(anchors).toHaveLength(1);
      expect(anchors[0]).toContain('aria-label="Buat institusi"');
      expect(html).not.toContain("hub-card");
      expect(html).not.toContain("Profil saya");
    });

    it("says so when the account is in no institution", async () => {
      const html = await renderDashboard({ institutions: [] });

      expect(html).toContain("Anda belum tergabung dalam institusi mana pun.");
    });
  });

  it("passes the account's host status to the status card", async () => {
    const waitingStatus = { state: "pending", competitionTitle: "Lomba Esai Nasional" };

    await renderDashboard({ hostStatus: waitingStatus });

    expect(mockHostStatusCard.mock.calls[0]?.[0]).toEqual({
      expectedUserId: "user_host",
      status: waitingStatus,
    });
  });
});
