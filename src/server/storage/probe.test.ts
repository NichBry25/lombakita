// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serverEnv: { r2Bucket: "lombakita-preview" as string | undefined },
  send: vi.fn(),
}));

vi.mock("@/config/env.server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@/server/storage/r2.client", () => ({ getR2Client: () => ({ send: mocks.send }) }));

import { probeR2Bucket } from "@/server/storage/probe";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.serverEnv.r2Bucket = "lombakita-preview";
});

describe("probeR2Bucket", () => {
  it("asks the service for one key at most", async () => {
    mocks.send.mockResolvedValue({ Name: "lombakita-preview" });

    await probeR2Bucket("preview");

    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]![0].input).toEqual({
      Bucket: "lombakita-preview",
      MaxKeys: 1,
    });
  });

  it.each([
    ["preview", "lombakita-prod", "lombakita-preview"],
    ["production", "lombakita-preview", "lombakita-prod"],
  ] as const)("refuses in %s an answer that names %s", async (environment, answered, expected) => {
    mocks.send.mockResolvedValue({ Name: answered });

    await expect(probeR2Bucket(environment)).rejects.toThrow(
      `bucket: observed "${answered}", expected "${expected}"`,
    );
  });

  it("sends nothing when no bucket is configured", async () => {
    mocks.serverEnv.r2Bucket = undefined;

    await expect(probeR2Bucket("preview")).rejects.toThrow("R2_BUCKET is not configured");
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
