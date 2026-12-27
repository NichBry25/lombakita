import { HeadBucketCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { serverEnv } from "@/config/env.server";
import { CANONICAL_R2_BUCKET, type DeployEnvironment } from "@/config/env-shape";
import { getR2Client } from "@/server/storage/r2.client";

export const isR2Configured = (): boolean => {
  return Boolean(
    process.env.R2_ENDPOINT &&
    process.env.R2_BUCKET &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY,
  );
};

export const probeR2 = async (): Promise<void> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  const client = getR2Client();
  await client.send(
    new HeadBucketCommand({
      Bucket: serverEnv.r2Bucket,
    }),
  );
};

// Compares the bucket name the service answers with, so it catches a wrong endpoint or setting. A
// second account with a bucket of the same name passes.
export const probeR2Bucket = async (environment: DeployEnvironment): Promise<void> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  const client = getR2Client();
  const listing = await client.send(
    new ListObjectsV2Command({ Bucket: serverEnv.r2Bucket, MaxKeys: 1 }),
  );
  const expectedBucket = CANONICAL_R2_BUCKET[environment];

  if (listing.Name !== expectedBucket) {
    throw new Error(`bucket: observed "${listing.Name}", expected "${expectedBucket}"`);
  }
};
