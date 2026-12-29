import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-qr-links");

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import sharp from "sharp";
import { logger } from "@/lib/logger";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { MAX_STORED_IMAGE_INPUT_PIXELS } from "@/server/reposts/repost-stored-image";

const MAX_QR_IMAGE_SIDE_PX = 2048;
const QR_TIME_LIMIT_PER_POST_MS = 15_000;

type QrReader = typeof import("zxing-wasm/reader");

// The library fetches its wasm file from a CDN unless it is handed the bytes of the file.
const loadQrReader = async (): Promise<QrReader> => {
  const reader = await import("zxing-wasm/reader");
  const wasmPath = createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm");
  const wasmFile = await readFile(wasmPath);
  const wasmBinary = new Uint8Array(wasmFile).buffer;
  reader.prepareZXingModule({ overrides: { wasmBinary } });
  return reader;
};

// A transparent pixel is laid on white, so a code on a transparent ground stays readable.
const rgbaPixelsOf = async (bytes: Uint8Array): Promise<ImageData> => {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
    .rotate()
    .resize(MAX_QR_IMAGE_SIDE_PX, MAX_QR_IMAGE_SIDE_PX, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = new Uint8ClampedArray(data);
  return { data: pixels, width: info.width, height: info.height, colorSpace: "srgb" };
};

// Only the name of the error is logged, because its message can hold what the code says.
const logUnreadQrCode = (postId: string, error: unknown): void => {
  const errorName = error instanceof Error ? error.name : "unknown";
  logger.warn("instagram.worker.qr-read-failed", { postId, error: errorName });
};

const qrTextsOfImage = async (
  reader: QrReader,
  bytes: Uint8Array,
  postId: string,
): Promise<string[]> => {
  try {
    const pixels = await rgbaPixelsOf(bytes);
    const codes = await reader.readBarcodes(pixels, { formats: ["QRCode"] });
    return codes.map((code) => code.text.trim());
  } catch (error) {
    logUnreadQrCode(postId, error);
    return [];
  }
};

type QrTexts = { texts: string[]; isTimeOver: boolean };

// The time is asked before each image, so an image already started is read to its end.
const qrTextsOfImages = async (images: readonly Uint8Array[], postId: string): Promise<QrTexts> => {
  const texts: string[] = [];
  try {
    const reader = await loadQrReader();
    const deadline = performance.now() + QR_TIME_LIMIT_PER_POST_MS;
    for (const bytes of images) {
      if (performance.now() >= deadline) {
        logger.warn("instagram.worker.qr-read-timed-out", { postId });
        return { texts, isTimeOver: true };
      }
      texts.push(...(await qrTextsOfImage(reader, bytes, postId)));
    }
  } catch (error) {
    logUnreadQrCode(postId, error);
  }
  return { texts, isTimeOver: false };
};

export type QrWebAddresses = {
  addresses: string[];
  // True when the time for the post ran out before every image was read.
  isTimeOver: boolean;
};

/**
 * The distinct http and https addresses of the QR codes in the images of one post, as the codes say
 * them. An image or a library that fails counts as no code, and it and the end of the time limit are
 * logged with the post id. No address is opened.
 */
export const readQrWebAddresses = async (
  images: readonly Uint8Array[],
  postId: string,
): Promise<QrWebAddresses> => {
  const { texts, isTimeOver } = await qrTextsOfImages(images, postId);
  const addresses = texts.filter((text) => repostLinkKey(text) !== null);
  return { addresses: [...new Set(addresses)], isTimeOver };
};
