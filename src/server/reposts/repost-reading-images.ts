import type Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { detectFileType } from "@/server/storage/file-signature";
import { headObject, readObjectHead } from "@/server/storage/r2.client";

const BYTES_PER_MEGABYTE = 1024 * 1024;

// The model request carries each image as base64, which is a third larger than the stored bytes.
// Both caps apply to the shrunk copy that is sent.
export const MAX_READING_IMAGE_BYTES = 3.75 * BYTES_PER_MEGABYTE;
export const MAX_READING_IMAGES_TOTAL_BYTES = 15 * BYTES_PER_MEGABYTE;

const MAX_READING_IMAGE_SIDE_PX = 1568;
const READING_IMAGE_JPEG_QUALITY = 85;
const READING_IMAGE_MEDIA_TYPE = "image/jpeg";

export type ReadingImageRef = { position: number; r2Key: string };

export type ReadingImages = {
  blocks: Anthropic.ImageBlockParam[];
  leftOutPositions: number[];
};

const isReadableImageType = (bytes: Uint8Array): boolean => {
  const type = detectFileType(bytes);
  return type === "image/jpeg" || type === "image/png" || type === "image/webp";
};

// Null when sharp cannot decode the bytes. The stored poster is never touched: only this copy is
// shrunk.
const shrinkToReadingJpeg = async (bytes: Uint8Array): Promise<Buffer | null> => {
  try {
    return await sharp(bytes)
      .rotate()
      .resize(MAX_READING_IMAGE_SIDE_PX, MAX_READING_IMAGE_SIDE_PX, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: READING_IMAGE_JPEG_QUALITY })
      .toBuffer();
  } catch {
    return null;
  }
};

const toImageBlock = (jpeg: Buffer): Anthropic.ImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: READING_IMAGE_MEDIA_TYPE, data: jpeg.toString("base64") },
});

/**
 * The stored images of a repost as JPEG image blocks, in the order given, each shrunk to fit
 * 1568 px on both sides. An image that is missing, is not a JPEG, PNG or WebP, cannot be decoded,
 * or is still over the size of one image after the shrink, is left out. The first image that would
 * take the total past its cap is left out and so is every image after it. Left-out images are named
 * by their stored position.
 */
export const readReadingImages = async (
  images: readonly ReadingImageRef[],
): Promise<ReadingImages> => {
  const result: ReadingImages = { blocks: [], leftOutPositions: [] };
  let totalBytes = 0;
  let capReached = false;

  for (const image of images) {
    if (capReached) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    const stored = await headObject(image.r2Key);
    if (
      stored === null ||
      stored.sizeBytes <= 0 ||
      stored.sizeBytes > REPOST_IMAGE_RULES.maxBytes
    ) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    const bytes = await readObjectHead(image.r2Key, REPOST_IMAGE_RULES.maxBytes);
    const jpeg = isReadableImageType(bytes) ? await shrinkToReadingJpeg(bytes) : null;
    if (jpeg === null || jpeg.length > MAX_READING_IMAGE_BYTES) {
      result.leftOutPositions.push(image.position);
      continue;
    }
    if (totalBytes + jpeg.length > MAX_READING_IMAGES_TOTAL_BYTES) {
      capReached = true;
      result.leftOutPositions.push(image.position);
      continue;
    }
    totalBytes += jpeg.length;
    result.blocks.push(toImageBlock(jpeg));
  }
  return result;
};
