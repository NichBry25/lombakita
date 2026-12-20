import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-stored-image");

import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { detectFileType } from "@/server/storage/file-signature";
import { headObject, readObjectHead } from "@/server/storage/r2.client";

// Largest image, in pixels, that sharp may decode for a stored poster. A small file can declare a
// huge canvas, and decoding it would take memory out of proportion to the file.
export const MAX_STORED_IMAGE_INPUT_PIXELS = 40_000_000;

// The poster types read back from storage. Each one is safe to show inline in a browser tab.
export type StoredPosterType = "image/jpeg" | "image/png" | "image/webp";

// The JPEG, PNG and WebP signatures all end within the first 12 bytes.
const POSTER_SIGNATURE_READ_BYTES = 16;

const readableImageTypeOf = (bytes: Uint8Array): StoredPosterType | null => {
  const type = detectFileType(bytes);
  if (type === "image/jpeg" || type === "image/png" || type === "image/webp") return type;
  return null;
};

type StoredObjectHead = Awaited<ReturnType<typeof headObject>>;

// False for a missing or empty object and for one larger than one poster may be.
const holdsOnePosterSize = (stored: StoredObjectHead): boolean =>
  stored !== null && stored.sizeBytes > 0 && stored.sizeBytes <= REPOST_IMAGE_RULES.maxBytes;

/**
 * The bytes of a stored poster, or null when the object is missing, empty, over the size of one
 * image, or is not a JPEG, PNG or WebP by its own bytes. The stored content type is not trusted.
 */
export const readStoredPosterBytes = async (r2Key: string): Promise<Uint8Array | null> => {
  const stored = await headObject(r2Key);
  if (!holdsOnePosterSize(stored)) return null;
  const bytes = await readObjectHead(r2Key, REPOST_IMAGE_RULES.maxBytes);
  return readableImageTypeOf(bytes) === null ? null : bytes;
};

/**
 * The type of a stored poster by its own leading bytes, or null when the object is missing,
 * empty, over the size of one image, or is not a JPEG, PNG or WebP. The stored content type is
 * not trusted.
 */
export const detectStoredPosterType = async (r2Key: string): Promise<StoredPosterType | null> => {
  const stored = await headObject(r2Key);
  if (!holdsOnePosterSize(stored)) return null;
  const head = await readObjectHead(r2Key, POSTER_SIGNATURE_READ_BYTES);
  return readableImageTypeOf(head);
};
