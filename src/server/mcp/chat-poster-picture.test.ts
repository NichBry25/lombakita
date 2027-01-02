// @vitest-environment node

import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { toChatPosterJpeg } from "@/server/mcp/chat-poster-picture";

type Colour = { r: number; g: number; b: number; alpha?: number };

const plainPng = (width: number, height: number, background: Colour): Promise<Buffer> => {
  const channels = background.alpha === undefined ? 3 : 4;
  return sharp({ create: { width, height, channels, background } }).png().toBuffer();
};

// Every pixel random, which JPEG can hardly make smaller.
const noiseJpeg = (width: number, height: number): Promise<Buffer> => {
  const pixels = randomBytes(width * height * 3);
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 100 })
    .toBuffer();
};

const decoded = (text: string | null) => sharp(Buffer.from(text!, "base64"));

const BLUE = { r: 30, g: 120, b: 200 };

describe("the poster picture for a chat", () => {
  it("stays within 135500 characters for a noisy 3000 by 4000 picture", async () => {
    const text = await toChatPosterJpeg(await noiseJpeg(3000, 4000));

    expect(text).not.toBeNull();
    expect(text!.length).toBeLessThanOrEqual(135500);
    const metadata = await decoded(text).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBeLessThan(1000);
  });

  it("fits a picture 400 wide and 20000 high into the box", async () => {
    const text = await toChatPosterJpeg(await plainPng(400, 20000, BLUE));

    const { width, height } = await decoded(text).metadata();
    expect({ width, height }).toEqual({ width: 40, height: 2000 });
  });

  it("does not enlarge a small picture", async () => {
    const text = await toChatPosterJpeg(await plainPng(200, 300, BLUE));

    const { width, height } = await decoded(text).metadata();
    expect({ width, height }).toEqual({ width: 200, height: 300 });
  });

  it("puts white behind a transparent picture", async () => {
    const clear = await plainPng(100, 100, { r: 0, g: 0, b: 0, alpha: 0 });

    const text = await toChatPosterJpeg(clear);

    const { channels } = await decoded(text).stats();
    expect(channels.map(({ min }) => min)).toEqual([255, 255, 255]);
  });

  it("turns a picture upright and drops its metadata", async () => {
    // Orientation 6 says that the stored picture lies on its side.
    const lying = await sharp(await plainPng(300, 100, BLUE))
      .withExif({ IFD0: { Copyright: "Panitia Uji" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const source = await sharp(lying).metadata();
    expect(source.orientation).toBe(6);
    expect(source.exif).toBeDefined();

    const text = await toChatPosterJpeg(lying);

    const metadata = await decoded(text).metadata();
    expect({ width: metadata.width, height: metadata.height }).toEqual({ width: 100, height: 300 });
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
  });

  it("gives null for bytes that are no picture and for one over the pixel limit", async () => {
    const words = new TextEncoder().encode("bukan gambar");
    const overLimit = await plainPng(6400, 6400, BLUE);

    expect(await toChatPosterJpeg(words)).toBeNull();
    expect(await toChatPosterJpeg(overLimit)).toBeNull();
  });
});
