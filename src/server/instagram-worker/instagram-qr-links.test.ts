// @vitest-environment node

import QRCode from "qrcode";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { purgeZXingModule } from "zxing-wasm/reader";
import { logger } from "@/lib/logger";
import { readQrWebAddresses } from "@/server/instagram-worker/instagram-qr-links";

const POST_ID = "17900000000000001";
const ADDRESS = "https://lomba.example/daftar/qr";

const warn = vi.spyOn(logger, "warn");

beforeEach(() => {
  warn.mockReset();
  warn.mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const qrPngOf = (text: string): Promise<Buffer> => QRCode.toBuffer(text, { width: 400, margin: 4 });

const blankPng = (): Promise<Buffer> =>
  sharp({ create: { width: 400, height: 400, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer();

const FORMATS: Array<[string, (png: Buffer) => Promise<Buffer>]> = [
  ["PNG", async (png) => png],
  ["JPEG", (png) => sharp(png).jpeg().toBuffer()],
  ["WebP", (png) => sharp(png).webp().toBuffer()],
];

describe("readQrWebAddresses", () => {
  it.each(FORMATS)("gives the address of a code in a %s", async (_, asFormat) => {
    const image = await asFormat(await qrPngOf(ADDRESS));

    expect(await readQrWebAddresses([image], POST_ID)).toEqual([ADDRESS]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("gives no address for an image without a code", async () => {
    expect(await readQrWebAddresses([await blankPng()], POST_ID)).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs broken bytes with the post id and reads the next image", async () => {
    const images = [new Uint8Array([1, 2, 3]), await qrPngOf(ADDRESS)];

    expect(await readQrWebAddresses(images, POST_ID)).toEqual([ADDRESS]);
    expect(warn.mock.calls).toEqual([
      ["instagram.worker.qr-read-failed", { postId: POST_ID, error: "Error" }],
    ]);
  });

  it("gives no address for a code whose text is no web address", async () => {
    const images = [await qrPngOf("Daftar di meja panitia"), await qrPngOf("mailto:a@b.test")];

    expect(await readQrWebAddresses(images, POST_ID)).toEqual([]);
  });

  it("gives an address that two images hold once", async () => {
    const image = await qrPngOf(ADDRESS);

    expect(await readQrWebAddresses([image, image], POST_ID)).toEqual([ADDRESS]);
  });

  it("fetches nothing to load the library", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error("no network in this test"));
    vi.stubGlobal("fetch", fetchSpy);
    purgeZXingModule();

    expect(await readQrWebAddresses([await qrPngOf(ADDRESS)], POST_ID)).toEqual([ADDRESS]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
