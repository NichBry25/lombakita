// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteNotification, mockSendRepostNoticeEmail, mockLoggerWarn } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteNotification: vi.fn(),
    mockSendRepostNoticeEmail: vi.fn(),
    mockLoggerWarn: vi.fn(),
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
vi.mock("@/server/notifications/notification-email", () => ({
  sendRepostNoticeEmail: mockSendRepostNoticeEmail,
}));

import { makeSequencedSelect } from "@/server/testing/operator-writer-stubs";
import { processRepostNoticeJob, type RepostNoticeJob } from "./repost-notice";

const USER_ROW = { email: "poster@seed.lombakita.local", language: "id" };
const LIVE_COMPETITION_ROW = { title: "Lomba Esai", takenDownReason: null };
const TAKEN_DOWN_COMPETITION_ROW = { title: "Lomba Esai", takenDownReason: "Duplikat listing" };

const noticeJob = (data: Record<string, unknown>): RepostNoticeJob =>
  ({ id: "job_t", data }) as unknown as RepostNoticeJob;

const payloadOf = (kind: string, extra: Record<string, unknown> = {}) => ({
  recipientUserId: "u_1",
  competitionId: "c_1",
  kind,
  epoch: 1,
  ...extra,
});

const mockReads = (competitionRow: Record<string, unknown> | null) => {
  mockGetDb.mockReturnValue({
    select: makeSequencedSelect([[USER_ROW], competitionRow === null ? [] : [competitionRow]]),
  });
  mockSendRepostNoticeEmail.mockResolvedValue(undefined);
  mockWriteNotification.mockResolvedValue(undefined);
};

type KindCase = {
  kind: string;
  competitionRow: Record<string, unknown>;
  extra: Record<string, unknown>;
  audience: "poster" | "claimant";
  title: string;
  body: string;
};

const KIND_CASES: KindCase[] = [
  {
    kind: "poster_taken_down",
    competitionRow: TAKEN_DOWN_COMPETITION_ROW,
    extra: {},
    audience: "poster",
    title: "Repost Anda sudah diturunkan",
    body: "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat listing.",
  },
  {
    kind: "poster_takedown_final",
    competitionRow: TAKEN_DOWN_COMPETITION_ROW,
    extra: {},
    audience: "poster",
    title: "Penurunan repost Anda sekarang final",
    body: "Lomba Esai sudah diturunkan sebelumnya. Penyelenggaranya meminta info ini diturunkan, jadi repost ini tidak bisa dipulihkan. Alasan: Duplikat listing.",
  },
  {
    kind: "poster_claimed",
    competitionRow: LIVE_COMPETITION_ROW,
    extra: {},
    audience: "poster",
    title: "Repost Anda sudah diambil alih penyelenggara",
    body: "Lomba Esai sekarang dikelola penyelenggaranya. Anda tidak bisa mengubahnya lagi.",
  },
  {
    kind: "claimant_approved_move",
    competitionRow: LIVE_COMPETITION_ROW,
    extra: {},
    audience: "claimant",
    title: "Klaim lomba Anda disetujui",
    body: "Lomba Esai sekarang ada di institusi Anda.",
  },
  {
    kind: "claimant_approved_take_down",
    competitionRow: TAKEN_DOWN_COMPETITION_ROW,
    extra: {},
    audience: "claimant",
    title: "Klaim lomba Anda disetujui",
    body: "Lomba Esai sudah diturunkan dari Lombakita.",
  },
  {
    kind: "claimant_refused",
    competitionRow: LIVE_COMPETITION_ROW,
    extra: { note: "Bukti tidak cocok" },
    audience: "claimant",
    title: "Klaim lomba Anda ditolak",
    body: "Staf menolak klaim atas Lomba Esai. Catatan staf: Bukti tidak cocok.",
  },
  {
    kind: "claimant_disputed",
    competitionRow: LIVE_COMPETITION_ROW,
    extra: {},
    audience: "claimant",
    title: "Klaim lomba Anda sedang diperiksa",
    body: "Lomba Esai juga diklaim pihak lain. Staf akan memeriksa klaim Anda.",
  },
  {
    kind: "claimant_overturned",
    competitionRow: LIVE_COMPETITION_ROW,
    extra: {},
    audience: "claimant",
    title: "Klaim lomba Anda dibatalkan",
    body: "Staf memutuskan Lomba Esai milik pihak lain.",
  },
];

