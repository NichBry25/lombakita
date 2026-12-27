// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const FAKE_KEY = `sk-ant-${"z".repeat(30)}`;

const sdk = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  clientOptions: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv } };
});

// The SDK's own classes stay real so an error built here is an error the probe recognises. Only the
// models and messages resources are replaced, so no request leaves the test.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      sdk.clientOptions.push({ ...options });
      Object.assign(this, { models: { list: sdk.list }, messages: { create: sdk.create } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

import Anthropic from "@anthropic-ai/sdk";
import { serverEnv } from "@/config/env.server";
import { HOSTED_READING_SCHEMA } from "@/server/competitions/hosted-reading-request";
import { isAnthropicConfigured, probeAnthropic } from "@/server/connectors/anthropic-probe";
import { runConnectorProbe } from "@/server/connectors/shared";
import {
  GUIDEBOOK_READING_SCHEMA,
  READING_MODEL,
  READING_SCHEMA,
} from "@/server/reposts/repost-reading-schema";

const FORMAT_CHECK_CAPTION = "Lomba uji format jawaban. Pendaftaran ditutup 31 Januari 2027.";
const FORMAT_CHECK_ANSWER = { stop_reason: "max_tokens", content: [] };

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

const refusedFormat = () =>
  Anthropic.APIError.generate(
    400,
    {
      type: "error",
      error: {
        type: "invalid_request_error",
        message:
          "The compiled grammar is too large, which would cause performance issues. Simplify your tool schemas or reduce the number of strict tools.",
      },
    },
    "The compiled grammar is too large, which would cause performance issues. Simplify your tool schemas or reduce the number of strict tools.",
    new Headers(),
  );

type SentRequest = {
  model: string;
  max_tokens: number;
  output_config: unknown;
  thinking?: unknown;
  messages: Array<{ content: Array<{ text?: string }> }>;
};

const sentRequest = (callIndex: number): SentRequest =>
  sdk.create.mock.calls[callIndex]?.[0] as SentRequest;

const readingSchemaWithChecksDescription = (description: string) => ({
  ...READING_SCHEMA,
  properties: {
    ...READING_SCHEMA.properties,
    reading_checks: { ...READING_SCHEMA.properties.reading_checks, description },
  },
});

const captionTextOf = (request: SentRequest): string => {
  const blocks = request.messages[0]?.content ?? [];
  return blocks[blocks.length - 1]?.text ?? "";
};

beforeEach(() => {
  sdk.list.mockReset();
  sdk.create.mockReset();
  sdk.clientOptions.length = 0;
  setKey(FAKE_KEY);
});

describe("probeAnthropic", () => {
  it("is configured exactly when the key is set", () => {
    expect(isAnthropicConfigured()).toBe(true);
    setKey(undefined);
    expect(isAnthropicConfigured()).toBe(false);
  });

  it("lists one model, then sends the person's, the person's with a guidebook, the worker's and the hosted reading request with a one-token cap, and passes when the service answers", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockResolvedValue(FORMAT_CHECK_ANSWER);

    await expect(probeAnthropic()).resolves.toBeUndefined();

    expect(sdk.list).toHaveBeenCalledWith({ limit: 1 });
    expect(sdk.clientOptions[0]).toMatchObject({ apiKey: FAKE_KEY, maxRetries: 0 });
    expect(sdk.create).toHaveBeenCalledTimes(4);
    const person = sentRequest(0);
    const personWithGuidebook = sentRequest(1);
    const worker = sentRequest(2);
    const hosted = sentRequest(3);
    const outputConfig = { format: { type: "json_schema", schema: READING_SCHEMA } };
    expect(personWithGuidebook).toMatchObject({ model: READING_MODEL, max_tokens: 1 });
    expect(personWithGuidebook.output_config).toEqual({
      format: { type: "json_schema", schema: GUIDEBOOK_READING_SCHEMA },
    });
    expect(captionTextOf(personWithGuidebook)).toContain(FORMAT_CHECK_CAPTION);
    expect(captionTextOf(personWithGuidebook)).toContain("Guidebook number: 1");
    expect(person).toMatchObject({ model: READING_MODEL, max_tokens: 1 });
    expect(person.output_config).toEqual(outputConfig);
    expect(person).not.toHaveProperty("thinking");
    expect(worker).toMatchObject({ model: READING_MODEL, max_tokens: 1 });
    const workerFormat = (
      worker.output_config as { format: { type: string; schema: typeof READING_SCHEMA } }
    ).format;
    const workerChecksDescription = workerFormat.schema.properties.reading_checks.description;
    expect(workerFormat.type).toBe("json_schema");
    expect(workerChecksDescription).toContain("in one of six forms");
    expect(workerChecksDescription).toContain("watermark | | | image N");
    expect(workerFormat.schema).toEqual(
      readingSchemaWithChecksDescription(workerChecksDescription),
    );
    expect(worker.thinking).toEqual({ type: "disabled" });
    expect(captionTextOf(person)).toContain(FORMAT_CHECK_CAPTION);
    expect(captionTextOf(worker)).toContain(FORMAT_CHECK_CAPTION);
    expect(hosted).toMatchObject({ model: READING_MODEL, max_tokens: 1 });
    expect(hosted.output_config).toEqual({
      format: { type: "json_schema", schema: HOSTED_READING_SCHEMA },
    });
    expect(hosted).not.toHaveProperty("thinking");
    expect(captionTextOf(hosted)).toContain(FORMAT_CHECK_CAPTION);
  });

  it("fails on a key the service refuses, names the status and never prints the key", async () => {
    sdk.list.mockRejectedValue(refusedKey());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain("status 401");
    expect((refusal as Error).message).not.toContain(FAKE_KEY);
    expect(sdk.create).not.toHaveBeenCalled();
  });

  it("fails on a reading request the service refuses, names the status and the error type and never prints the key", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockRejectedValue(refusedFormat());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain("status 400");
    expect((refusal as Error).message).toContain("invalid_request_error");
    expect((refusal as Error).message).toContain("check the reading answer format");
    expect((refusal as Error).message).not.toContain(FAKE_KEY);
    expect(sdk.create).toHaveBeenCalledTimes(1);
  });

  it("fails when only the reading request with a guidebook is refused", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockRejectedValueOnce(refusedFormat());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain(
      "anthropic refused the reading request (status 400, invalid_request_error)",
    );
    expect(sdk.create).toHaveBeenCalledTimes(2);
    expect(sentRequest(1).output_config).toEqual({
      format: { type: "json_schema", schema: GUIDEBOOK_READING_SCHEMA },
    });
  });

  it("fails when only the worker's reading request is refused", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockRejectedValueOnce(refusedFormat());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain(
      "anthropic refused the reading request (status 400, invalid_request_error)",
    );
    expect(sdk.create).toHaveBeenCalledTimes(3);
    expect(sentRequest(2).thinking).toEqual({ type: "disabled" });
  });

  it("fails when only the hosted reading request is refused", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockResolvedValueOnce(FORMAT_CHECK_ANSWER);
    sdk.create.mockRejectedValueOnce(refusedFormat());

    const refusal = await probeAnthropic().catch((error: Error) => error);

    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain(
      "anthropic refused the reading request (status 400, invalid_request_error)",
    );
    expect(sdk.create).toHaveBeenCalledTimes(4);
  });

  it("names a lost connection during a reading request as unreachable, not as a refused format", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockRejectedValue(
      new Anthropic.APIConnectionError({ message: "Connection error." }),
    );

    const failure = await probeAnthropic().catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message.startsWith("anthropic could not be reached: ")).toBe(true);
    expect((failure as Error).message).not.toContain("check the reading answer format");
    expect(sdk.create).toHaveBeenCalledTimes(1);
  });

  it("names a lost connection during the models list as unreachable, not as a refused key", async () => {
    sdk.list.mockRejectedValue(new Anthropic.APIConnectionError({ message: "Connection error." }));

    const failure = await probeAnthropic().catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message.startsWith("anthropic could not be reached: ")).toBe(true);
    expect((failure as Error).message).not.toContain("check ANTHROPIC_API_KEY");
    expect(sdk.create).not.toHaveBeenCalled();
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

  it("reports down through the connector runner when the reading request is refused", async () => {
    sdk.list.mockResolvedValue({ data: [] });
    sdk.create.mockRejectedValue(refusedFormat());

    const readiness = await runConnectorProbe({
      name: "anthropic",
      configured: isAnthropicConfigured(),
      includeLiveChecks: true,
      probe: probeAnthropic,
    });

    expect(readiness.live).toBe("down");
    expect(readiness.detail).toContain(
      "anthropic refused the reading request (status 400, invalid_request_error)",
    );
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
    expect(sdk.create).not.toHaveBeenCalled();
  });
});
