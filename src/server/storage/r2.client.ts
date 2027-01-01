import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/storage/r2.client");

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { serverEnv } from "@/config/env.server";

declare global {
  var __lombakitaR2: S3Client | undefined;
}

const requireR2Config = (): {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
} => {
  const endpoint = serverEnv.r2Endpoint;
  const region = serverEnv.r2Region;
  const accessKeyId = serverEnv.r2AccessKeyId;
  const secretAccessKey = serverEnv.r2SecretAccessKey;

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error("R2 credentials are not fully configured");
  }

  return {
    endpoint,
    region,
    accessKeyId,
    secretAccessKey,
  };
};

const createR2Client = (): S3Client => {
  const config = requireR2Config();

  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
};

export const getR2Client = (): S3Client => {
  if (!globalThis.__lombakitaR2) {
    globalThis.__lombakitaR2 = createR2Client();
  }

  return globalThis.__lombakitaR2;
};

// Runtime availability gate for the submission upload flow.
// Mirrors the Meilisearch degradation model (`isMeilisearchAvailable`): callers check this
// before attempting any R2 operation and degrade gracefully (HTTP 503, not 500) when storage
// is not configured. Returns true only when every credential needed to mint a presigned URL is
// present — endpoint, bucket, access key, and secret. `r2Region` defaults to "auto" and is not
// required. The endpoint encodes the Cloudflare account id
// (https://<account-id>.r2.cloudflarestorage.com), so no separate account-id variable is needed.
export const isR2Available = (): boolean => {
  return Boolean(
    serverEnv.r2Endpoint &&
    serverEnv.r2Bucket &&
    serverEnv.r2AccessKeyId &&
    serverEnv.r2SecretAccessKey,
  );
};

/**
 * The first segment of every key the application may write. A kind of file that the deletion census
 * does not know cannot be uploaded under a new segment. A new kind under a listed segment is not seen.
 */
export const WRITABLE_KEY_FIRST_SEGMENTS: readonly string[] = Object.freeze([
  "avatars",
  "banners",
  "resumes",
  "profile-certifications",
  "recruiter-verification",
  "submissions",
  "registration-documents",
  "institution-logos",
  "institution-banners",
  "verification",
  "repost-posters",
  "repost-claims",
  "repost-reading-documents",
  "repost-guidebooks",
  "payment-proofs",
  "payment-instructions",
]);

const assertKeyIsWritable = (fileKey: string): void => {
  const [firstSegment] = fileKey.split("/", 1);

  // Only the first segment is named: the rest of a key can hold ids.
  if (!WRITABLE_KEY_FIRST_SEGMENTS.includes(firstSegment ?? "")) {
    throw new Error(`Refused to write under the undeclared key segment "${firstSegment}"`);
  }
};

// Mint a short-lived presigned PUT URL the browser uses to upload a submission file
// directly to R2. Caller is responsible for checking `isR2Available()` first; this throws if the
// bucket is unconfigured. When a mime type is given, the content type is part of the signed
// request and appears in the signed header list. When it is null, nothing about the type is signed.
// A byte length is signed too, so storage refuses a PUT of any other size. When it is null, no size
// is signed.
export const generatePresignedPutUrl = async (
  fileKey: string,
  fileMimeType: string | null,
  expirySeconds: number,
  declaredByteLength: number | null,
): Promise<string> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  assertKeyIsWritable(fileKey);

  const command = new PutObjectCommand({
    Bucket: serverEnv.r2Bucket,
    Key: fileKey,
    ContentType: fileMimeType ?? undefined,
    ContentLength: declaredByteLength ?? undefined,
  });

  // The option is conditional because the presigner lists content-type as signed even when the
  // command carries no ContentType.
  const signedHeaderNames = [
    ...(fileMimeType === null ? [] : ["content-type"]),
    ...(declaredByteLength === null ? [] : ["content-length"]),
  ];
  const signableHeaders = signedHeaderNames.length === 0 ? undefined : new Set(signedHeaderNames);

  return getSignedUrl(getR2Client(), command, { expiresIn: expirySeconds, signableHeaders });
};

