import type Anthropic from "@anthropic-ai/sdk";
import { detectFileType } from "@/server/storage/file-signature";
import { headObject, readObjectHead } from "@/server/storage/r2.client";

const BYTES_PER_MEGABYTE = 1024 * 1024;

// The model request carries each image as base64, which is a third larger than the stored bytes.
export const MAX_READING_IMAGE_BYTES = 3.75 * BYTES_PER_MEGABYTE;
export const MAX_READING_IMAGES_TOTAL_BYTES = 15 * BYTES_PER_MEGABYTE;

export type ReadingImageRef = { position: number; r2Key: string };

export type ReadingImages = {
  blocks: Anthropic.ImageBlockParam[];
  sentPositions: number[];
  leftOutPositions: number[];
};

type ImageMediaType = Anthropic.Base64ImageSource["media_type"];

const imageMediaTypeOf = (bytes: Uint8Array): ImageMediaType | null => {
  const type = detectFileType(bytes);
  if (type === "image/jpeg" || type === "image/png" || type === "image/webp") return type;
  return null;
};

const toImageBlock = (bytes: Uint8Array, mediaType: ImageMediaType): Anthropic.ImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: mediaType, data: Buffer.from(bytes).toString("base64") },
});

/**
 * The stored images of a repost as image blocks, in the order given. An image over the size of one
 * image, one that is missing or is not a JPEG, PNG or WebP, is left out. The first image that would
 * take the total past its cap is left out and so is every image after it. Left-out images are named
 * by their stored position.
 */
export const readReadingImages = async (
  images: readonly ReadingImageRef[],
): Promise<ReadingImages> => {
  const result: ReadingImages = { blocks: [], sentPositions: [], leftOutPositions: [] };
  let totalBytes = 0;
  let capReached = false;

  for (const image of images) {
    if (capReached) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    const stored = await headObject(image.r2Key);
    if (stored === null || stored.sizeBytes <= 0 || stored.sizeBytes > MAX_READING_IMAGE_BYTES) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    if (totalBytes + stored.sizeBytes > MAX_READING_IMAGES_TOTAL_BYTES) {
      capReached = true;
      result.leftOutPositions.push(image.position);
      continue;
    }
    const bytes = await readObjectHead(image.r2Key, stored.sizeBytes);
    const mediaType = imageMediaTypeOf(bytes);
    if (mediaType === null) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    totalBytes += bytes.length;
    result.blocks.push(toImageBlock(bytes, mediaType));
    result.sentPositions.push(image.position);
  }
  return result;
};
