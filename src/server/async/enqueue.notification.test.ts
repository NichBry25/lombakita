// @vitest-environment node

import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { serverEnv } from "@/config/env.server";
import { ASYNC_JOB_NAMES, ASYNC_QUEUE_NAMES } from "@/server/async/contracts";

const { getAsyncQueue } = vi.hoisted(() => ({
  getAsyncQueue: vi.fn(),
}));

vi.mock("@/server/async/queue", () => ({ getAsyncQueue }));

import {
  enqueueRegistrationConfirmed,
  enqueueRegistrationCancelled,
  enqueueSubmissionReceived,
  enqueueResultPublished,
  enqueuePaymentProofSubmitted,
  enqueuePaymentOutcome,
  enqueuePaymentPayerBarred,
  enqueueRecruiterVerificationApproved,
  enqueueRecruiterVerificationRejected,
  enqueueHostTrustRemoved,
  enqueueCompetitionFreezeNotice,
  enqueueRegistrationDocumentRequested,
  enqueueRegistrationDocumentsRequested,
  enqueueRepostNotice,
  enqueueCompetitionEdited,
  enqueueOrganizerActivity,
  enqueueRegistrantReminder,
  enqueueFeeRuleChangeNotice,
  enqueueFeeRuleNoticeAfterLombaChange,
} from "@/server/async/enqueue";

const stampedOptions = (jobId: string) => ({ jobId, enqueuedByEnvironment: serverEnv.appEnv });

const makeQueue = () => ({
  getJob: vi.fn(async () => null),
  add: vi.fn(async () => ({ id: "job_1" })),
});

describe("enqueueRegistrationConfirmed", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses notifications queue and registrationId as idempotency key", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueRegistrationConfirmed({
      registrationId: "reg_abc",
      studentId: "user_1",
      competitionId: "comp_1",
      registrationType: "individual",
    });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.getJob).toHaveBeenCalledWith("registration.confirmed__reg_abc");
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.registrationConfirmed,
      expect.objectContaining({ registrationId: "reg_abc", studentId: "user_1" }),
      stampedOptions("registration.confirmed__reg_abc"),
    );
    expect(result.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);
    expect(result.jobName).toBe(ASYNC_JOB_NAMES.registrationConfirmed);
  });

  it("marks duplicate when job already exists", async () => {
    const queue = {
      getJob: vi.fn(async () => ({ id: "registration.confirmed__reg_abc" })),
      add: vi.fn(async () => ({ id: "registration.confirmed__reg_abc" })),
    };
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueRegistrationConfirmed({
      registrationId: "reg_abc",
      studentId: "user_1",
      competitionId: "comp_1",
      registrationType: "individual",
    });

    expect(result.duplicate).toBe(true);
  });
});

describe("enqueueRegistrationCancelled", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses notifications queue and registrationId as idempotency key", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueRegistrationCancelled({
      registrationId: "reg_xyz",
      studentId: "user_2",
      competitionId: "comp_2",
      registrationType: "team",
    });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.getJob).toHaveBeenCalledWith("registration.cancelled__reg_xyz");
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.registrationCancelled,
      expect.objectContaining({ registrationId: "reg_xyz", registrationType: "team" }),
      stampedOptions("registration.cancelled__reg_xyz"),
    );
    expect(result.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);
  });
});

describe("enqueueResultPublished", () => {
  beforeEach(() => vi.clearAllMocks());

  const PUBLISHED_AT = new Date("2026-06-03T06:20:57.000Z"); // epoch 1780467657000

  it("includes the publish timestamp in the team idempotency key (results queue)", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueResultPublished({
      registrationId: "reg_1",
      competitionId: "comp_1",
      teamId: "team_1",
      publishedAt: PUBLISHED_AT,
    });

    const expectedId = `result.published__comp_1__team_1__${PUBLISHED_AT.getTime()}`;
    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.results);
    expect(queue.getJob).toHaveBeenCalledWith(expectedId);
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.resultPublished,
      expect.objectContaining({ competitionId: "comp_1", teamId: "team_1" }),
      stampedOptions(expectedId),
    );
  });

  it("includes the publish timestamp in the individual idempotency key", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueResultPublished({
      registrationId: "reg_1",
      competitionId: "comp_1",
      publishedAt: PUBLISHED_AT,
    });

    expect(queue.getJob).toHaveBeenCalledWith(`result.published__reg_1__${PUBLISHED_AT.getTime()}`);
  });

  it("produces a DISTINCT job id for a later re-publish so it is not deduped", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueResultPublished({
      registrationId: "reg_1",
      competitionId: "comp_1",
      teamId: "team_1",
      publishedAt: PUBLISHED_AT,
    });
    await enqueueResultPublished({
      registrationId: "reg_1",
      competitionId: "comp_1",
      teamId: "team_1",
      publishedAt: new Date(PUBLISHED_AT.getTime() + 60_000), // a later republish
    });

    const jobIdOf = (call: unknown[] | undefined) =>
      (call?.[2] as { jobId?: string } | undefined)?.jobId;
    const firstId = jobIdOf(queue.add.mock.calls[0]);
    const secondId = jobIdOf(queue.add.mock.calls[1]);
    expect(firstId).toBeDefined();
    expect(firstId).not.toBe(secondId);
  });
});

