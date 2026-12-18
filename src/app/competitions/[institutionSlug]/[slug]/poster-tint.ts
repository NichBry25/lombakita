"use client";

import { useEffect, useState } from "react";

// The poster is read at this size: enough pixels to find its main colour, few enough to take
// well under a millisecond on a phone.
const SAMPLE_SIZE = 32;
const HUE_BUCKETS = 12;
// Greys, near-black and near-white pixels are paper and ink, not the poster's colour.
const MIN_SATURATION = 0.25;
const MIN_BRIGHTNESS = 0.2;
const MAX_BRIGHTNESS_OF_PALE = 0.97;
const MIN_OPAQUE_ALPHA = 128;

type Bucket = { red: number; green: number; blue: number; weight: number };

const emptyBuckets = (): Bucket[] =>
  Array.from({ length: HUE_BUCKETS }, () => ({ red: 0, green: 0, blue: 0, weight: 0 }));

// The hue of a colour in turns, 0 to 1.
const hueOf = (red: number, green: number, blue: number, max: number, spread: number): number => {
  if (max === red) return (((green - blue) / spread + 6) % 6) / 6;
  if (max === green) return ((blue - red) / spread + 2) / 6;
  return ((red - green) / spread + 4) / 6;
};

/**
 * The main colour of an image's RGBA pixels as an `rgb()` string: the average of the hue family
 * that covers the most strongly coloured area. Null when the image is all grey, black or white.
 */
export const dominantColorOf = (pixels: Uint8ClampedArray): string | null => {
  const buckets = emptyBuckets();
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const red = pixels[index] ?? 0;
    const green = pixels[index + 1] ?? 0;
    const blue = pixels[index + 2] ?? 0;
    const alpha = pixels[index + 3] ?? 0;
    if (alpha < MIN_OPAQUE_ALPHA) continue;
    const max = Math.max(red, green, blue);
    const spread = max - Math.min(red, green, blue);
    const brightness = max / 255;
    const saturation = max === 0 ? 0 : spread / max;
    if (saturation < MIN_SATURATION) continue;
    if (brightness < MIN_BRIGHTNESS || brightness > MAX_BRIGHTNESS_OF_PALE) continue;
    const bucketIndex =
      Math.floor(hueOf(red, green, blue, max, spread) * HUE_BUCKETS) % HUE_BUCKETS;
    const bucket = buckets[bucketIndex]!;
    const weight = saturation * brightness;
    bucket.red += red * weight;
    bucket.green += green * weight;
    bucket.blue += blue * weight;
    bucket.weight += weight;
  }
  const strongest = buckets.reduce((best, bucket) => (bucket.weight > best.weight ? bucket : best));
  if (strongest.weight === 0) return null;
  const channel = (sum: number) => Math.round(sum / strongest.weight);
  return `rgb(${channel(strongest.red)} ${channel(strongest.green)} ${channel(strongest.blue)})`;
};

const readPixels = (image: HTMLImageElement): Uint8ClampedArray | null => {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  try {
    return context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  } catch {
    // A canvas holding an image from another origin without permission cannot be read.
    return null;
  }
};

/**
 * Downloads the image at `sourcePath` in the visitor's browser and returns its main colour, or
 * null until it is read and whenever it cannot be. The path must be of this site, so the canvas
 * may read it.
 */
export function usePosterTint(sourcePath: string | null): string | null {
  const [tint, setTint] = useState<string | null>(null);
  useEffect(() => {
    if (sourcePath === null) return;
    let isCurrent = true;
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const pixels = readPixels(image);
      if (isCurrent && pixels) setTint(dominantColorOf(pixels));
    };
    image.src = sourcePath;
    return () => {
      isCurrent = false;
    };
  }, [sourcePath]);
  return tint;
}
