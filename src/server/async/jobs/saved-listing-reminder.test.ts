// @vitest-environment node

// The words of the saved listing reminder: the title, each body line and the link line of the email.
// The job and the email sender are the real ones. Only the database, the inbox writer and the email
// provider are replaced.

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteNotification, mockLoggerWarn, serverEnv, sendEmailMock } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteNotification: vi.fn(),
    mockLoggerWarn: vi.fn(),
    serverEnv: {
      resendApiKey: "re_test_key",
      authEmailFrom: "noreply@seed.lombakita.local",
      authUrl: "https://lombakita.local",
      appBaseUrl: undefined as string | undefined,
      emailDeliveryEnabled: true,
      appEnv: "test",
    },
    sendEmailMock: vi.fn(),
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: mockLoggerWarn, error: vi.fn() },
}));
vi.mock("@/server/notifications/notification-service", () => ({
  writeNotification: mockWriteNotification,
}));
vi.mock("@/config/env.server", () => ({ serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.local" } }));
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send: sendEmailMock } };
  }),
}));

import { formatWib } from "@/lib/dates/date-format";
import type { SavedListingReminderPayload } from "@/server/async/contracts";
import {
  processSavedListingReminderJob,
  type SavedListingReminderJob,
} from "./saved-listing-reminder";

afterEach(() => vi.clearAllMocks());

const USER_ROW = { email: "delivered@resend.dev", language: "id" };
const REPOST_LISTING_ROW = {
  title: "Lomba Esai",
  slug: "lomba-esai",
  channel: "staff_repost",
  institutionSlug: "lombakita-house",
};
const HOSTED_LISTING_ROW = {
  title: "Lomba Hosted",
  slug: "lomba-hosted",
  channel: "hosted",
  institutionSlug: "penyelenggara-a",
};

const DATE_ONLY_CLOSE = "2090-12-10T16:59:00.000Z";
const STATED_CLOSE = "2090-12-10T08:00:00.000Z";

// A select serving one result per call, in call order. The chain ends in a limit or in an order, and
// the order step is awaited as it is in the job.
const sequencedSelect = (reads: Record<string, unknown>[][]) => {
  let call = 0;
  return vi.fn(() => {
    const rows = reads[call++] ?? [];
    const chain: Record<string, unknown> = {};
    for (const step of ["from", "innerJoin", "where", "orderBy"]) {
      chain[step] = vi.fn(() => chain);
    }
    chain.limit = vi.fn().mockResolvedValue(rows);
    chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject);
    return chain;
  });
};

const cabangRow = (
  title: string,
  registrationEnd: { at: string; hasTime: boolean } | null,
  submissionDeadline: { at: string; hasTime: boolean } | null = null,
  cancelledAt: Date | null = null,
) => ({
  title,
  registrationEndAt: registrationEnd === null ? null : new Date(registrationEnd.at),
  registrationEndHasTime: registrationEnd?.hasTime ?? null,
  submissionDeadlineAt: submissionDeadline === null ? null : new Date(submissionDeadline.at),
  submissionDeadlineHasTime: submissionDeadline?.hasTime ?? null,
  cancelledAt,
});

const reminderJob = (data: Partial<SavedListingReminderPayload> = {}): SavedListingReminderJob =>
  ({
    id: "job_t",
    data: {
      userId: "u_1",
      competitionId: "c_1",
      deadlineKind: "registration_close",
      reminderKind: "three_days",
      closeAt: DATE_ONLY_CLOSE,
      ...data,
    },
  }) as unknown as SavedListingReminderJob;

const stageReads = (reads: Record<string, unknown>[][]) => {
  mockGetDb.mockReturnValue({ select: sequencedSelect(reads) });
  mockWriteNotification.mockResolvedValue(undefined);
  sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
};

const sentEmail = () => sendEmailMock.mock.calls[0]?.[0] as Record<string, string>;
const inboxCall = () => mockWriteNotification.mock.calls[0];