describe("enqueueSubmissionReceived", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the notifications queue and a submission, version and recipient scoped job id", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueueSubmissionReceived({
      submissionId: "sub_1",
      registrationId: "reg_1",
      competitionId: "comp_3",
      uploaderUserId: "user_3",
      recipientUserId: "user_4",
      version: 2,
      fileName: "karya.pdf",
    });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.getJob).toHaveBeenCalledWith("submission.received__sub_1__2__user_4");
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.submissionReceived,
      expect.objectContaining({
        submissionId: "sub_1",
        registrationId: "reg_1",
        uploaderUserId: "user_3",
        recipientUserId: "user_4",
        version: 2,
        fileName: "karya.pdf",
      }),
      stampedOptions("submission.received__sub_1__2__user_4"),
    );
    expect(result.queueName).toBe(ASYNC_QUEUE_NAMES.notifications);
  });
});

describe("enqueueRecruiterVerificationApproved", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enqueues the approval notice on the notifications queue with an epoch-scoped job id", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueRecruiterVerificationApproved({ userId: "u_1", epoch: 1700000000000 });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.getJob).toHaveBeenCalledWith(
      "recruiter.verification.approved__u_1__1700000000000",
    );
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.recruiterVerificationApproved,
      { userId: "u_1", epoch: 1700000000000 },
      stampedOptions("recruiter.verification.approved__u_1__1700000000000"),
    );
  });

  it("carries the competition of a host check approval on the payload", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueRecruiterVerificationApproved({
      userId: "u_1",
      competitionId: "comp_1",
      epoch: 1700000000000,
    });

    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.recruiterVerificationApproved,
      { userId: "u_1", competitionId: "comp_1", epoch: 1700000000000 },
      stampedOptions("recruiter.verification.approved__u_1__1700000000000"),
    );
  });
});

describe("enqueueRecruiterVerificationRejected", () => {
  beforeEach(() => vi.clearAllMocks());

  it("carries the guideline item of a host check turn-down, and leaves it out of a request rejection", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueRecruiterVerificationRejected({
      submissionId: "check_1",
      userId: "u_1",
      rejectionReason: "Nomor kontak tidak aktif.",
      resubmissionAllowed: false,
      guidelineItem: "kontak-nyata",
      epoch: 1700000000000,
    });
    await enqueueRecruiterVerificationRejected({
      submissionId: "sub_1",
      userId: "u_1",
      rejectionReason: "Dokumen tidak jelas",
      resubmissionAllowed: true,
      epoch: 1700000000001,
    });

    expect(queue.add).toHaveBeenNthCalledWith(
      1,
      ASYNC_JOB_NAMES.recruiterVerificationRejected,
      {
        submissionId: "check_1",
        userId: "u_1",
        rejectionReason: "Nomor kontak tidak aktif.",
        resubmissionAllowed: false,
        guidelineItem: "kontak-nyata",
        epoch: 1700000000000,
      },
      stampedOptions("recruiter.verification.rejected__check_1__1700000000000"),
    );
    expect(queue.add).toHaveBeenNthCalledWith(
      2,
      ASYNC_JOB_NAMES.recruiterVerificationRejected,
      {
        submissionId: "sub_1",
        userId: "u_1",
        rejectionReason: "Dokumen tidak jelas",
        resubmissionAllowed: true,
        epoch: 1700000000001,
      },
      stampedOptions("recruiter.verification.rejected__sub_1__1700000000001"),
    );
  });
});