describe("processRepostNoticeJob", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(KIND_CASES)(
    "$kind writes the inbox row and emails the same words",
    async ({ kind, competitionRow, extra, audience, title, body }) => {
      mockReads(competitionRow);

      await processRepostNoticeJob(noticeJob(payloadOf(kind, extra)));

      expect(mockWriteNotification).toHaveBeenCalledWith(
        expect.anything(),
        "u_1",
        "repost_notice",
        title,
        body,
      );
      expect(mockSendRepostNoticeEmail).toHaveBeenCalledWith({
        toEmail: "poster@seed.lombakita.local",
        recipientId: "u_1",
        title,
        body,
        audience,
        language: "id",
      });
    },
  );

  it("leaves 'Catatan staf' out of a refusal that has no note", async () => {
    mockReads(LIVE_COMPETITION_ROW);

    await processRepostNoticeJob(noticeJob(payloadOf("claimant_refused")));

    const expectedBody = "Staf menolak klaim atas Lomba Esai.";
    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "repost_notice",
      "Klaim lomba Anda ditolak",
      expectedBody,
    );
    expect(mockSendRepostNoticeEmail).toHaveBeenCalledWith(
      expect.objectContaining({ body: expectedBody }),
    );
  });

  it("keeps the full stop of a staff note that already ends in one", async () => {
    mockReads(LIVE_COMPETITION_ROW);

    await processRepostNoticeJob(
      noticeJob(payloadOf("claimant_refused", { note: "Bukti tidak cocok." })),
    );

    expect(mockSendRepostNoticeEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "Staf menolak klaim atas Lomba Esai. Catatan staf: Bukti tidak cocok.",
      }),
    );
  });

  it("rethrows when the email fails, after the inbox row was written", async () => {
    mockReads(LIVE_COMPETITION_ROW);
    mockSendRepostNoticeEmail.mockRejectedValueOnce(new Error("smtp down"));

    await expect(processRepostNoticeJob(noticeJob(payloadOf("claimant_disputed")))).rejects.toThrow(
      "smtp down",
    );

    expect(mockWriteNotification).toHaveBeenCalledOnce();
  });

  it("logs notification.failed and sends nothing for an account that no longer exists", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[]]) });

    await processRepostNoticeJob(noticeJob(payloadOf("poster_claimed")));

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({ event: "repost.notice", reason: "user_not_found" }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendRepostNoticeEmail).not.toHaveBeenCalled();
  });

  it("logs notification.failed and sends nothing for a competition that no longer exists", async () => {
    mockReads(null);

    await processRepostNoticeJob(noticeJob(payloadOf("poster_claimed")));

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({ event: "repost.notice", reason: "competition_not_found" }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendRepostNoticeEmail).not.toHaveBeenCalled();
  });

  it("sends no takedown notice for a repost that was restored before the job ran", async () => {
    mockReads(LIVE_COMPETITION_ROW);

    await processRepostNoticeJob(noticeJob(payloadOf("poster_taken_down")));

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({ reason: "competition_not_taken_down" }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendRepostNoticeEmail).not.toHaveBeenCalled();
  });

  it("sends no final takedown notice for a repost that was restored before the job ran", async () => {
    mockReads(LIVE_COMPETITION_ROW);

    await processRepostNoticeJob(noticeJob(payloadOf("poster_takedown_final")));

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "notification.failed",
      expect.objectContaining({ reason: "competition_not_taken_down" }),
    );
    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendRepostNoticeEmail).not.toHaveBeenCalled();
  });
});