describe("processSavedListingReminderJob", () => {
  it("words a one-cabang repost registration close three days before, with the organiser link line", async () => {
    stageReads([
      [USER_ROW],
      [REPOST_LISTING_ROW],
      [cabangRow("Cabang Esai", { at: DATE_ONLY_CLOSE, hasTime: false })],
    ]);

    await processSavedListingReminderJob(reminderJob());

    const title = "Pendaftaran Lomba Esai ditutup dalam 3 hari";
    const body = ["Ditutup 10 Desember 2090.", "Daftar lewat tautan penyelenggara."].join("\n");
    expect(inboxCall()?.slice(1)).toEqual(["u_1", "saved_listing_reminder", title, body]);
    expect(sentEmail().to).toBe("delivered@resend.dev");
    expect(sentEmail().subject).toBe(title);
    expect(sentEmail().text).toBe(
      [
        body,
        "",
        "Lihat lombanya di https://lombakita.local/competitions/lombakita-house/lomba-esai.",
      ].join("\n"),
    );
  });

  it("words a three-cabang repost one day before, naming only the cabang that close at that time", async () => {
    stageReads([
      [USER_ROW],
      [REPOST_LISTING_ROW],
      [
        cabangRow("Cabang Poster", { at: STATED_CLOSE, hasTime: true }),
        cabangRow("Cabang Video", { at: STATED_CLOSE, hasTime: true }),
        cabangRow("Cabang Esai", { at: "2090-12-14T08:00:00.000Z", hasTime: true }),
      ],
    ]);

    await processSavedListingReminderJob(
      reminderJob({ reminderKind: "one_day", closeAt: STATED_CLOSE }),
    );

    const title = "Pendaftaran Lomba Esai ditutup besok";
    const body = [
      `Ditutup ${formatWib(STATED_CLOSE, "longDateTime")}.`,
      "Cabang: Cabang Poster, Cabang Video.",
      "Daftar lewat tautan penyelenggara.",
    ].join("\n");
    expect(inboxCall()?.slice(1)).toEqual(["u_1", "saved_listing_reminder", title, body]);
    expect(sentEmail().subject).toBe(title);
  });

  it("words a hosted listing with the time of the close, no cabang line and no organiser line", async () => {
    stageReads([[USER_ROW], [HOSTED_LISTING_ROW]]);

    await processSavedListingReminderJob(reminderJob({ closeAt: STATED_CLOSE }));

    const title = "Pendaftaran Lomba Hosted ditutup dalam 3 hari";
    const body = `Ditutup ${formatWib(STATED_CLOSE, "longDateTime")}.`;
    expect(inboxCall()?.slice(1)).toEqual(["u_1", "saved_listing_reminder", title, body]);
    expect(sentEmail().text).toBe(
      [
        body,
        "",
        "Lihat lombanya di https://lombakita.local/competitions/penyelenggara-a/lomba-hosted.",
      ].join("\n"),
    );
  });

  it("words a hosted listing of several cabang with the cabang line and no organiser line", async () => {
    stageReads([
      [USER_ROW],
      [HOSTED_LISTING_ROW],
      [
        cabangRow("Cabang Biologi", { at: DATE_ONLY_CLOSE, hasTime: false }),
        cabangRow("Cabang Fisika", { at: DATE_ONLY_CLOSE, hasTime: false }),
        cabangRow("Cabang Kimia", { at: "2090-12-14T16:59:00.000Z", hasTime: false }),
      ],
    ]);

    await processSavedListingReminderJob(reminderJob());

    const title = "Pendaftaran Lomba Hosted ditutup dalam 3 hari";
    const body = ["Ditutup 10 Desember 2090.", "Cabang: Cabang Biologi, Cabang Fisika."].join("\n");
    expect(inboxCall()?.slice(1)).toEqual(["u_1", "saved_listing_reminder", title, body]);
  });

  it("sends nothing for a hosted close whose cabang were cancelled", async () => {
    stageReads([
      [USER_ROW],
      [HOSTED_LISTING_ROW],
      [
        cabangRow(
          "Cabang Biologi",
          { at: DATE_ONLY_CLOSE, hasTime: false },
          null,
          new Date("2090-12-11T03:00:00.000Z"),
        ),
      ],
    ]);

    await processSavedListingReminderJob(reminderJob());

    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({
        event: "saved.listing.reminder",
        reason: "no_open_cabang_at_close",
        competitionId: "c_1",
      }),
    );
  });

  it("words the submission kind with its own title, the cabang line and no organiser line", async () => {
    const submissionClose = "2090-12-20T16:59:00.000Z";
    stageReads([
      [USER_ROW],
      [REPOST_LISTING_ROW],
      [
        cabangRow(
          "Cabang Poster",
          { at: DATE_ONLY_CLOSE, hasTime: false },
          { at: submissionClose, hasTime: false },
        ),
        cabangRow(
          "Cabang Video",
          { at: DATE_ONLY_CLOSE, hasTime: false },
          { at: submissionClose, hasTime: false },
        ),
      ],
    ]);

    await processSavedListingReminderJob(
      reminderJob({
        deadlineKind: "submission_deadline",
        reminderKind: "one_day",
        closeAt: submissionClose,
      }),
    );

    const title = "Pengumpulan karya Lomba Esai ditutup besok";
    const body = ["Ditutup 20 Desember 2090.", "Cabang: Cabang Poster, Cabang Video."].join("\n");
    expect(inboxCall()?.slice(1)).toEqual(["u_1", "saved_listing_reminder", title, body]);
    expect(sentEmail().subject).toBe(title);
  });

  it("words the submission kind three days before", async () => {
    const submissionClose = "2090-12-20T16:59:00.000Z";
    stageReads([
      [USER_ROW],
      [REPOST_LISTING_ROW],
      [
        cabangRow(
          "Cabang Poster",
          { at: DATE_ONLY_CLOSE, hasTime: false },
          { at: submissionClose, hasTime: false },
        ),
      ],
    ]);

    await processSavedListingReminderJob(
      reminderJob({ deadlineKind: "submission_deadline", closeAt: submissionClose }),
    );

    expect(sentEmail().subject).toBe("Pengumpulan karya Lomba Esai ditutup dalam 3 hari");
  });

  it("logs and sends nothing when the user is missing", async () => {
    stageReads([[]]);

    await processSavedListingReminderJob(reminderJob());

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({
        event: "saved.listing.reminder",
        reason: "user_not_found",
        userId: "u_1",
      }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("logs and sends nothing when the listing is missing or no longer visible", async () => {
    stageReads([[USER_ROW], []]);

    await processSavedListingReminderJob(reminderJob());

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({
        event: "saved.listing.reminder",
        reason: "competition_not_visible",
        competitionId: "c_1",
      }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});
