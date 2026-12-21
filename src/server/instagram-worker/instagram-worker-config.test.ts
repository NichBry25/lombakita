// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

import { readInstagramWorkerConfig } from "@/server/instagram-worker/instagram-worker-config";

const VALID = {
  instagramDiscoveryToken: "tokenUji5521abcdefghij",
  instagramBusinessAccountId: "17841400000000001",
  anthropicApiKey: "sk-ant-ujiabcdefghijklmnopqrstu",
};

describe("readInstagramWorkerConfig", () => {
  it("gives the credentials when all three settings are present and well formed", () => {
    expect(readInstagramWorkerConfig(VALID)).toEqual({
      ok: true,
      credentials: { token: "tokenUji5521abcdefghij", businessAccountId: "17841400000000001" },
    });
  });

  it("names each missing or malformed setting in order, and never its value", () => {
    expect(
      readInstagramWorkerConfig({
        instagramDiscoveryToken: undefined,
        instagramBusinessAccountId: undefined,
        anthropicApiKey: undefined,
      }),
    ).toEqual({
      ok: false,
      problemKeys: [
        "INSTAGRAM_DISCOVERY_TOKEN",
        "INSTAGRAM_BUSINESS_ACCOUNT_ID",
        "ANTHROPIC_API_KEY",
      ],
    });

    const changes = [
      { change: { instagramDiscoveryToken: "pendek" }, key: "INSTAGRAM_DISCOVERY_TOKEN" },
      {
        change: { instagramDiscoveryToken: "token uji 5521 abcdefghij" },
        key: "INSTAGRAM_DISCOVERY_TOKEN",
      },
      {
        change: { instagramDiscoveryToken: "INSTAGRAM_DISCOVERY_TOKEN=tokenUji5521abcdefghij" },
        key: "INSTAGRAM_DISCOVERY_TOKEN",
      },
      { change: { instagramBusinessAccountId: "1784" }, key: "INSTAGRAM_BUSINESS_ACCOUNT_ID" },
      { change: { instagramBusinessAccountId: "17841-abc" }, key: "INSTAGRAM_BUSINESS_ACCOUNT_ID" },
      { change: { anthropicApiKey: "kunci-salah" }, key: "ANTHROPIC_API_KEY" },
      { change: { anthropicApiKey: "sk-ant-pendek" }, key: "ANTHROPIC_API_KEY" },
    ];

    for (const { change, key } of changes) {
      const result = readInstagramWorkerConfig({ ...VALID, ...change });

      expect(result).toEqual({ ok: false, problemKeys: [key] });
      const changedValue = Object.values(change)[0] as string;
      expect(JSON.stringify(result)).not.toContain(changedValue);
    }
  });
});