describe("enqueueHostTrustRemoved", () => {
  beforeEach(() => vi.clearAllMocks());

  it("carries the reason on the payload and keys the job by account and time", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueHostTrustRemoved({
      userId: "u_1",
      reason: "Kontak palsu di beberapa lomba.",
      epoch: 1700000000000,
    });

    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.hostTrustRemoved,
      { userId: "u_1", reason: "Kontak palsu di beberapa lomba.", epoch: 1700000000000 },
      stampedOptions("host.trust.removed__u_1__1700000000000"),
    );
  });
});

describe("enqueueCompetitionEdited", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enqueueCompetitionEdited keys the job by cabang and the last edit time", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    const input = {
      competitionId: "comp_1",
      categoryId: "cat_1",
      changedFields: ["description"],
      epoch: 1700000000000,
    };

    await enqueueCompetitionEdited(input);

    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.competitionEdited,
      input,
      stampedOptions("competition.edited__cat_1__1700000000000"),
    );
  });
});

describe("enqueueOrganizerActivity", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enqueueOrganizerActivity keys the job by cabang, kind and time", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    const input = {
      categoryId: "cat_1",
      activityKind: "registration" as const,
      count: 3,
      epoch: 1700000000000,
    };

    await enqueueOrganizerActivity(input);

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.organizerActivity,
      input,
      stampedOptions("organizer.activity__cat_1__registration__1700000000000"),
    );
  });
});

describe("enqueueCompetitionFreezeNotice", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enqueueCompetitionFreezeNotice keys the job by competition, kind, audience and time", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    const payload = {
      competitionId: "comp_1",
      kind: "frozen" as const,
      audience: "organizer" as const,
      guidelineItem: "tanpa-kata-sandi",
      note: "Diminta transfer.",
      epoch: 1700000000000,
    };

    await enqueueCompetitionFreezeNotice(payload);

    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.competitionFreezeNotice,
      payload,
      stampedOptions("competition.freeze.notice__comp_1__frozen__organizer__1700000000000"),
    );
  });
});

describe("the manual lane's idempotency identities", () => {
  beforeEach(() => vi.clearAllMocks());

  const submitted = (attempt: number) => ({
    paymentId: "pay_1",
    proofId: "proof_1",
    attempt,
    competitionTitle: "Seed Coding League",
    institutionSlug: "seed-academy",
    competitionSlug: "seed-coding-league",
    institutionId: "inst_1",
    senderDisplayName: "Sari Melati",
    owedAmount: 150_000,
    currency: "IDR",
  });

  const outcome = (o: "verified" | "rejected" | "expired", attempt: number) => ({
    paymentId: "pay_1",
    registrationId: "reg_1",
    attempt,
    competitionTitle: "Seed Coding League",
    outcome: o,
    rejectionReason: null,
    resubmissionAllowed: null,
    owedAmount: 150_000,
    currency: "IDR",
  });

  it("separates a resubmitted bukti transfer from the attempt it replaces", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueuePaymentProofSubmitted(submitted(0));
    await enqueuePaymentProofSubmitted(submitted(1));

    const adds = queue.add.mock.calls as unknown as unknown[][];

    // The proof id is IDENTICAL across attempts (the row is reused) so the attempt is the only
    // thing separating these two jobs. Without it the second is dropped as a duplicate.
    expect(adds[0]![2]).toEqual(stampedOptions("payment.proof.submitted__proof_1__0"));
    expect(adds[1]![2]).toEqual(stampedOptions("payment.proof.submitted__proof_1__1"));
  });

  it("separates a second rejection of one payment from the first", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueuePaymentOutcome(outcome("rejected", 0));
    await enqueuePaymentOutcome(outcome("rejected", 1));

    const adds = queue.add.mock.calls as unknown as unknown[][];
    expect(adds[0]![2]).toEqual(stampedOptions("payment.outcome__pay_1__rejected__0"));
    expect(adds[1]![2]).toEqual(stampedOptions("payment.outcome__pay_1__rejected__1"));
  });

  it("still collapses a retry of one announcement", async () => {
    // The attempt widens the identity; it must not dissolve it. A retry of the SAME announcement
    // resolves to the same job id and is reported as a duplicate.
    const queue = {
      getJob: vi.fn(async () => ({ id: "payment.outcome__pay_1__verified__2" })),
      add: vi.fn(async () => ({ id: "payment.outcome__pay_1__verified__2" })),
    };
    getAsyncQueue.mockReturnValue(queue);

    const result = await enqueuePaymentOutcome(outcome("verified", 2));

    expect(queue.getJob).toHaveBeenCalledWith("payment.outcome__pay_1__verified__2");
    expect(result.duplicate).toBe(true);
  });
});

