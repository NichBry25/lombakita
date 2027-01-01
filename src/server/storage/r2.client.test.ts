// @vitest-environment node
// Step 6.3 — 4.6-D3: r2.client unit tests (isR2Available + generatePresignedPutUrl happy path).

import { afterEach, describe, expect, it, vi } from "vitest";
import { R2_PREFIXES } from "../../../scripts/project/deletion-census";

const { mockGetSignedUrl } = vi.hoisted(() => ({
  mockGetSignedUrl: vi.fn(),
}));

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: mockGetSignedUrl }));

// Env helpers — override serverEnv credentials per test.
const baseEnv = {
  r2Endpoint: "https://account.r2.cloudflarestorage.com",
  r2Region: "auto",
  r2Bucket: "test-bucket",
  r2AccessKeyId: "key-id",
  r2SecretAccessKey: "secret",
};

const applyEnv = (overrides: Partial<typeof baseEnv>) => {
  vi.doMock("@/config/env.server", () => ({
    serverEnv: { ...baseEnv, ...overrides },
  }));
};

describe("isR2Available", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("returns true when all four credentials are present", async () => {
    applyEnv({});
    const { isR2Available } = await import("@/server/storage/r2.client");
    expect(isR2Available()).toBe(true);
  });

  it("returns false when endpoint is missing", async () => {
    applyEnv({ r2Endpoint: undefined as unknown as string });
    const { isR2Available } = await import("@/server/storage/r2.client");
    expect(isR2Available()).toBe(false);
  });

  it("returns false when bucket is missing", async () => {
    applyEnv({ r2Bucket: undefined as unknown as string });
    const { isR2Available } = await import("@/server/storage/r2.client");
    expect(isR2Available()).toBe(false);
  });

  it("returns false when access key id is missing", async () => {
    applyEnv({ r2AccessKeyId: undefined as unknown as string });
    const { isR2Available } = await import("@/server/storage/r2.client");
    expect(isR2Available()).toBe(false);
  });

  it("returns false when secret access key is missing", async () => {
    applyEnv({ r2SecretAccessKey: undefined as unknown as string });
    const { isR2Available } = await import("@/server/storage/r2.client");
    expect(isR2Available()).toBe(false);
  });
});

