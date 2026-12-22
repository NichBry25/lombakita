// @vitest-environment node

import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  bytes: new Map<string, Uint8Array>(),
  reportedSizes: new Map<string, number>(),
  reads: [] as string[],
}));

vi.mock("@/server/storage/r2.client", () => ({
  headObject: async (fileKey: string) => {
    const bytes = storage.bytes.get(fileKey);
    if (bytes === undefined) return null;
    const sizeBytes = storage.reportedSizes.get(fileKey) ?? bytes.length;
    return { sizeBytes, contentType: null };
  },
  readObjectHead: async (fileKey: string) => {
    storage.reads.push(fileKey);
    return storage.bytes.get(fileKey) ?? new Uint8Array(0);
  },
}));

import {
  MAX_READING_IMAGE_BYTES,
  MAX_READING_IMAGES_TOTAL_BYTES,
  readReadingImages,
  shrinkToReadingJpeg,
  toImageBlock,
} from "@/server/reposts/repost-reading-images";

const MEGABYTE = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const SLOW_IMAGE_TEST_TIMEOUT_MS = 60_000;

const storeBytes = (key: string, bytes: Uint8Array): void => {
  storage.bytes.set(key, bytes);
};

const flatPng = async (width: number, height: number): Promise<Uint8Array> => {
  const png = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 90, b: 40 } },
  })
    .png()
    .toBuffer();
  return new Uint8Array(png);
};

// Random pixels cannot be compressed, so the file is large for its size. The mask keeps only the
// low bits of each byte, which sets how large the PNG comes out.
const noisePng = async (width: number, height: number, mask: number): Promise<Uint8Array> => {
  const pixels = randomBytes(width * height * 3);
  for (let index = 0; index < pixels.length; index += 1)
    pixels[index] = (pixels[index] ?? 0) & mask;
  const png = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  return new Uint8Array(png);
};

const decodedSizeOfBlock = async (block: { source: unknown }) => {
  const source = block.source as { data: string };
  const metadata = await sharp(Buffer.from(source.data, "base64")).metadata();
  return { width: metadata.width, height: metadata.height, format: metadata.format };
};

const blockData = (block: { source: unknown }): string => (block.source as { data: string }).data;

beforeEach(() => {
  storage.bytes.clear();
  storage.reportedSizes.clear();
  storage.reads.length = 0;
});