describe("the document notices of a team request", () => {
  beforeEach(() => vi.clearAllMocks());

  const REQUEST_ID = "6f1c2d3e-0000-4000-8000-000000000001";
  const FIRST_USER_ID = "6f1c2d3e-0000-4000-8000-0000000000a1";
  const SECOND_USER_ID = "6f1c2d3e-0000-4000-8000-0000000000a2";

  const requestedFor = (userId: string, epoch: number) => ({
    requestId: REQUEST_ID,
    userId,
    competitionTitle: "Seed Coding League",
    institutionName: "Seed Academy",
    title: "Surat tugas",
    instructions: null,
    dueAtIso: "2027-01-01T00:00:00.000Z",
    epoch,
  });

  const listedFor = (userId: string) => ({
    registrationId: REQUEST_ID,
    userId,
    competitionTitle: "Seed Coding League",
    institutionName: "Seed Academy",
    titles: ["Surat tugas"],
    dueAtIso: "2027-01-01T00:00:00.000Z",
  });

  const jobIdOf = async (
    enqueue: () => Promise<unknown>,
    queue: ReturnType<typeof makeQueue>,
  ): Promise<string> => {
    await enqueue();
    const [jobId] = queue.getJob.mock.calls[0] as unknown as [string];
    return jobId;
  };

  it("gives two members of one request two different job ids", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const first = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(FIRST_USER_ID, 1_764_000_000_000)),
      queue,
    );
    queue.getJob.mockClear();
    const second = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(SECOND_USER_ID, 1_764_000_000_000)),
      queue,
    );

    expect(first).not.toBe(second);
  });

  it("keeps the timestamp in the job id of the request notice within the length limit", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const earlier = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(FIRST_USER_ID, 1_764_000_000_000)),
      queue,
    );
    queue.getJob.mockClear();
    const later = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(FIRST_USER_ID, 1_764_000_000_999)),
      queue,
    );

    expect(earlier).not.toBe(later);
    expect(earlier.endsWith("__1764000000000")).toBe(true);
  });

  it("still collapses a retry of one request to one person", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const first = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(FIRST_USER_ID, 1_764_000_000_000)),
      queue,
    );
    queue.getJob.mockClear();
    const retry = await jobIdOf(
      () => enqueueRegistrationDocumentRequested(requestedFor(FIRST_USER_ID, 1_764_000_000_000)),
      queue,
    );

    expect(retry).toBe(first);
  });

  it("gives two people told by one registration row two different job ids", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const first = await jobIdOf(
      () => enqueueRegistrationDocumentsRequested(listedFor(FIRST_USER_ID)),
      queue,
    );
    queue.getJob.mockClear();
    const second = await jobIdOf(
      () => enqueueRegistrationDocumentsRequested(listedFor(SECOND_USER_ID)),
      queue,
    );

    expect(first).not.toBe(second);
  });

  it("keys the registration row notice by a digest of the row and the recipient, the same for the same member twice", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    const digest = createHash("sha256")
      .update(`${REQUEST_ID}:${FIRST_USER_ID}`)
      .digest("hex")
      .slice(0, 32);

    const first = await jobIdOf(
      () => enqueueRegistrationDocumentsRequested(listedFor(FIRST_USER_ID)),
      queue,
    );
    queue.getJob.mockClear();
    const again = await jobIdOf(
      () => enqueueRegistrationDocumentsRequested(listedFor(FIRST_USER_ID)),
      queue,
    );

    expect(first).toBe(`registration.documents_requested__${digest}`);
    expect(again).toBe(first);
  });
});

