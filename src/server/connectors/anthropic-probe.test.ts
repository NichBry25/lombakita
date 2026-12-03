// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const FAKE_KEY = `sk-ant-${"z".repeat(30)}`;

const sdk = vi.hoisted(() => ({
  list: vi.fn(),
  clientOptions: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The SDK's own classes stay real so an error built here is an error the probe recognises. Only the
// models resource is replaced, so no request leaves the test.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      sdk.clientOptions.push({ ...options });
      Object.assign(this, { models: { list: sdk.list } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { isAnthropicConfigured, probeAnthropic } from "@/server/connectors/anthropic-probe";
import { runConnectorProbe } from "@/server/connectors/shared";

const setKey = (key: string | undefined) => {
  (serverEnv as { anthropicApiKey: string | undefined }).anthropicApiKey = key;
};

const refusedKey = () =>
  Anthropic.APIError.generate(
    401,
    { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
    "invalid x-api-key",
    new Headers(),
  );

beforeEach(() => {
  sdk.list.mockReset();
  sdk.clientOptions.length = 0;
  setKey(FAKE_KEY);
});

describe("probeAnthropic", () => {
  it("is configured exactly when the key is set", () => {
    expect(isAnthropicConfigured()).toBe(true);
    setKey(undefined);
    expect(isAnthropicConfigured()).toBe(false);
  });

  it("lists one model with the configured key and passes when the service answers", async () => {
    sdk.list.mockResolvedValue({ data: [] });

    await expect(probeAnthropic()).resolves.toBeUndefined();

    expect(sdk.list).toHaveBeenCalledWith({ limit: 1 });
    expect(sdk.clientOptions[0]).toMatchObject({ apiKey: FAKE_KEY, maxRetries: 0 });
  });

  it("fails on a key the service refuses, names the status and never prints the key", async () => {
    sdk.list.mockRejectedValue(refusedKey());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain("status 401");
    expect((refusal as Error).message).not.toContain(FAKE_KEY);
  });

  it("reports down through the connector runner when the key is refused", async () => {
    sdk.list.mockRejectedValue(refusedKey());

    const readiness = await runConnectorProbe({
      name: "anthropic",
      configured: isAnthropicConfigured(),
      includeLiveChecks: true,
      probe: probeAnthropic,
    });

    expect(readiness.live).toBe("down");
    expect(readiness.detail).toContain("status 401");
  });

  it("skips the check when no key is set", async () => {
    setKey(undefined);

    const readiness = await runConnectorProbe({
      name: "anthropic",
      configured: isAnthropicConfigured(),
      includeLiveChecks: true,
      probe: probeAnthropic,
    });

    expect(readiness).toEqual({
      name: "anthropic",
      configured: false,
      live: "skipped",
      detail: "not configured",
    });
    expect(sdk.list).not.toHaveBeenCalled();
  });
});
