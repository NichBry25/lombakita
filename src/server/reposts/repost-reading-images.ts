import type Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import {
  MAX_STORED_IMAGE_INPUT_PIXELS,
  readStoredPosterBytes,
} from "@/server/reposts/repost-stored-image";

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

// Null when sharp cannot decode the bytes or the image is over the pixel limit. The stored poster
// is never touched: only this copy is shrunk.
export const shrinkToReadingJpeg = async (bytes: Uint8Array): Promise<Buffer | null> => {
  try {
    return await sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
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

export const toImageBlock = (jpeg: Buffer): Anthropic.ImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: READING_IMAGE_MEDIA_TYPE, data: jpeg.toString("base64") },
});

export type ImagesWithinCaps = {
  blocks: Anthropic.ImageBlockParam[];
  sentIndexes: number[];
  leftOutIndexes: number[];
};

/**
 * Shrinks the given images, in order, into JPEG image blocks. An image whose bytes are missing,
 * cannot be decoded or is still over the size of one image after the shrink is left out. The first
 * image that would take the total past its cap is left out and so is every image after it, and the
 * bytes of those are never loaded.
 */
export const imageBlocksWithinCaps = async <Image>(
  images: readonly Image[],
  loadBytes: (image: Image) => Promise<Uint8Array | null>,
): Promise<ImagesWithinCaps> => {
  const result: ImagesWithinCaps = { blocks: [], sentIndexes: [], leftOutIndexes: [] };
  let totalBytes = 0;
  let capReached = false;

  for (const [index, image] of images.entries()) {
    if (capReached) {
      result.leftOutIndexes.push(index);
      continue;
    }
    const bytes = await loadBytes(image);
    const jpeg = bytes === null ? null : await shrinkToReadingJpeg(bytes);
    if (jpeg === null || jpeg.length > MAX_READING_IMAGE_BYTES) {
      result.leftOutIndexes.push(index);
      continue;
    }
    if (totalBytes + jpeg.length > MAX_READING_IMAGES_TOTAL_BYTES) {
      capReached = true;
      result.leftOutIndexes.push(index);
      continue;
    }
    totalBytes += jpeg.length;
    result.blocks.push(toImageBlock(jpeg));
    result.sentIndexes.push(index);
  }
  return result;
};

/**
 * The stored images of a repost as JPEG image blocks, in the order given, each shrunk to fit
 * 1568 px on both sides. An image that is missing, is not a JPEG, PNG or WebP, cannot be decoded,
 * is over the pixel limit, or is still over the size of one image after the shrink, is left out.
 * The first image that would take the total past its cap is left out and so is every image after
 * it. Left-out images are named by their stored position.
 */
export const readReadingImages = async (
  images: readonly ReadingImageRef[],
): Promise<ReadingImages> => {
  const capped = await imageBlocksWithinCaps(images, (image) => readStoredPosterBytes(image.r2Key));
  const leftOut = new Set(capped.leftOutIndexes);
  const leftOutPositions = images
    .filter((_, index) => leftOut.has(index))
    .map((image) => image.position);
  return { blocks: capped.blocks, leftOutPositions };
};
