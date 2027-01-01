// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteNotification, mockSendCompetitionFreezeNoticeEmail } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteNotification: vi.fn(),
    mockSendCompetitionFreezeNoticeEmail: vi.fn(),
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/notifications/notification-service", () => ({
  writeNotification: mockWriteNotification,
}));
vi.mock("@/server/notifications/notification-email", () => ({
  sendCompetitionFreezeNoticeEmail: mockSendCompetitionFreezeNoticeEmail,
}));

import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";
import { formatWib } from "@/lib/dates/date-format";
import {
  processCompetitionFreezeNoticeJob,
  type CompetitionFreezeNoticeJob,
} from "./competition-freeze-notice";

const TITLE = "Lomba Esai Nasional 2027";
const EPOCH = new Date("2027-01-05T03:00:00Z").getTime();
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const GUIDELINE_TEXT = COMPETITION_GUIDELINE_WORDS.id.texts["tanpa-kata-sandi"];

const COMPETITION_ROW = {
  title: TITLE,
  slug: "lomba-esai",
  institutionId: "inst_1",
  institutionSlug: "komunitas-pena",
};

const RECIPIENTS = [
  { userId: "u_1", email: "satu@seed.lombakita.local", language: "id" },
  { userId: "u_2", email: "dua@seed.lombakita.local", language: "id" },
];

// A select that serves one result per call, in call order. The job awaits the competition read at
// limit and each recipient read at the end of its chain, so the chain answers at either end.
const makeSequencedSelect = (reads: unknown[][]) => {
  let call = 0;
  return vi.fn(() => {
    const rows = reads[call++] ?? [];
    const chain: Record<string, unknown> = {};
    for (const step of ["from", "innerJoin", "leftJoin", "where", "orderBy"]) {
      chain[step] = () => chain;
    }
    chain.limit = () => Promise.resolve(rows);
    chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject);
    return chain;
  });
};

const noticeJob = (data: Record<string, unknown>): CompetitionFreezeNoticeJob =>
  ({ id: "job_f", data }) as unknown as CompetitionFreezeNoticeJob;

const stageReads = (reads: unknown[][]): void => {
  mockGetDb.mockReturnValue({ select: makeSequencedSelect(reads) });
};

const organizerReads = [[COMPETITION_ROW], RECIPIENTS];
const participantReads = [[COMPETITION_ROW], RECIPIENTS, []];
// The lift without a date check also reads the competition's running payments, last.
const liftedParticipantReads = [[COMPETITION_ROW], RECIPIENTS, [], []];