describe("enqueueRepostNotice", () => {
  beforeEach(() => vi.clearAllMocks());

  const RECIPIENT_ID = "3f1c2a9e-7b4d-4e0a-9c55-2d6b8a1f0e11";
  const COMPETITION_ID = "9a7d3c1b-5e2f-4b86-8d40-1c9e6f2a7b33";
  const EPOCH = 1_764_000_000_000;

  const jobIdOf = async (
    kind: "claimant_disputed" | "claimant_approved_move",
    queue: ReturnType<typeof makeQueue>,
  ): Promise<string> => {
    await enqueueRepostNotice({
      recipientUserId: RECIPIENT_ID,
      competitionId: COMPETITION_ID,
      kind,
      epoch: EPOCH,
    });
    const [jobId] = queue.getJob.mock.calls.at(-1) as unknown as [string];
    return jobId;
  };

  it("gives two kinds for one recipient and one competition two job ids", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    const disputed = await jobIdOf("claimant_disputed", queue);
    const approved = await jobIdOf("claimant_approved_move", queue);

    expect(disputed).not.toBe(approved);
  });

  it("keys the notice by a digest of the recipient, the competition, the kind and the time", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    const digest = createHash("sha256")
      .update([RECIPIENT_ID, COMPETITION_ID, "claimant_disputed", String(EPOCH)].join(":"))
      .digest("hex")
      .slice(0, 32);

    const first = await jobIdOf("claimant_disputed", queue);
    const again = await jobIdOf("claimant_disputed", queue);

    expect(first).toBe(`repost.notice__${digest}`);
    expect(again).toBe(first);
  });
});

describe("enqueueFeeRuleChangeNotice", () => {
  beforeEach(() => vi.clearAllMocks());

  const RULE_ID = "3f1c2a9e-7b4d-4e0a-9c55-2d6b8a1f0e11";
  const INSTITUTION_ID = "9a7d3c1b-5e2f-4b86-8d40-1c9e6f2a7b33";

  const jobIdOf = async (kind: "scheduled" | "cancelled"): Promise<string> => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    await enqueueFeeRuleChangeNotice({
      feeRuleId: RULE_ID,
      institutionId: INSTITUTION_ID,
      kind,
    });
    const [jobId] = queue.getJob.mock.calls.at(-1) as unknown as [string];
    expect(getAsyncQueue).toHaveBeenLastCalledWith(ASYNC_QUEUE_NAMES.notifications);
    return jobId;
  };

  it("keys a fee rule notice by its kind and a digest of the rule and the institution", async () => {
    const scheduled = await jobIdOf("scheduled");
    const scheduledAgain = await jobIdOf("scheduled");
    const cancelled = await jobIdOf("cancelled");

    expect(scheduledAgain).toBe(scheduled);
    expect(cancelled).not.toBe(scheduled);
    // The whole digest survives the 80 character limit of the idempotency key.
    expect(scheduled).toMatch(/^fee\.rule\.change\.notice__scheduled__[0-9a-f]{32}$/);
    expect(cancelled).toMatch(/^fee\.rule\.change\.notice__cancelled__[0-9a-f]{32}$/);
  });

  const COMPETITION_ID = "5b2e8f14-0c3a-4d71-9e6b-7a1f2c4d8e90";
  const CHANGED_AT = new Date("2027-01-03T08:00:00.000Z");
  const NOTICE_INPUT = {
    feeRuleId: RULE_ID,
    institutionId: INSTITUTION_ID,
    kind: "scheduled" as const,
  };

  const lombaChangeJobIdOf = async (change: {
    competitionId: string;
    changedAt: Date;
  }): Promise<{ getJobId: string; addArguments: unknown[] }> => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    await enqueueFeeRuleNoticeAfterLombaChange(NOTICE_INPUT, change);
    expect(getAsyncQueue).toHaveBeenLastCalledWith(ASYNC_QUEUE_NAMES.notifications);
    const [getJobId] = queue.getJob.mock.calls.at(-1) as unknown as [string];
    const addArguments = queue.add.mock.calls.at(-1) as unknown as unknown[];
    return { getJobId, addArguments };
  };

  it("keys the notice of a lomba change apart from the fanout's, and apart for each change", async () => {
    const digest = createHash("sha256")
      .update([RULE_ID, INSTITUTION_ID, COMPETITION_ID, "1798963200000"].join(":"))
      .digest("hex")
      .slice(0, 32);
    const expectedJobId = `fee.rule.change.notice__lomba-change__${digest}`;

    const first = await lombaChangeJobIdOf({
      competitionId: COMPETITION_ID,
      changedAt: CHANGED_AT,
    });

    expect(first.getJobId).toBe(expectedJobId);
    expect(first.addArguments).toEqual([
      ASYNC_JOB_NAMES.feeRuleChangeNotice,
      { feeRuleId: RULE_ID, institutionId: INSTITUTION_ID, kind: "scheduled" },
      stampedOptions(expectedJobId),
    ]);

    const again = await lombaChangeJobIdOf({
      competitionId: COMPETITION_ID,
      changedAt: CHANGED_AT,
    });
    expect(again.getJobId).toBe(expectedJobId);

    const laterByOneMillisecond = await lombaChangeJobIdOf({
      competitionId: COMPETITION_ID,
      changedAt: new Date(CHANGED_AT.getTime() + 1),
    });
    expect(laterByOneMillisecond.getJobId).not.toBe(expectedJobId);

    const otherCompetition = await lombaChangeJobIdOf({
      competitionId: "c7d41a6e-2f98-4b3c-8a15-6e0b9d3f5a72",
      changedAt: CHANGED_AT,
    });
    expect(otherCompetition.getJobId).not.toBe(expectedJobId);

    expect(await jobIdOf("scheduled")).not.toBe(expectedJobId);
  });
});

