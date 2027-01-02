// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { serverEnv, sendEmailMock } = vi.hoisted(() => ({
  serverEnv: {
    resendApiKey: "re_test_key",
    authEmailFrom: "noreply@seed.lombakita.local",
    authUrl: "https://lombakita.local",
    appBaseUrl: undefined as string | undefined,
    emailDeliveryEnabled: true,
    appEnv: "test",
  },
  sendEmailMock: vi.fn(),
}));

vi.mock("@/config/env.server", () => ({ serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.local" } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
const { mockGetDb, mockWriteInbox } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockWriteInbox: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/notifications/inbox-write", () => ({
  writeInboxNotificationSafely: mockWriteInbox,
}));
vi.mock("@/server/participants/participant-removal-notices", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/participants/participant-removal-notices")>();
  return {
    ...actual,
    sendParticipantRemovalNoticeEmail: vi.fn(actual.sendParticipantRemovalNoticeEmail),
  };
});
vi.mock("@/server/teams/team-close-notices", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/teams/team-close-notices")>();
  return { ...actual, sendTeamCloseNoticeEmail: vi.fn(actual.sendTeamCloseNoticeEmail) };
});
vi.mock("@/server/teams/team-service", () => ({
  getTeamForViewer: async () => ({
    team: { status: "submitted" },
    roster: [{}],
    pendingInvitations: [],
  }),
}));
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return {
      emails: { send: sendEmailMock },
    };
  }),
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import { processTeamCancelledBelowMinimumJob } from "@/server/async/jobs/team-cancelled-below-minimum";
import { processTeamCaptainChangedJob } from "@/server/async/jobs/team-captain-changed";
import { processTeamCaptainOfferAnsweredJob } from "@/server/async/jobs/team-captain-offer-answered";
import { processTeamCaptainOfferReceivedJob } from "@/server/async/jobs/team-captain-offer-received";
import { processTeamJoinReminderJob } from "@/server/async/jobs/team-join-reminder";
import { buildTeamCaptainChangedNotice } from "@/server/participants/participant-removal-core";
import {
  sendParticipantRemovalNoticeEmail,
  type ParticipantRemovalNoticeKind,
} from "@/server/participants/participant-removal-notices";
import {
  buildCaptainOfferAnsweredNotice,
  buildCaptainOfferReceivedNotice,
} from "@/server/teams/team-captain-offer-core";
import {
  buildTeamCancelledBelowMinimumNotice,
  buildTeamJoinReminderNotice,
  sendTeamCloseNoticeEmail,
  type TeamCloseNotice,
  type TeamCloseNoticeKind,
  type TeamShortfall,
} from "@/server/teams/team-close-notices";

const base = "https://lombakita.local";
const recipient = { toEmail: "delivered@resend.dev", recipientId: "user_1" };
// 23.59 WIB on 15 December 2026.
const closesAt = new Date("2026-12-15T16:59:00.000Z");
const teamPagePath = "/competitions/lk-univ/robot/registration";

const sentEmail = (): { subject: string; text: string } => {
  expect(sendEmailMock).toHaveBeenCalledTimes(1);
  return sendEmailMock.mock.calls[0]![0] as { subject: string; text: string };
};

beforeEach(() => {
  vi.clearAllMocks();
  sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
});

type CloseCase = {
  name: string;
  kind: TeamCloseNoticeKind;
  build: (language: AppLanguage) => TeamCloseNotice;
  expected: Record<AppLanguage, TeamCloseNotice>;
};

const reminderFor =
  (pendingInvitees: string[], shortfall: TeamShortfall | null) => (language: AppLanguage) =>
    buildTeamJoinReminderNotice({
      competitionTitle: "Robot",
      closesAt,
      pendingInvitees,
      shortfall,
      language,
    });

const canceledFor = (memberCount: number, minTeamSize: number) => (language: AppLanguage) =>
  buildTeamCancelledBelowMinimumNotice({
    competitionTitle: "Robot",
    memberCount,
    minTeamSize,
    language,
  });

