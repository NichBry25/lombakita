import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-stored-image");

import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { detectFileType } from "@/server/storage/file-signature";
import { headObject, readObjectHead } from "@/server/storage/r2.client";

// Largest image, in pixels, that sharp may decode for a stored poster. A small file can declare a
// huge canvas, and decoding it would take memory out of proportion to the file.
export const MAX_STORED_IMAGE_INPUT_PIXELS = 40_000_000;

const isReadableImageType = (bytes: Uint8Array): boolean => {
  const type = detectFileType(bytes);
  return type === "image/jpeg" || type === "image/png" || type === "image/webp";
};

/**
 * The bytes of a stored poster, or null when the object is missing, empty, over the size of one
 * image, or is not a JPEG, PNG or WebP by its own bytes. The stored content type is not trusted.
 */
export const readStoredPosterBytes = async (r2Key: string): Promise<Uint8Array | null> => {
  const stored = await headObject(r2Key);
  if (stored === null || stored.sizeBytes <= 0 || stored.sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    return null;
  }
  const bytes = await readObjectHead(r2Key, REPOST_IMAGE_RULES.maxBytes);
  return isReadableImageType(bytes) ? bytes : null;
};
