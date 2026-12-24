// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listTickQueue, listTickQueueSection, listWaitingRequestOfInstitution } =
  vi.hoisted(() => ({
    requireSessionRole: vi.fn(),
    listTickQueue: vi.fn(),
    listTickQueueSection: vi.fn(),
    listWaitingRequestOfInstitution: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/institution-verification/name-check-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/institution-verification/name-check-service")>();
  return {
    isTickQueueSection: actual.isTickQueueSection,
    listTickQueue,
    listTickQueueSection,
    listWaitingRequestOfInstitution,
  };
});

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const QUEUE = { requests: [{ submissionId: "sub_1" }], nameChecks: [], runningProofs: [] };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/platform-ops/tick-queue${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listTickQueue.mockResolvedValue(QUEUE);
  listTickQueueSection.mockResolvedValue({ tickQueue: QUEUE, total: 21 });
  listWaitingRequestOfInstitution.mockResolvedValue({ tickQueue: QUEUE, total: 1 });
});
afterEach(() => vi.clearAllMocks());

describe("GET tick-queue", () => {
  it("returns the queue for platform_ops", async () => {
    const response = await GET(requestFor());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tickQueue: QUEUE });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
  });

  it("returns one page of the asked list and its count", async () => {
    const response = await GET(requestFor("?section=nameChecks&page=2"));

    expect(await response.json()).toEqual({ tickQueue: QUEUE, total: 21 });
    expect(listTickQueueSection).toHaveBeenCalledWith("nameChecks", 2, undefined, 20);
    expect(listTickQueue).not.toHaveBeenCalled();
  });

  it("reads the chosen number of rows, and the default for a number that is not one of the four choices", async () => {
    await GET(requestFor("?section=requests&page=1&baris=10"));
    await GET(requestFor("?section=requests&page=1&baris=100000"));

    expect(listTickQueueSection.mock.calls).toEqual([
      ["requests", 1, undefined, 10],
      ["requests", 1, undefined, 20],
    ]);
  });

  it("returns the one waiting request of an institution when the requests list is asked with its slug", async () => {
    const response = await GET(requestFor("?section=requests&institution=komunitas-lama"));

    expect(await response.json()).toEqual({ tickQueue: QUEUE, total: 1 });
    expect(listWaitingRequestOfInstitution).toHaveBeenCalledWith("komunitas-lama");
    expect(listTickQueueSection).not.toHaveBeenCalled();
  });

  it("reads the whole list when the slug comes with another list or is empty", async () => {
    await GET(requestFor("?section=nameChecks&institution=komunitas-lama"));
    await GET(requestFor("?section=requests&institution="));

    expect(listWaitingRequestOfInstitution).not.toHaveBeenCalled();
    expect(listTickQueueSection.mock.calls).toEqual([
      ["nameChecks", 1, undefined, 20],
      ["requests", 1, undefined, 20],
    ]);
  });

  it("returns 403 and reads nothing when the caller is not platform_ops", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("?section=requests"));

    expect(response.status).toBe(403);
    expect(listTickQueue).not.toHaveBeenCalled();
    expect(listTickQueueSection).not.toHaveBeenCalled();
  });

  it("returns 403 and reads no institution's request when the caller is not platform_ops", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("?section=requests&institution=komunitas-lama"));

    expect(response.status).toBe(403);
    expect(listWaitingRequestOfInstitution).not.toHaveBeenCalled();
  });
});