describe("putObject", () => {
  const send = vi.fn();

  afterEach(() => {
    globalThis.__lombakitaR2 = undefined;
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("sends the bytes, the type and the length under the key, in the configured bucket", async () => {
    applyEnv({});
    globalThis.__lombakitaR2 = { send } as never;
    const { putObject } = await import("@/server/storage/r2.client");
    const bytes = new Uint8Array([1, 2, 3]);

    await putObject("repost-posters/poster-uji-key.png", bytes, "image/png");

    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0];
    expect(command.constructor.name).toBe("PutObjectCommand");
    expect(command.input).toEqual({
      Bucket: "test-bucket",
      Key: "repost-posters/poster-uji-key.png",
      Body: bytes,
      ContentType: "image/png",
      ContentLength: 3,
    });
  });

  it("throws when the bucket is not configured", async () => {
    applyEnv({ r2Bucket: undefined as unknown as string });
    globalThis.__lombakitaR2 = { send } as never;
    const { putObject } = await import("@/server/storage/r2.client");

    await expect(
      putObject("repost-posters/poster-uji-key.png", new Uint8Array([1]), "image/png"),
    ).rejects.toThrow("R2_BUCKET is not configured");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("generatePresignedPutUrl", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("returns the signed URL from getSignedUrl on the happy path", async () => {
    applyEnv({});
    mockGetSignedUrl.mockResolvedValueOnce("https://signed.url/key");
    const { generatePresignedPutUrl } = await import("@/server/storage/r2.client");
    const url = await generatePresignedPutUrl(
      "submissions/reg_1/file.pdf",
      "application/pdf",
      900,
      null,
    );
    expect(url).toBe("https://signed.url/key");
    expect(mockGetSignedUrl).toHaveBeenCalledOnce();
  });

  it("puts the declared byte length on the command, and none when the length is null", async () => {
    applyEnv({});
    mockGetSignedUrl.mockResolvedValue("https://signed.url/key");
    const { generatePresignedPutUrl } = await import("@/server/storage/r2.client");

    await generatePresignedPutUrl(
      "repost-reading-documents/c/file.pdf",
      "application/pdf",
      300,
      4096,
    );
    await generatePresignedPutUrl("submissions/reg_1/file.pdf", "application/pdf", 900, null);

    const [withLength, withoutLength] = mockGetSignedUrl.mock.calls.map(
      ([, command]) => command.input.ContentLength,
    );
    expect(withLength).toBe(4096);
    expect(withoutLength).toBeUndefined();
  });

  it("throws when bucket is not configured", async () => {
    applyEnv({ r2Bucket: undefined as unknown as string });
    const { generatePresignedPutUrl } = await import("@/server/storage/r2.client");
    await expect(
      generatePresignedPutUrl("submissions/reg_1/file.pdf", null, 900, null),
    ).rejects.toThrow("R2_BUCKET is not configured");
  });
});

describe("headObject", () => {
  const send = vi.fn();

  afterEach(() => {
    globalThis.__lombakitaR2 = undefined;
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("returns the size, the type and the time the object was stored", async () => {
    applyEnv({});
    const storedAt = new Date("2026-12-20T03:00:00.000Z");
    send.mockResolvedValue({ ContentLength: 3, ContentType: "image/png", LastModified: storedAt });
    globalThis.__lombakitaR2 = { send } as never;
    const { headObject } = await import("@/server/storage/r2.client");

    await expect(headObject("poster-uji-key.png")).resolves.toEqual({
      sizeBytes: 3,
      contentType: "image/png",
      lastModified: storedAt,
    });
  });
});

describe("the time limit of a storage call", () => {
  const send = vi.fn();

  afterEach(() => {
    globalThis.__lombakitaR2 = undefined;
    vi.resetModules();
    vi.clearAllMocks();
  });

  it.each(["headObject", "deleteObject"] as const)(
    "puts an abort signal on the call of %s with a limit, and none without",
    async (operation) => {
      applyEnv({});
      send.mockResolvedValue({});
      globalThis.__lombakitaR2 = { send } as never;
      const storage = await import("@/server/storage/r2.client");

      await storage[operation]("submissions/reg_1/file.pdf", 5000);
      await storage[operation]("submissions/reg_1/file.pdf");

      const [withLimit, withoutLimit] = send.mock.calls.map(([, options]) => options?.abortSignal);
      expect(withLimit).toBeInstanceOf(AbortSignal);
      expect(withoutLimit).toBeUndefined();
    },
  );
});

// Keys that no writer may use: an unknown segment, and near misses of a declared one.
const UNDECLARED_KEYS = [
  "planted-kind/user_1/file",
  "avatars-copy/user_1/file",
  "Avatars/user_1/file",
  "/avatars/user_1/file",
  "file-with-no-segment.png",
];

describe("the writable key segments", () => {
  afterEach(() => {
    globalThis.__lombakitaR2 = undefined;
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("are the first segments of the deletion census prefixes, in both directions", async () => {
    applyEnv({});
    const { WRITABLE_KEY_FIRST_SEGMENTS } = await import("@/server/storage/r2.client");
    const censusSegments = R2_PREFIXES.map((entry) => entry.prefix.split("/")[0]!);

    expect([...WRITABLE_KEY_FIRST_SEGMENTS].sort()).toEqual([...new Set(censusSegments)].sort());
  });

  it.each(UNDECLARED_KEYS)("make no upload address for %s", async (fileKey) => {
    applyEnv({});
    const { generatePresignedPutUrl } = await import("@/server/storage/r2.client");

    const failure = await generatePresignedPutUrl(fileKey, "image/png", 900, null).catch(
      (error: unknown) => error,
    );

    expect(mockGetSignedUrl).not.toHaveBeenCalled();
    expect(String(failure)).toContain("undeclared key segment");
  });

  it.each(UNDECLARED_KEYS)("send no write for %s", async (fileKey) => {
    applyEnv({});
    const send = vi.fn();
    globalThis.__lombakitaR2 = { send } as never;
    const { putObject } = await import("@/server/storage/r2.client");

    const failure = await putObject(fileKey, new Uint8Array([1]), "image/png").catch(
      (error: unknown) => error,
    );

    expect(send).not.toHaveBeenCalled();
    expect(String(failure)).toContain("undeclared key segment");
  });
});