const reminderTitles = {
  id: "Pendaftaran Robot ditutup dalam 24 jam",
  en: "Registration for Robot closes within 24 hours",
};
const closeSentences = {
  id: "Pendaftaran ditutup pada 15 Desember 2026 pukul 23.59 WIB.",
  en: "Registration closes on 15 December 2026 at 23:59 WIB.",
};
const canceledTitles = {
  id: "Pendaftaran tim dibatalkan otomatis untuk Robot",
  en: "Team registration canceled automatically for Robot",
};
const canceledRest = {
  id: "Karena itu pendaftaran tim dibatalkan secara otomatis. Tim Anda tetap ada bersama anggota yang sudah bergabung. Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda.",
  en: "So the team registration was canceled automatically. Your team stays, with the members who have joined. The organizer did not cancel it, and it was not canceled at your request.",
};

const closeCases: CloseCase[] = [
  {
    name: "a reminder with two pending invitations and a shortfall",
    kind: "team_join_reminder",
    build: reminderFor(["Sari", "Dewi"], { missingMemberCount: 2, minTeamSize: 4 }),
    expected: {
      id: {
        title: reminderTitles.id,
        body: `${closeSentences.id} Undangan untuk Sari, Dewi belum diterima. Tim Anda masih membutuhkan 2 anggota lagi untuk mencapai jumlah minimal 4 anggota. Jika sampai saat itu jumlah anggota masih kurang, pendaftaran tim dibatalkan secara otomatis. Anda masih dapat membatalkan undangan dan mengundang orang lain sebelum pendaftaran ditutup.`,
      },
      en: {
        title: reminderTitles.en,
        body: `${closeSentences.en} Still waiting for an answer from: Sari, Dewi. Your team still needs 2 more members to reach the minimum of 4 members. If the team still has too few members by then, the team registration is canceled automatically. You can still cancel invitations and invite other people before registration closes.`,
      },
    },
  },
  {
    name: "a reminder of a full team with one pending invitation",
    kind: "team_join_reminder",
    build: reminderFor(["Sari"], null),
    expected: {
      id: {
        title: reminderTitles.id,
        body: `${closeSentences.id} Undangan untuk Sari belum diterima. Undangan yang belum diterima sampai saat itu tidak dapat diterima lagi. Anda masih dapat membatalkan undangan dan mengundang orang lain sebelum pendaftaran ditutup.`,
      },
      en: {
        title: reminderTitles.en,
        body: `${closeSentences.en} Still waiting for an answer from: Sari. Invitations not accepted by then can no longer be accepted. You can still cancel invitations and invite other people before registration closes.`,
      },
    },
  },
  {
    name: "a reminder of a team one member short with no invitation",
    kind: "team_join_reminder",
    build: reminderFor([], { missingMemberCount: 1, minTeamSize: 3 }),
    expected: {
      id: {
        title: reminderTitles.id,
        body: `${closeSentences.id} Tim Anda masih membutuhkan 1 anggota lagi untuk mencapai jumlah minimal 3 anggota. Jika sampai saat itu jumlah anggota masih kurang, pendaftaran tim dibatalkan secara otomatis. Anda masih dapat mengundang anggota baru sebelum pendaftaran ditutup.`,
      },
      en: {
        title: reminderTitles.en,
        body: `${closeSentences.en} Your team still needs 1 more member to reach the minimum of 3 members. If the team still has too few members by then, the team registration is canceled automatically. You can still invite new members before registration closes.`,
      },
    },
  },
  {
    name: "a team canceled with two members",
    kind: "team_cancelled_below_minimum",
    build: canceledFor(2, 3),
    expected: {
      id: {
        title: canceledTitles.id,
        body: `Saat pendaftaran ditutup, tim Anda baru memiliki 2 anggota, kurang dari jumlah minimal 3 anggota. ${canceledRest.id}`,
      },
      en: {
        title: canceledTitles.en,
        body: `When registration closed, your team had only 2 members, fewer than the minimum of 3 members. ${canceledRest.en}`,
      },
    },
  },
  {
    name: "a team canceled with one member",
    kind: "team_cancelled_below_minimum",
    build: canceledFor(1, 2),
    expected: {
      id: {
        title: canceledTitles.id,
        body: `Saat pendaftaran ditutup, tim Anda baru memiliki 1 anggota, kurang dari jumlah minimal 2 anggota. ${canceledRest.id}`,
      },
      en: {
        title: canceledTitles.en,
        body: `When registration closed, your team had only 1 member, fewer than the minimum of 2 members. ${canceledRest.en}`,
      },
    },
  },
];

