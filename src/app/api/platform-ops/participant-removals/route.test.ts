// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listParticipantRemovals } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  listParticipantRemovals: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/participants/participant-removal-service", () => ({ listParticipantRemovals }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const req = (qs: string) =>
  new Request(`http://localhost/api/platform-ops/participant-removals${qs}`);

const SERVICE_ANSWER = { removals: [{ id: "rem_1" }], hasMore: true };

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listParticipantRemovals.mockResolvedValue(SERVICE_ANSWER);
});
afterEach(() => vi.clearAllMocks());

describe("GET /api/platform-ops/participant-removals", () => {
  it("returns one page of the competition's log", async () => {
    const res = await GET(req("?competitionId=comp_a&page=2"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...SERVICE_ANSWER, page: 2 });
    expect(listParticipantRemovals).toHaveBeenCalledExactlyOnceWith({
      competitionId: "comp_a",
      page: 2,
    });
  });

  it("reads page 1 when the page is missing or invalid", async () => {
    await GET(req("?competitionId=comp_a&page=0"));
    await GET(req("?competitionId=comp_a&page=abc"));

    expect(listParticipantRemovals).toHaveBeenNthCalledWith(1, {
      competitionId: "comp_a",
      page: 1,
    });
    expect(listParticipantRemovals).toHaveBeenNthCalledWith(2, {
      competitionId: "comp_a",
      page: 1,
    });
  });

  it("answers 400 competition_id_required with no competition or a blank one", async () => {
    for (const qs of ["", "?competitionId=%20%20"]) {
      const res = await GET(req(qs));
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.error.code).toBe("competition_id_required");
    }
    expect(listParticipantRemovals).not.toHaveBeenCalled();
  });

  it("answers 403 when the caller is not platform_ops and reads nothing", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const res = await GET(req("?competitionId=comp_a"));

    expect(res.status).toBe(403);
    expect(listParticipantRemovals).not.toHaveBeenCalled();
  });

  it("checks the role before it reads", async () => {
    await GET(req("?competitionId=comp_a"));

    const roleOrder = requireSessionRole.mock.invocationCallOrder[0]!;
    const readOrder = listParticipantRemovals.mock.invocationCallOrder[0]!;
    expect(roleOrder).toBeLessThan(readOrder);
  });
});
