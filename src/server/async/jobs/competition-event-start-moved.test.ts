// @vitest-environment node
//
// What the event start notice says and who it reaches: every registration that is not cancelled,
// the inbox row first and the email second, and one failing email never stops the next recipient.

import { afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { formatWib } from "@/lib/dates/date-format";

const { mockGetDb, mockWriteNotification, mockSendCompetitionEventStartMovedEmail } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteNotification: vi.fn(),
    mockSendCompetitionEventStartMovedEmail: vi.fn(),
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// Only the throwing primitive is mocked, so the real `writeInboxNotificationSafely` runs.
vi.mock("@/server/notifications/notification-service", () => ({
  writeNotification: mockWriteNotification,
}));
vi.mock("@/server/notifications/notification-email", () => ({
  sendCompetitionEventStartMovedEmail: mockSendCompetitionEventStartMovedEmail,
}));

import {
  processCompetitionEventStartMovedJob,
  type CompetitionEventStartMovedJob,
} from "./competition-event-start-moved";

const NEW_START_ISO = "2026-12-10T02:00:00.000Z";

// Each select() shifts the next canned result. The where condition is captured so the test can
// read what the worker asked for, because a mock that ignores it would return the same rows for
// any filter.
function makeDb(queue: unknown[][]) {
  const capturedConditions: unknown[] = [];
  return {
    capturedConditions,
    select: () => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {
        from: () => chain,
        innerJoin: () => chain,
        where: (condition: unknown) => {
          capturedConditions.push(condition);
          return chain;
        },
        limit: () => Promise.resolve(rows),
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return chain;
    },
  };
}

const startMovedJob = (): CompetitionEventStartMovedJob =>
  ({
    id: "job_start",
    data: { competitionId: "comp_1", newEventStartAtIso: NEW_START_ISO },
  }) as unknown as CompetitionEventStartMovedJob;

const COMPETITION_ROW = { title: "Lomba Uji" };
const NOT_CANCELLED_RECIPIENTS = [
  { userId: "u_1", registrationId: "reg_1", email: "a@seed.lombakita.local", language: "id" },
  { userId: "u_2", registrationId: "reg_2", email: "b@seed.lombakita.local", language: "id" },
];

describe("competition event start moved fan-out", () => {
  afterEach(() => vi.clearAllMocks());

  it("tells each registrant the new start in the inbox and by email", async () => {
    const db = makeDb([[COMPETITION_ROW], NOT_CANCELLED_RECIPIENTS]);
    mockGetDb.mockReturnValue(db);
    mockSendCompetitionEventStartMovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processCompetitionEventStartMovedJob(startMovedJob());

    const expectedBody = `Acara Lomba Uji sekarang dimulai ${formatWib(NEW_START_ISO, "longDateTime")}.`;
    expect(mockWriteNotification).toHaveBeenCalledTimes(2);
    for (const [userId, registrationId] of [
      ["u_1", "reg_1"],
      ["u_2", "reg_2"],
    ]) {
      expect(mockWriteNotification).toHaveBeenCalledWith(
        expect.anything(),
        userId,
        "competition_event_start_moved",
        "Jadwal acara berubah",
        expectedBody,
        { kind: "registration", registrationId },
      );
    }
    expect(mockSendCompetitionEventStartMovedEmail).toHaveBeenCalledTimes(2);
    expect(mockSendCompetitionEventStartMovedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: "a@seed.lombakita.local",
        competitionTitle: "Lomba Uji",
        newEventStartAtIso: NEW_START_ISO,
        language: "id",
      }),
    );
    expect(mockSendCompetitionEventStartMovedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: "b@seed.lombakita.local",
        competitionTitle: "Lomba Uji",
        newEventStartAtIso: NEW_START_ISO,
        language: "id",
      }),
    );

    const recipientQuery = new PgDialect().sqlToQuery(
      db.capturedConditions[1] as Parameters<PgDialect["sqlToQuery"]>[0],
    );
    expect(recipientQuery.sql).toContain('"status" <> $');
    expect(recipientQuery.params).toContain("cancelled");
  });

  it("an email failure does not stop the next recipient", async () => {
    mockGetDb.mockReturnValue(makeDb([[COMPETITION_ROW], NOT_CANCELLED_RECIPIENTS]));
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionEventStartMovedEmail
      .mockRejectedValueOnce(new Error("resend down"))
      .mockResolvedValueOnce(undefined);

    await expect(processCompetitionEventStartMovedJob(startMovedJob())).resolves.toBeUndefined();

    expect(mockWriteNotification).toHaveBeenCalledTimes(2);
    expect(mockSendCompetitionEventStartMovedEmail).toHaveBeenCalledTimes(2);
    expect(mockSendCompetitionEventStartMovedEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({ toEmail: "b@seed.lombakita.local" }),
    );
  });
});