describe("readReadingImages", () => {
  it("keeps the two size caps", () => {
    expect(MAX_READING_IMAGE_BYTES).toBe(3.75 * MEGABYTE);
    expect(MAX_READING_IMAGES_TOTAL_BYTES).toBe(15 * MEGABYTE);
  });

  it(
    "shrinks an image over 3.75 MB to fit 1568 px and reads it",
    async () => {
      const poster = await noisePng(3000, 2000, 0x03);
      expect(poster.length).toBeGreaterThan(3.75 * MEGABYTE);
      storeBytes("big", poster);

      const result = await readReadingImages([{ position: 0, r2Key: "big" }]);

      expect(result.leftOutPositions).toEqual([]);
      expect(result.blocks).toHaveLength(1);
      expect(result.blocks[0]?.source).toMatchObject({ type: "base64", media_type: "image/jpeg" });
      const decoded = await decodedSizeOfBlock(result.blocks[0]!);
      expect(decoded.format).toBe("jpeg");
      expect(decoded.width).toBeLessThanOrEqual(1568);
      expect(decoded.height).toBeLessThanOrEqual(1568);
      expect(decoded.width).toBe(1568);
    },
    SLOW_IMAGE_TEST_TIMEOUT_MS,
  );

  it("re-encodes a small image as JPEG without enlarging it", async () => {
    storeBytes("small", await flatPng(800, 600));

    const result = await readReadingImages([{ position: 0, r2Key: "small" }]);

    expect(result.blocks[0]?.source).toMatchObject({ type: "base64", media_type: "image/jpeg" });
    expect(await decodedSizeOfBlock(result.blocks[0]!)).toEqual({
      width: 800,
      height: 600,
      format: "jpeg",
    });
    expect(Buffer.from(blockData(result.blocks[0]!), "base64").subarray(0, 3)).toEqual(
      Buffer.from(JPEG_SIGNATURE),
    );
  });

  it("encodes at JPEG quality 85", async () => {
    const width = 400;
    const height = 300;
    const pixels = Buffer.alloc(width * height * 3);
    for (let index = 0; index < pixels.length; index += 1) {
      pixels[index] = (index * 7 + (index >> 5) * 13) & 0xff;
    }
    const png = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();
    const expectedJpeg = await sharp(png).jpeg({ quality: 85 }).toBuffer();
    storeBytes("fixed", new Uint8Array(png));

    const result = await readReadingImages([{ position: 0, r2Key: "fixed" }]);

    expect(Buffer.from(blockData(result.blocks[0]!), "base64").equals(expectedJpeg)).toBe(true);
  });

  it("leaves out an image over the pixel limit", async () => {
    storeBytes("wide", await flatPng(6400, 6400));
    storeBytes("fine", await flatPng(40, 40));

    const result = await readReadingImages([
      { position: 0, r2Key: "wide" },
      { position: 1, r2Key: "fine" },
    ]);

    expect(result.leftOutPositions).toEqual([0]);
    expect(result.blocks).toHaveLength(1);
  });

  it("leaves out an image sharp cannot decode", async () => {
    const undecodable = new Uint8Array(1000);
    undecodable.set(PNG_SIGNATURE);
    storeBytes("broken", undecodable);
    storeBytes("fine", await flatPng(40, 40));

    const result = await readReadingImages([
      { position: 0, r2Key: "broken" },
      { position: 1, r2Key: "fine" },
    ]);

    expect(result.leftOutPositions).toEqual([0]);
    expect(result.blocks).toHaveLength(1);
  });

  it("leaves out an image that is missing or is not a JPEG, PNG or WebP", async () => {
    const gif = new Uint8Array(1000);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    storeBytes("gif", gif);
    storeBytes("png", await flatPng(40, 40));

    const result = await readReadingImages([
      { position: 0, r2Key: "absent" },
      { position: 1, r2Key: "gif" },
      { position: 2, r2Key: "png" },
    ]);

    expect(result.blocks).toHaveLength(1);
    expect(result.leftOutPositions).toEqual([0, 1]);
    expect(storage.reads).toEqual(["gif", "png"]);
  });

  it("leaves out an image stored over 8 MB without reading it", async () => {
    storeBytes("huge", await flatPng(40, 40));
    storage.reportedSizes.set("huge", 8 * MEGABYTE + 1);

    const result = await readReadingImages([{ position: 0, r2Key: "huge" }]);

    expect(result.leftOutPositions).toEqual([0]);
    expect(storage.reads).toEqual([]);
  });

  it(
    "keeps images in position order and stops at 15 MB of shrunk images, leaving out the first past the cap and every one after it",
    async () => {
      const noisy = await noisePng(1568, 1568, 0xff);
      expect(noisy.length).toBeLessThanOrEqual(8 * MEGABYTE);
      const keys = Array.from({ length: 10 }, (_, position) => `noisy-${position}`);
      for (const key of keys) storeBytes(key, noisy);

      const result = await readReadingImages(keys.map((r2Key, position) => ({ position, r2Key })));

      const sentBytes = result.blocks.reduce(
        (total, block) => total + Buffer.from(blockData(block), "base64").length,
        0,
      );
      const firstLeftOut = result.blocks.length;
      expect(sentBytes).toBeLessThanOrEqual(MAX_READING_IMAGES_TOTAL_BYTES);
      expect(firstLeftOut).toBeGreaterThan(0);
      expect(firstLeftOut).toBeLessThan(10);
      expect(result.leftOutPositions).toEqual(
        Array.from({ length: 10 - firstLeftOut }, (_, offset) => firstLeftOut + offset),
      );
      expect(storage.reads).toEqual(keys.slice(0, firstLeftOut + 1));
    },
    SLOW_IMAGE_TEST_TIMEOUT_MS,
  );
});

describe("the exported shrink and image block", () => {
  it("the exported shrink turns PNG bytes into the JPEG copy a reading sends", async () => {
    const jpeg = await shrinkToReadingJpeg(await flatPng(2000, 1000));

    expect(jpeg).not.toBeNull();
    expect(jpeg?.subarray(0, 3)).toEqual(Buffer.from(JPEG_SIGNATURE));
    expect((await sharp(jpeg!).metadata()).width).toBe(1568);
    expect(toImageBlock(jpeg!)).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: jpeg!.toString("base64") },
    });
  });
});