const teamLines = {
  id: `Buka tim Anda di ${base}${teamPagePath}.`,
  en: `Open your team at ${base}${teamPagePath}.`,
};

describe.each(["id", "en"] as const)("a team closing notice in %s", (language) => {
  it.each(closeCases)("words $name", ({ build, expected }) => {
    expect(build(language)).toEqual(expected[language]);
  });

  it.each(closeCases)("emails $name", async ({ kind, build, expected }) => {
    await sendTeamCloseNoticeEmail({
      ...recipient,
      kind,
      notice: build(language),
      teamPagePath,
      language,
    });

    const { subject, text } = sentEmail();
    expect(subject).toBe(expected[language].title);
    expect(text).toBe(`${expected[language].body}\n\n${teamLines[language]}`);
  });
});

type CaptainNotice = { inboxTitle: string; emailSubject: string; body: string };

type CaptainCase = {
  name: string;
  kind: ParticipantRemovalNoticeKind;
  build: (language: AppLanguage) => CaptainNotice;
  expected: Record<AppLanguage, CaptainNotice>;
};

const changedFor = (recipientIsNewCaptain: boolean) => (language: AppLanguage) =>
  buildTeamCaptainChangedNotice({
    teamName: "Biru",
    competitionTitle: "Robot",
    newCaptainName: "Citra",
    recipientIsNewCaptain,
    language,
  });

const answeredFor = (answer: "accepted" | "declined" | "lapsed") => (language: AppLanguage) =>
  buildCaptainOfferAnsweredNotice({ answer, memberName: "Sari", teamName: "Biru", language });

const changedHeads = {
  id: { inboxTitle: "Kapten tim berganti", emailSubject: "Kapten tim Biru berganti" },
  en: { inboxTitle: "Team captain changed", emailSubject: "The captain of the team Biru changed" },
};

const captainCases: CaptainCase[] = [
  {
    name: "a new captain, to the new captain",
    kind: "team_captain_changed",
    build: changedFor(true),
    expected: {
      id: { ...changedHeads.id, body: "Anda sekarang kapten tim Biru di Robot." },
      en: { ...changedHeads.en, body: "You are now the captain of the team Biru in Robot." },
    },
  },
  {
    name: "a new captain, to another member",
    kind: "team_captain_changed",
    build: changedFor(false),
    expected: {
      id: { ...changedHeads.id, body: "Kapten tim Biru sekarang Citra." },
      en: { ...changedHeads.en, body: "The captain of the team Biru is now Citra." },
    },
  },
  {
    name: "a received offer",
    kind: "team_captain_offer_received",
    build: (language) =>
      buildCaptainOfferReceivedNotice({
        captainName: "Andi",
        teamName: "Biru",
        competitionTitle: "Robot",
        language,
      }),
    expected: {
      id: {
        inboxTitle: "Tawaran kapten",
        emailSubject: "Tawaran menjadi kapten tim Biru",
        body: "Andi menawarkan peran kapten tim Biru di Robot. Buka Kotak masuk untuk menerima atau menolak.",
      },
      en: {
        inboxTitle: "Captain offer",
        emailSubject: "Offer to be captain of the team Biru",
        body: "Andi offers you the role of captain of the team Biru in Robot. Open the Inbox to accept or decline.",
      },
    },
  },
  {
    name: "an accepted offer",
    kind: "team_captain_offer_answered",
    build: answeredFor("accepted"),
    expected: {
      id: {
        inboxTitle: "Tawaran diterima",
        emailSubject: "Sari menerima peran kapten tim Biru",
        body: "Sari sekarang kapten tim Biru.",
      },
      en: {
        inboxTitle: "Offer accepted",
        emailSubject: "Sari accepted the role of captain of the team Biru",
        body: "Sari is now the captain of the team Biru.",
      },
    },
  },
  {
    name: "a declined offer",
    kind: "team_captain_offer_answered",
    build: answeredFor("declined"),
    expected: {
      id: {
        inboxTitle: "Tawaran ditolak",
        emailSubject: "Sari menolak peran kapten tim Biru",
        body: "Sari menolak tawaran menjadi kapten tim Biru. Anda tetap kapten.",
      },
      en: {
        inboxTitle: "Offer declined",
        emailSubject: "Sari declined the role of captain of the team Biru",
        body: "Sari declined the offer to be captain of the team Biru. You are still the captain.",
      },
    },
  },
  {
    name: "a lapsed offer",
    kind: "team_captain_offer_answered",
    build: answeredFor("lapsed"),
    expected: {
      id: {
        inboxTitle: "Tawaran kapten tidak berlaku",
        emailSubject: "Tawaran kapten tim Biru tidak berlaku",
        body: "Tawaran kapten untuk Sari tidak berlaku lagi karena Sari tidak lagi menjadi anggota aktif tim. Anda tetap kapten.",
      },
      en: {
        inboxTitle: "Captain offer no longer valid",
        emailSubject: "Your captain offer for the team Biru is no longer valid",
        body: "Your captain offer to Sari is no longer valid because Sari is no longer an active member of the team. You are still the captain.",
      },
    },
  },
];

