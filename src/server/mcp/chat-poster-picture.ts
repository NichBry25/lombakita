import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/chat-poster-picture");

import sharp from "sharp";
import { MAX_STORED_IMAGE_INPUT_PIXELS } from "@/server/reposts/repost-stored-image";

export const CHAT_POSTER_MIME_TYPE = "image/jpeg" as const;

// A tool answer holds a limited number of characters, and the text of the answer needs its part.
const MAX_CHAT_POSTER_BASE64_LENGTH = 135_500;

type PictureStep = { width: number; height: number; quality: number };

const LARGEST_BOX_PX = { width: 1000, height: 2000 };

// Tried in order: the first picture that is short enough is taken.
const PICTURE_STEPS: readonly PictureStep[] = [
  { ...LARGEST_BOX_PX, quality: 75 },
  { width: 800, height: 1600, quality: 75 },
  { width: 640, height: 1280, quality: 75 },
  { width: 640, height: 1280, quality: 60 },
  { width: 480, height: 960, quality: 60 },
];

const FIT_WITHOUT_ENLARGING = { fit: "inside", withoutEnlargement: true } as const;

// The copy is kept as raw pixels, so that the steps add no loss to each other and no metadata of
// the original stays.
const decodeToUprightPixels = (bytes: Uint8Array) =>
  sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({ ...LARGEST_BOX_PX, ...FIT_WITHOUT_ENLARGING })
    .raw()
    .toBuffer({ resolveWithObject: true });

type UprightPixels = Awaited<ReturnType<typeof decodeToUprightPixels>>;

const toJpegText = async ({ data, info }: UprightPixels, step: PictureStep): Promise<string> => {
  const { width, height, quality } = step;
  const jpeg = await sharp(data, { raw: info })
    .resize({ width, height, ...FIT_WITHOUT_ENLARGING })
    .jpeg({ quality })
    .toBuffer();
  return jpeg.toString("base64");
};

/**
 * The picture as the base64 text of a JPEG short enough for a chat, or null when sharp cannot
 * decode it, it is over the pixel limit or no step makes it short enough.
 */
export const toChatPosterJpeg = async (bytes: Uint8Array): Promise<string | null> => {
  try {
    const pixels = await decodeToUprightPixels(bytes);
    for (const step of PICTURE_STEPS) {
      const text = await toJpegText(pixels, step);
      if (text.length <= MAX_CHAT_POSTER_BASE64_LENGTH) return text;
    }
    return null;
  } catch {
    return null;
  }
};