// Mint a short-lived presigned GET URL for reading a private object (profile avatar / resume /
// certificate file). Objects are never public — the read path signs a fresh URL at render time.
// Caller is responsible for checking `isR2Available()` first; this throws if the bucket is
// unconfigured. `responseContentDisposition` and `responseContentType` are bound into the signed
// URL so the served response forces a download (or inline render) with a chosen filename and a
// trusted content type, independent of how the object was stored.
export const generatePresignedGetUrl = async (
  fileKey: string,
  expirySeconds: number,
  options?: { responseContentDisposition?: string; responseContentType?: string },
): Promise<string> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: serverEnv.r2Bucket,
    Key: fileKey,
    ResponseContentDisposition: options?.responseContentDisposition,
    ResponseContentType: options?.responseContentType,
  });

  return getSignedUrl(getR2Client(), command, { expiresIn: expirySeconds });
};

// Send options that end the call once the limit is over. Without a limit the call has none.
const endAfter = (timeLimitMs: number | undefined): { abortSignal: AbortSignal } | undefined =>
  timeLimitMs === undefined ? undefined : { abortSignal: AbortSignal.timeout(timeLimitMs) };

// Reads an object's size, stored content type and storage time without transferring its body.
// Returns null when the object does not exist (a presigned upload that never completed). Caller
// must check `isR2Available()` first.
export const headObject = async (
  fileKey: string,
  timeLimitMs?: number,
): Promise<{
  sizeBytes: number;
  contentType: string | null;
  lastModified: Date | null;
} | null> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  try {
    const response = await getR2Client().send(
      new HeadObjectCommand({ Bucket: serverEnv.r2Bucket, Key: fileKey }),
      endAfter(timeLimitMs),
    );
    return {
      sizeBytes: response.ContentLength ?? 0,
      contentType: response.ContentType ?? null,
      lastModified: response.LastModified ?? null,
    };
  } catch (error) {
    const name = (error as { name?: string })?.name;
    if (name === "NotFound" || name === "NoSuchKey") {
      return null;
    }
    throw error;
  }
};

// Reads only the leading bytes of a stored object via a ranged GET — enough to inspect its
// magic-byte signature without downloading the whole file. Caller must check `isR2Available()`
// first.
export const readObjectHead = async (fileKey: string, maxBytes: number): Promise<Uint8Array> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  const response = await getR2Client().send(
    new GetObjectCommand({
      Bucket: serverEnv.r2Bucket,
      Key: fileKey,
      Range: `bytes=0-${maxBytes - 1}`,
    }),
  );

  if (!response.Body) {
    return new Uint8Array(0);
  }

  return response.Body.transformToByteArray();
};

// Removes an object from the bucket. Used to purge a file that failed content validation after
// upload. Caller must check `isR2Available()` first.
export const deleteObject = async (fileKey: string, timeLimitMs?: number): Promise<void> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  await getR2Client().send(
    new DeleteObjectCommand({ Bucket: serverEnv.r2Bucket, Key: fileKey }),
    endAfter(timeLimitMs),
  );
};

// Writes an object the server already holds in memory. Caller must check isR2Available() first.
export const putObject = async (
  fileKey: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  assertKeyIsWritable(fileKey);

  await getR2Client().send(
    new PutObjectCommand({
      Bucket: serverEnv.r2Bucket,
      Key: fileKey,
      Body: bytes,
      ContentType: contentType,
      ContentLength: bytes.length,
    }),
  );
};

// Lists every object under a key prefix, following pagination. Used to reconcile the objects
// actually present in storage against the rows that reference them, so orphaned uploads can be
// reclaimed. Caller must check `isR2Available()` first.
export const listObjects = async (
  prefix: string,
): Promise<Array<{ key: string; lastModified: Date | null }>> => {
  if (!serverEnv.r2Bucket) {
    throw new Error("R2_BUCKET is not configured");
  }

  const objects: Array<{ key: string; lastModified: Date | null }> = [];
  let continuationToken: string | undefined;

  do {
    const response = await getR2Client().send(
      new ListObjectsV2Command({
        Bucket: serverEnv.r2Bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const item of response.Contents ?? []) {
      if (item.Key) {
        objects.push({ key: item.Key, lastModified: item.LastModified ?? null });
      }
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return objects;
};