const registrationsLines = {
  id: `Buka pendaftaran Anda di ${base}/candidate-dashboard/registrations.`,
  en: `Open your registrations at ${base}/candidate-dashboard/registrations.`,
};

describe.each(["id", "en"] as const)("a captain notice in %s", (language) => {
  it.each(captainCases)("words $name", ({ build, expected }) => {
    expect(build(language)).toEqual(expected[language]);
  });

  it.each(captainCases)("emails $name", async ({ kind, build, expected }) => {
    await sendParticipantRemovalNoticeEmail({
      ...recipient,
      kind,
      notice: build(language),
      language,
    });

    const { subject, text } = sentEmail();
    expect(subject).toBe(expected[language].emailSubject);
    expect(text).toBe(`${expected[language].body}\n\n${registrationsLines[language]}`);
  });
});

// Each select() serves the next result, whichever way the query is chained.
const databaseServing = (reads: unknown[][]) => ({
  select: () => {
    const rows = reads.shift() ?? [];
    const chain: Record<string, unknown> = { limit: () => Promise.resolve(rows) };
    for (const step of ["from", "innerJoin", "leftJoin", "where"]) chain[step] = () => chain;
    return chain;
  },
});

const jobWith = <Job>(data: Record<string, unknown>): Job => ({ id: "job_1", data }) as Job;

const englishAccount = { email: "delivered@resend.dev", language: "en" };
const offerRow = {
  fromUserId: "u_1",
  toUserId: "u_2",
  teamName: "Biru",
  competitionTitle: "Robot",
};
type HandOverCase = {
  name: string;
  reads: () => unknown[][];
  run: () => Promise<void>;
  send: typeof sendTeamCloseNoticeEmail | typeof sendParticipantRemovalNoticeEmail;
  row: { userId: string; title: string; body: string };
  sent: Record<string, unknown>;
};

const canceledBody =
  "When registration closed, your team had only 1 member, fewer than the minimum of 2 members. So the team registration was canceled automatically. Your team stays, with the members who have joined. The organizer did not cancel it, and it was not canceled at your request.";
const reminderBody =
  "Registration closes on 15 December 2026 at 23:59 WIB. Your team still needs 2 more members to reach the minimum of 3 members. If the team still has too few members by then, the team registration is canceled automatically. You can still invite new members before registration closes.";

