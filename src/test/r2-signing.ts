// For tests that let the real presigner run with fake credentials and no network, so the signed
// header list is measured rather than mocked.

import { vi } from "vitest";

export const FAKE_R2_ENV = {
  r2Endpoint: "https://account.r2.cloudflarestorage.com",
  r2Region: "auto",
  r2Bucket: "test-bucket",
  r2AccessKeyId: "fake-key-id",
  r2SecretAccessKey: "fake-secret",
};

export const readSignedHeaders = (signedUrl: string): string[] => {
  const signedHeaders = new URL(signedUrl).searchParams.get("X-Amz-SignedHeaders");
  if (signedHeaders === null) {
    throw new Error("X-Amz-SignedHeaders is missing from the signed URL");
  }
  return signedHeaders.split(";");
};

// The real client, watched at the signer. Listing is stubbed because it would reach the network.
export const spyOnSigningClient = (
  actual: typeof import("@/server/storage/r2.client"),
): typeof import("@/server/storage/r2.client") => ({
  ...actual,
  isR2Available: () => true,
  listObjects: vi.fn(async () => []),
  generatePresignedPutUrl: vi.fn(actual.generatePresignedPutUrl),
});
