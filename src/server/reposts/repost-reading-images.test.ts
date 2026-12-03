// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  sizes: new Map<string, number>(),
  bytes: new Map<string, Uint8Array>(),
  reads: [] as string[],
}));

vi.mock("@/server/storage/r2.client", () => ({
  headObject: async (fileKey: string) => {
    const sizeBytes = storage.sizes.get(fileKey);
    return sizeBytes === undefined ? null : { sizeBytes, contentType: null };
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
} from "@/server/reposts/repost-reading-images";

const MEGABYTE = 1024 * 1024;
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];

// A stored image of the stated size. Only its first bytes are real, which is all the type check reads.
const storeImage = (key: string, sizeBytes: number, head: number[] = PNG_HEAD): void => {
  const bytes = new Uint8Array(sizeBytes);
  bytes.set(head);
  storage.sizes.set(key, sizeBytes);
  storage.bytes.set(key, bytes);
};

beforeEach(() => {
  storage.sizes.clear();
  storage.bytes.clear();
  storage.reads.length = 0;
});

describe("readReadingImages", () => {
  it("sends images in position order, leaves out one over 3.75 MB and stops at 15 MB in total, naming the left-out positions", async () => {
    storeImage("k0", 3 * MEGABYTE);
    storeImage("k1", 4 * MEGABYTE);
    storeImage("k2", 3.5 * MEGABYTE, JPEG_HEAD);
    storeImage("k3", 3.7 * MEGABYTE);
    storeImage("k4", 3.7 * MEGABYTE);
    storeImage("k5", 1.5 * MEGABYTE);
    storeImage("k6", 0.5 * MEGABYTE);
    const images = ["k0", "k1", "k2", "k3", "k4", "k5", "k6"].map((r2Key, position) => ({
      position,
      r2Key,
    }));

    const result = await readReadingImages(images);

    expect(MAX_READING_IMAGE_BYTES).toBe(3.75 * MEGABYTE);
    expect(MAX_READING_IMAGES_TOTAL_BYTES).toBe(15 * MEGABYTE);
    // The sixth would take the total to 15.4 MB, so it and the seventh, which alone would fit, stay out.
    expect(result.sentPositions).toEqual([0, 2, 3, 4]);
    expect(result.leftOutPositions).toEqual([1, 5, 6]);
    expect(result.blocks.map((block) => block.source)).toMatchObject([
      { type: "base64", media_type: "image/png" },
      { type: "base64", media_type: "image/jpeg" },
      { type: "base64", media_type: "image/png" },
      { type: "base64", media_type: "image/png" },
    ]);
    expect(storage.reads).toEqual(["k0", "k2", "k3", "k4"]);
  });

  it("leaves out an image that is missing or is not a JPEG, PNG or WebP", async () => {
    storeImage("k1", 1000, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    storeImage("k2", 1000);

    const result = await readReadingImages([
      { position: 0, r2Key: "absent" },
      { position: 1, r2Key: "k1" },
      { position: 2, r2Key: "k2" },
    ]);

    expect(result.sentPositions).toEqual([2]);
    expect(result.leftOutPositions).toEqual([0, 1]);
  });

  it("sends the image bytes as base64", async () => {
    storeImage("k0", 12);

    const result = await readReadingImages([{ position: 0, r2Key: "k0" }]);

    const source = result.blocks[0]?.source;
    expect(source && "data" in source ? source.data : null).toBe(
      Buffer.from(storage.bytes.get("k0") ?? []).toString("base64"),
    );
  });
});