describe("processCompetitionFreezeNoticeJob", () => {
  afterEach(() => vi.clearAllMocks());

  it("words each notice once for both channels", async () => {
    const decisionDate = formatWib(new Date("2027-01-12T03:00:00Z"), "longDate");
    const cases: Array<{
      payload: Record<string, unknown>;
      audience: "organizer" | "participants";
      title: string;
      body: string;
      reads?: unknown[][];
    }> = [
      {
        payload: {
          kind: "frozen",
          audience: "organizer",
          guidelineItem: "tanpa-kata-sandi",
          note: FREEZE_NOTE,
        },
        audience: "organizer",
        title: "Lomba Anda sedang diperiksa",
        body: `"${TITLE}" dibekukan untuk diperiksa. Pedoman: ${GUIDELINE_TEXT} Catatan staf: ${FREEZE_NOTE} Staf memutuskan paling lambat ${decisionDate}. Selama pemeriksaan Anda tetap dapat memverifikasi atau menolak bukti transfer.`,
      },
      {
        payload: { kind: "frozen", audience: "participants" },
        audience: "participants",
        title: "Lomba sedang diperiksa",
        body: `"${TITLE}" sedang diperiksa staf Lombakita. Disarankan untuk tidak transfer terlebih dahulu. Pendaftaran Anda tetap tersimpan.`,
      },
      {
        payload: {
          kind: "lifted",
          audience: "organizer",
          note: "Tidak terbukti",
          dateCheckRequired: false,
        },
        audience: "organizer",
        title: "Pemeriksaan selesai",
        body: `"${TITLE}" tidak lagi dibekukan. Catatan staf: Tidak terbukti.`,
      },
      {
        payload: {
          kind: "lifted",
          audience: "organizer",
          note: "Tidak terbukti",
          dateCheckRequired: true,
        },
        audience: "organizer",
        title: "Pemeriksaan selesai",
        body: `"${TITLE}" tidak lagi dibekukan. Catatan staf: Tidak terbukti. Batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan Tampilkan lagi.`,
      },
      {
        payload: { kind: "lifted", audience: "participants", dateCheckRequired: false },
        audience: "participants",
        title: "Pemeriksaan selesai",
        body: `"${TITLE}" selesai diperiksa. Pendaftaran Anda tetap tersimpan.`,
        reads: liftedParticipantReads,
      },
      {
        payload: { kind: "lifted", audience: "participants", dateCheckRequired: true },
        audience: "participants",
        title: "Pemeriksaan selesai",
        body: `"${TITLE}" selesai diperiksa. Penyelenggara akan memperbarui jadwalnya sebelum pendaftaran dibuka kembali.`,
      },
    ];

    for (const testCase of cases) {
      vi.clearAllMocks();
      mockWriteNotification.mockResolvedValue(undefined);
      mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);
      stageReads(
        testCase.reads ?? (testCase.audience === "organizer" ? organizerReads : participantReads),
      );

      await processCompetitionFreezeNoticeJob(
        noticeJob({ competitionId: "comp_1", epoch: EPOCH, ...testCase.payload }),
      );

      expect(mockWriteNotification).toHaveBeenCalledTimes(2);
      for (const call of mockWriteNotification.mock.calls) {
        expect(call[2]).toBe("competition_freeze_notice");
        expect(call[3]).toBe(testCase.title);
        expect(call[4]).toBe(testCase.body);
      }

      expect(mockSendCompetitionFreezeNoticeEmail).toHaveBeenCalledTimes(2);
      for (const [index, call] of mockSendCompetitionFreezeNoticeEmail.mock.calls.entries()) {
        expect(call[0]).toEqual({
          toEmail: RECIPIENTS[index]!.email,
          recipientId: RECIPIENTS[index]!.userId,
          title: testCase.title,
          body: testCase.body,
          audience: testCase.audience,
          institutionSlug: "komunitas-pena",
          competitionSlug: "lomba-esai",
          language: "id",
        });
      }
    }
  });

  const LIFT_NOW = new Date("2027-01-10T03:00:00Z");
  const PASSED = new Date("2027-01-09T03:00:00Z");
  const EARLIER = new Date("2027-01-11T03:00:00Z");
  const LATER = new Date("2027-01-12T03:00:00Z");

  const SAVED = `"${TITLE}" selesai diperiksa. Pendaftaran Anda tetap tersimpan.`;
  const OVER = `"${TITLE}" selesai diperiksa. Ada pembayaran yang batas waktunya sudah lewat, sehingga pendaftaran untuk pembayaran itu akan dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.`;

  const passedPayment = (
    id: string,
    payerUserId: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    id,
    payerUserId,
    dueAt: PASSED,
    anchorTeamId: null,
    proofStatus: null,
    resubmissionAllowed: null,
    ...overrides,
  });

  const seedRecipients = (userIds: string[]) =>
    userIds.map((userId) => ({ userId, email: `${userId}@seed.lombakita.local`, language: "id" }));

  const liftedJob = () =>
    noticeJob({
      competitionId: "comp_1",
      kind: "lifted",
      audience: "participants",
      dateCheckRequired: false,
      epoch: EPOCH,
    });

  it("tells of a passed deadline a person with a payment over and none still ahead", async () => {
    const recipients = seedRecipients(["u_1", "u_2", "u_3", "u_4", "u_5"]);
    const payments = [
      passedPayment("pay_1", "u_1"),
      passedPayment("pay_2", "u_1", { dueAt: EARLIER }),
      passedPayment("pay_3", "u_2"),
      passedPayment("pay_4", "u_2", { proofStatus: "pending_review" }),
      passedPayment("pay_5", "u_3", { dueAt: EARLIER, proofStatus: "pending_review" }),
      passedPayment("pay_6", "u_4", { proofStatus: "rejected" }),
      passedPayment("pay_7", "u_5", { proofStatus: "pending_review" }),
    ];
    const running = `${SAVED} Anda bisa melanjutkan pembayaran sampai ${formatWib(EARLIER, "longDateTime")} WIB.`;
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    for (const rows of [payments, [...payments].reverse()]) {
      mockWriteNotification.mockClear();
      stageReads([[COMPETITION_ROW], recipients, [], rows, []]);

      await processCompetitionFreezeNoticeJob(liftedJob(), LIFT_NOW);

      expect(mockWriteNotification.mock.calls.map((call) => call[4])).toEqual([
        running,
        OVER,
        SAVED,
        OVER,
        SAVED,
      ]);
    }
  });

  it("tells a team member of their own payment that is over, beside the team's waiting proof", async () => {
    const recipients = seedRecipients(["u_1", "u_2"]);
    const teamMembers = [
      { teamId: "team_1", userId: "u_1" },
      { teamId: "team_1", userId: "u_2" },
    ];
    const payments = [
      passedPayment("pay_team", "u_captain", {
        anchorTeamId: "team_1",
        proofStatus: "pending_review",
      }),
      passedPayment("pay_own", "u_1"),
    ];
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    for (const rows of [payments, [...payments].reverse()]) {
      mockWriteNotification.mockClear();
      stageReads([[COMPETITION_ROW], recipients, [], rows, [], teamMembers]);

      await processCompetitionFreezeNoticeJob(liftedJob(), LIFT_NOW);

      expect(mockWriteNotification.mock.calls.map((call) => call[4])).toEqual([OVER, SAVED]);
    }
  });

  const runningPayment = (
    id: string,
    dueAt: Date,
    proofStatus: string | null,
    resubmissionAllowed: boolean | null,
  ) => ({
    id,
    payerUserId: "u_1",
    dueAt,
    anchorTeamId: null,
    proofStatus,
    resubmissionAllowed,
  });

  const noProof = (dueAt: Date) => runningPayment("pay_no_proof", dueAt, null, null);
  const mayResend = (dueAt: Date) => runningPayment("pay_may_resend", dueAt, "rejected", true);
  const voidedProof = (dueAt: Date) => runningPayment("pay_voided", dueAt, "voided", false);
  const barred = (dueAt: Date) => runningPayment("pay_barred", dueAt, "rejected", false);

  const time = formatWib(EARLIER, "longDateTime");
  const DEADLINE_SENTENCE = `Anda bisa melanjutkan pembayaran sampai ${time} WIB.`;
  const RESEND_SENTENCE = `Kirim bukti transfer baru sebelum ${time} WIB. Jika terlewat, pendaftaran dibatalkan secara otomatis. Jika jumlah yang benar sudah ditransfer ke penyelenggara, jangan mentransfer lagi. Cukup unggah bukti yang baru.`;
  const BARRED_SENTENCE = `Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum ${time} WIB. Jika terlewat, pendaftaran dibatalkan secara otomatis.`;

  it.each([
    {
      name: "the earlier one of two deadlines",
      payments: [barred(EARLIER), noProof(LATER)],
      sentence: BARRED_SENTENCE,
    },
    {
      name: "no proof over a proof that may be sent again, at one deadline",
      payments: [noProof(EARLIER), mayResend(EARLIER)],
      sentence: DEADLINE_SENTENCE,
    },
    {
      name: "a proof that may be sent again over a barred one, at one deadline",
      payments: [mayResend(EARLIER), barred(EARLIER)],
      sentence: RESEND_SENTENCE,
    },
    {
      name: "a voided proof over a barred one, at one deadline",
      payments: [voidedProof(EARLIER), barred(EARLIER)],
      sentence: RESEND_SENTENCE,
    },
    {
      name: "no proof over a barred one, at one deadline",
      payments: [noProof(EARLIER), barred(EARLIER)],
      sentence: DEADLINE_SENTENCE,
    },
  ])("words $name, whichever row comes first", async ({ payments, sentence }) => {
    const recipients = seedRecipients(["u_1"]);
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    for (const rows of [payments, [...payments].reverse()]) {
      mockWriteNotification.mockClear();
      stageReads([[COMPETITION_ROW], recipients, [], rows, []]);

      await processCompetitionFreezeNoticeJob(liftedJob(), LIFT_NOW);

      expect(mockWriteNotification.mock.calls.map((call) => call[4])).toEqual([
        `${SAVED} ${sentence}`,
      ]);
    }
  });

  it("words the organizer's notice of a suspension freeze in each language, with no staff note", async () => {
    const recipients = [
      { userId: "u_1", email: "satu@seed.lombakita.local", language: "id" },
      { userId: "u_2", email: "two@seed.lombakita.local", language: "en" },
    ];
    stageReads([[COMPETITION_ROW], recipients]);
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    // The note is handed in on purpose: no wording of this kind may show one.
    await processCompetitionFreezeNoticeJob(
      noticeJob({
        competitionId: "comp_1",
        kind: "frozen_with_suspension",
        audience: "organizer",
        note: FREEZE_NOTE,
        epoch: EPOCH,
      }),
    );

    const expected = [
      {
        title: "Lomba Anda dibekukan",
        body: `"${TITLE}" dibekukan karena institusi Anda ditangguhkan. Transfer yang sudah masuk tetap bisa Anda terima atau tolak.`,
      },
      {
        title: "Your competition is frozen",
        body: `"${TITLE}" is frozen because your institution is suspended. You can still accept or reject transfers already sent.`,
      },
    ];
    const inboxNotices = mockWriteNotification.mock.calls.map((call) => ({
      title: call[3],
      body: call[4],
    }));
    expect(inboxNotices).toEqual(expected);

    const emails = mockSendCompetitionFreezeNoticeEmail.mock.calls.map((call) => call[0]);
    expect(emails).toEqual(
      expected.map((notice, index) => ({
        ...notice,
        toEmail: recipients[index]!.email,
        recipientId: recipients[index]!.userId,
        audience: "organizer",
        institutionSlug: "komunitas-pena",
        competitionSlug: "lomba-esai",
        language: recipients[index]!.language,
      })),
    );
    expect(JSON.stringify([inboxNotices, emails])).not.toContain(FREEZE_NOTE);
  });

  it("words the organizer's fraud notice with the competitions frozen with it", async () => {
    stageReads(organizerReads);
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    await processCompetitionFreezeNoticeJob(
      noticeJob({
        competitionId: "comp_1",
        kind: "cancelled_for_fraud",
        audience: "organizer",
        guidelineItem: "tanpa-kata-sandi",
        note: FREEZE_NOTE,
        frozenCompetitionTitles: ["Lomba Puisi 2027", "Lomba Cerpen 2027"],
        epoch: EPOCH,
      }),
    );

    const expectedTitle = "Lomba Anda dibatalkan";
    const expectedBody = `"${TITLE}" dibatalkan oleh staf Lombakita karena penipuan. Pedoman: ${GUIDELINE_TEXT} Catatan staf: ${FREEZE_NOTE} Institusi Anda ditangguhkan. Lomba Anda yang lain ikut dibekukan sampai staf memutuskan: "Lomba Puisi 2027", "Lomba Cerpen 2027". Jika keberatan, hubungi staf Lombakita lewat halaman kontak.`;
    expect(mockWriteNotification).toHaveBeenCalledTimes(2);
    for (const call of mockWriteNotification.mock.calls) {
      expect(call[3]).toBe(expectedTitle);
      expect(call[4]).toBe(expectedBody);
    }
    expect(mockSendCompetitionFreezeNoticeEmail).toHaveBeenCalledTimes(2);
    for (const call of mockSendCompetitionFreezeNoticeEmail.mock.calls) {
      expect(call[0]).toMatchObject({
        title: expectedTitle,
        body: expectedBody,
        audience: "organizer",
        institutionSlug: "komunitas-pena",
        competitionSlug: "lomba-esai",
        language: "id",
      });
    }
  });

  it("leaves the sentence out when no other competition was frozen", async () => {
    stageReads(organizerReads);
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail.mockResolvedValue(undefined);

    await processCompetitionFreezeNoticeJob(
      noticeJob({
        competitionId: "comp_1",
        kind: "cancelled_for_fraud",
        audience: "organizer",
        guidelineItem: "tanpa-kata-sandi",
        note: FREEZE_NOTE,
        frozenCompetitionTitles: [],
        epoch: EPOCH,
      }),
    );

    const expectedBody = `"${TITLE}" dibatalkan oleh staf Lombakita karena penipuan. Pedoman: ${GUIDELINE_TEXT} Catatan staf: ${FREEZE_NOTE} Institusi Anda ditangguhkan. Jika keberatan, hubungi staf Lombakita lewat halaman kontak.`;
    expect(mockWriteNotification).toHaveBeenCalledTimes(2);
    for (const call of mockWriteNotification.mock.calls) {
      expect(call[4]).toBe(expectedBody);
    }
  });

  it("a failed email is logged and the next recipient is still told", async () => {
    stageReads(participantReads);
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendCompetitionFreezeNoticeEmail
      .mockRejectedValueOnce(new Error("smtp down"))
      .mockResolvedValueOnce(undefined);

    await expect(
      processCompetitionFreezeNoticeJob(
        noticeJob({
          competitionId: "comp_1",
          kind: "frozen",
          audience: "participants",
          epoch: EPOCH,
        }),
      ),
    ).resolves.toBeUndefined();

    expect(mockWriteNotification).toHaveBeenCalledTimes(2);
    expect(mockSendCompetitionFreezeNoticeEmail).toHaveBeenCalledTimes(2);
    expect(mockSendCompetitionFreezeNoticeEmail.mock.calls[1]![0]).toMatchObject({
      recipientId: "u_2",
    });
    for (const index of [0, 1]) {
      const inboxOrder = mockWriteNotification.mock.invocationCallOrder[index]!;
      const emailOrder = mockSendCompetitionFreezeNoticeEmail.mock.invocationCallOrder[index]!;
      expect(inboxOrder).toBeLessThan(emailOrder);
    }
  });

  it("a competition that no longer exists is skipped", async () => {
    stageReads([[]]);

    await expect(
      processCompetitionFreezeNoticeJob(
        noticeJob({
          competitionId: "comp_gone",
          kind: "frozen",
          audience: "participants",
          epoch: EPOCH,
        }),
      ),
    ).resolves.toBeUndefined();

    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendCompetitionFreezeNoticeEmail).not.toHaveBeenCalled();
  });
});
