// @vitest-environment node

// The routes of the staff takedown, the restore, the two queues' decisions and the claim filing hand
// the search update to after() and answer without it. after() keeps its task here, so a test can
// see that nothing was enqueued before the answer.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Array<() => unknown>,
  requestSearchSync: vi.fn(async () => undefined),
  takedownRepostForReports: vi.fn(),
  restoreRepost: vi.fn(),
  decideTakedownRequest: vi.fn(),
  decideClaimAsStaff: vi.fn(),
  fileRepostClaim: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void mocks.tasks.push(task),
}));
vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: "user-1", role: "platform_ops" } }),
}));
vi.mock("@/server/reposts/repost-write-steps", () => ({
  requestSearchSync: mocks.requestSearchSync,
}));
vi.mock("@/server/reposts/repost-moderation-service", () => ({
  takedownRepostForReports: mocks.takedownRepostForReports,
  restoreRepost: mocks.restoreRepost,
  decideTakedownRequest: mocks.decideTakedownRequest,
}));
vi.mock("@/server/reposts/repost-claim-staff-service", () => ({
  decideClaimAsStaff: mocks.decideClaimAsStaff,
}));
vi.mock("@/server/reposts/repost-claim-service", () => ({
  assertClaimIdShaped: () => undefined,
  fileRepostClaim: mocks.fileRepostClaim,
}));

import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as restoreRoute } from "@/app/api/platform-ops/reposts/[competitionId]/restore/route";
import { POST as claimDecisionRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { POST as takedownDecisionRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { POST as claimFilingRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const UPSERT = { competitionId: COMPETITION_ID, action: "upsert" };
const REMOVE = { competitionId: COMPETITION_ID, action: "remove" };

const post = () =>
  new Request("http://localhost/api/reposts", { method: "POST", body: JSON.stringify({}) });

const competitionParams = { params: Promise.resolve({ competitionId: COMPETITION_ID }) };

const runAfterTasks = async (): Promise<void> => {
  for (const task of mocks.tasks) await task();
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.length = 0;
});

const ROUTES = [
  {
    name: "the takedown for reports",
    stage: () => mocks.takedownRepostForReports.mockResolvedValue(REMOVE),
    call: () => moderationTakedownRoute(post(), competitionParams),
    answer: { competitionId: COMPETITION_ID },
    enqueued: [COMPETITION_ID, "remove"],
  },
  {
    name: "the restore",
    stage: () => mocks.restoreRepost.mockResolvedValue(UPSERT),
    call: () => restoreRoute(post(), competitionParams),
    answer: { competitionId: COMPETITION_ID },
    enqueued: [COMPETITION_ID, "upsert"],
  },
  {
    name: "the decision of a takedown request",
    stage: () =>
      mocks.decideTakedownRequest.mockResolvedValue({
        request: { id: REQUEST_ID, status: "done" },
        searchSync: REMOVE,
      }),
    call: () =>
      takedownDecisionRoute(post(), { params: Promise.resolve({ requestId: REQUEST_ID }) }),
    answer: { request: { id: REQUEST_ID, status: "done" } },
    enqueued: [COMPETITION_ID, "remove"],
  },
  {
    name: "the decision of a claim",
    stage: () =>
      mocks.decideClaimAsStaff.mockResolvedValue({
        claim: { id: REQUEST_ID, outcome: "moved" },
        searchSync: UPSERT,
      }),
    call: () => claimDecisionRoute(post(), { params: Promise.resolve({ claimId: REQUEST_ID }) }),
    answer: { claim: { id: REQUEST_ID, outcome: "moved" } },
    enqueued: [COMPETITION_ID, "upsert"],
  },
  {
    name: "a claim that passes at once and moves the repost",
    stage: () => mocks.fileRepostClaim.mockResolvedValue({ claimId: "claim-1", outcome: "moved" }),
    call: () => claimFilingRoute(post(), competitionParams),
    answer: { claimId: "claim-1", outcome: "moved" },
    enqueued: [COMPETITION_ID, "upsert"],
  },
  {
    name: "a claim that passes at once and takes the repost down",
    stage: () =>
      mocks.fileRepostClaim.mockResolvedValue({ claimId: "claim-1", outcome: "taken_down" }),
    call: () => claimFilingRoute(post(), competitionParams),
    answer: { claimId: "claim-1", outcome: "taken_down" },
    enqueued: [COMPETITION_ID, "remove"],
  },
];

describe("the search update of a repost route", () => {
  it.each(ROUTES)(
    "$name hands it to after() and answers without it",
    async ({ stage, call, answer, enqueued }) => {
      stage();

      const response = await call();

      expect(await response.json()).toEqual(answer);
      expect(mocks.requestSearchSync).not.toHaveBeenCalled();
      await runAfterTasks();
      expect(mocks.requestSearchSync.mock.calls).toEqual([enqueued]);
    },
  );

  it("is not asked for by a claim that waits for staff", async () => {
    mocks.fileRepostClaim.mockResolvedValue({ claimId: "claim-1", outcome: "pending" });

    await claimFilingRoute(post(), competitionParams);

    expect(mocks.tasks).toEqual([]);
  });
});