describe("enqueueRegistrantReminder", () => {
  beforeEach(() => vi.clearAllMocks());

  const BASE_INPUT = {
    userId: "u_1",
    categoryId: "cat_1",
    reminderKind: "submission_three_days" as const,
    dueFor: "2090-12-10T10:00:00.000Z",
    epoch: 1700000000000,
  };

  const jobIdOf = async (input: typeof BASE_INPUT | Record<string, unknown>): Promise<string> => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);
    await enqueueRegistrantReminder(input as typeof BASE_INPUT);
    const [, , options] = queue.add.mock.calls[0] as unknown as [
      string,
      unknown,
      { jobId: string },
    ];
    return options.jobId;
  };

  it("uses the notifications queue and passes the input as the payload", async () => {
    const queue = makeQueue();
    getAsyncQueue.mockReturnValue(queue);

    await enqueueRegistrantReminder(BASE_INPUT);

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(queue.add).toHaveBeenCalledWith(
      ASYNC_JOB_NAMES.registrantReminder,
      BASE_INPUT,
      expect.objectContaining({
        jobId: expect.stringMatching(/^registrant\.reminder__[0-9a-f]{32}$/),
      }),
    );
  });

  it("gives one job id to the same reminder whatever the claim time", async () => {
    const first = await jobIdOf(BASE_INPUT);
    const laterClaim = await jobIdOf({ ...BASE_INPUT, epoch: 1700000900000 });

    expect(laterClaim).toBe(first);
  });

  it("gives another job id when the user, the cabang, the kind or the deadline differs", async () => {
    const baseId = await jobIdOf(BASE_INPUT);
    const otherIds = [
      await jobIdOf({ ...BASE_INPUT, userId: "u_2" }),
      await jobIdOf({ ...BASE_INPUT, categoryId: "cat_2" }),
      await jobIdOf({ ...BASE_INPUT, reminderKind: "submission_one_day" }),
      await jobIdOf({ ...BASE_INPUT, dueFor: "2090-12-10T11:00:00.000Z" }),
    ];

    expect(otherIds).not.toContain(baseId);
    expect(new Set(otherIds).size).toBe(4);
  });
});

describe("enqueuePaymentPayerBarred", () => {
  beforeEach(() => vi.clearAllMocks());

  const barred = {
    paymentId: "payment_1",
    proofId: "proof_1",
    attempt: 1,
    competitionTitle: "Robot",
    payerDisplayName: "Sari",
    newDeadline: "2026-09-03T05:00:00.000Z",
    competitionFrozen: false,
  };

  it("keys the notice on the proof and the attempt, on the notifications queue", async () => {
    getAsyncQueue.mockReturnValue(makeQueue());

    const first = await enqueuePaymentPayerBarred(barred);
    const again = await enqueuePaymentPayerBarred(barred);
    const nextAttempt = await enqueuePaymentPayerBarred({ ...barred, attempt: 2 });

    expect(getAsyncQueue).toHaveBeenCalledWith(ASYNC_QUEUE_NAMES.notifications);
    expect(first.idempotencyKey).toBe("proof_1__1");
    expect(again.idempotencyKey).toBe(first.idempotencyKey);
    expect(nextAttempt.idempotencyKey).not.toBe(first.idempotencyKey);
  });
});