const handOverCases: HandOverCase[] = [
  {
    name: "a team canceled below its minimum",
    reads: () => [
      [englishAccount],
      [{ competitionTitle: "Robot", competitionSlug: "robot", institutionSlug: "kampus" }],
    ],
    run: () =>
      processTeamCancelledBelowMinimumJob(
        jobWith({ studentId: "u_1", teamId: "team_1", memberCount: 1, minTeamSize: 2 }),
      ),
    send: sendTeamCloseNoticeEmail,
    row: {
      userId: "u_1",
      title: "Team registration canceled automatically for Robot",
      body: canceledBody,
    },
    sent: {
      kind: "team_cancelled_below_minimum",
      recipientId: "u_1",
      notice: {
        title: "Team registration canceled automatically for Robot",
        body: canceledBody,
      },
      teamPagePath: "/competitions/kampus/robot/registration",
    },
  },
  {
    name: "a new captain",
    reads: () => [
      [{ teamName: "Biru", competitionTitle: "Robot" }],
      [englishAccount],
      [{ name: "Citra" }],
    ],
    run: () =>
      processTeamCaptainChangedJob(
        jobWith({ teamId: "team_1", recipientUserId: "u_1", newCaptainUserId: "u_2" }),
      ),
    send: sendParticipantRemovalNoticeEmail,
    row: {
      userId: "u_1",
      title: "Team captain changed",
      body: "The captain of the team Biru is now Citra.",
    },
    sent: {
      kind: "team_captain_changed",
      recipientId: "u_1",
      notice: {
        inboxTitle: "Team captain changed",
        emailSubject: "The captain of the team Biru changed",
        body: "The captain of the team Biru is now Citra.",
      },
    },
  },
  {
    name: "an answered captain offer",
    reads: () => [[offerRow], [englishAccount], [{ name: "Sari" }]],
    run: () =>
      processTeamCaptainOfferAnsweredJob(jobWith({ offerId: "offer_1", answer: "accepted" })),
    send: sendParticipantRemovalNoticeEmail,
    row: {
      userId: "u_1",
      title: "Offer accepted",
      body: "Sari is now the captain of the team Biru.",
    },
    sent: {
      kind: "team_captain_offer_answered",
      recipientId: "u_1",
      notice: {
        inboxTitle: "Offer accepted",
        emailSubject: "Sari accepted the role of captain of the team Biru",
        body: "Sari is now the captain of the team Biru.",
      },
    },
  },
  {
    name: "a received captain offer",
    reads: () => [[offerRow], [englishAccount], [{ name: "Andi" }]],
    run: () => processTeamCaptainOfferReceivedJob(jobWith({ offerId: "offer_1" })),
    send: sendParticipantRemovalNoticeEmail,
    row: {
      userId: "u_2",
      title: "Captain offer",
      body: "Andi offers you the role of captain of the team Biru in Robot. Open the Inbox to accept or decline.",
    },
    sent: {
      kind: "team_captain_offer_received",
      recipientId: "u_2",
      notice: {
        inboxTitle: "Captain offer",
        emailSubject: "Offer to be captain of the team Biru",
        body: "Andi offers you the role of captain of the team Biru in Robot. Open the Inbox to accept or decline.",
      },
    },
  },
  {
    name: "a join reminder",
    reads: () => [
      [
        {
          captainId: "u_1",
          captainEmail: "delivered@resend.dev",
          captainLanguage: "en",
          competitionTitle: "Robot",
          competitionSlug: "robot",
          institutionSlug: "kampus",
          minTeamSize: 3,
          registrationEndAt: closesAt,
          competitionStatus: "published",
          cancelledAt: null,
          deletedAt: null,
          queuedCloseIsCurrent: true,
        },
      ],
    ],
    run: () => processTeamJoinReminderJob(jobWith({ teamId: "team_1", markedClose: "2027-01-01" })),
    send: sendTeamCloseNoticeEmail,
    row: {
      userId: "u_1",
      title: "Registration for Robot closes within 24 hours",
      body: reminderBody,
    },
    sent: {
      kind: "team_join_reminder",
      recipientId: "u_1",
      notice: { title: "Registration for Robot closes within 24 hours", body: reminderBody },
      teamPagePath: "/competitions/kampus/robot/registration",
    },
  },
];

describe("each job about a team, for an account in English", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // One hour before the close, so the join reminder is still due.
    vi.setSystemTime(new Date("2026-12-15T15:59:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it.each(handOverCases)(
    "writes the inbox row and hands the email English for $name",
    async ({ reads, run, send, row, sent }) => {
      mockGetDb.mockReturnValue(databaseServing(reads()));

      await run();

      expect(mockWriteInbox).toHaveBeenCalledOnce();
      expect(mockWriteInbox.mock.calls[0]![1]).toMatchObject(row);
      expect(send).toHaveBeenCalledExactlyOnceWith({
        ...sent,
        toEmail: englishAccount.email,
        language: "en",
      });
    },
  );
});
