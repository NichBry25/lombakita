// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { InstagramMedia } from "@/server/instagram-worker/instagram-graph-client";
import {
  chooseOrganiserPost,
  ORGANISER_POST_WINDOW_DAYS,
} from "@/server/instagram-worker/instagram-organiser-poster";

const PROMO_POSTED_AT = new Date("2026-12-02T03:00:00Z");
const JUDUL_KEY = "olimpiade sains contoh";
const DAY_MS = 24 * 60 * 60 * 1000;

const postAt = (
  id: string,
  offsetMs: number,
  overrides: Partial<InstagramMedia> = {},
): InstagramMedia => ({
  id,
  caption: "Pendaftaran Olimpiade Sains Contoh dibuka",
  mediaType: "IMAGE",
  mediaUrl: `https://scontent.cdninstagram.com/${id}.jpg`,
  permalink: `https://www.instagram.com/p/${id}/`,
  timestamp: new Date(PROMO_POSTED_AT.getTime() + offsetMs),
  ...overrides,
});

describe("chooseOrganiserPost", () => {
  it("takes the oldest image inside the 60 days whose caption holds the Judul", () => {
    const media = [
      postAt("A", -70 * DAY_MS),
      postAt("B", -50 * DAY_MS),
      postAt("C", -10 * DAY_MS),
      postAt("D", -5 * DAY_MS, { caption: "Pengumuman lain" }),
      postAt("E", 3 * DAY_MS),
      postAt("F", -55 * DAY_MS, { mediaType: "CAROUSEL_ALBUM" }),
    ];

    expect(chooseOrganiserPost(media, JUDUL_KEY, PROMO_POSTED_AT)?.id).toBe("B");
  });

  it("includes both ends of the window and nothing past them", () => {
    const windowMs = ORGANISER_POST_WINDOW_DAYS * DAY_MS;

    expect(chooseOrganiserPost([postAt("S", -windowMs)], JUDUL_KEY, PROMO_POSTED_AT)?.id).toBe("S");
    expect(chooseOrganiserPost([postAt("T", 0)], JUDUL_KEY, PROMO_POSTED_AT)?.id).toBe("T");
    expect(
      chooseOrganiserPost([postAt("U", -windowMs - 1)], JUDUL_KEY, PROMO_POSTED_AT),
    ).toBeNull();
    expect(chooseOrganiserPost([postAt("V", 1)], JUDUL_KEY, PROMO_POSTED_AT)).toBeNull();
  });

  it("gives null with no image holding the Judul", () => {
    const media = [
      postAt("D", -5 * DAY_MS, { caption: "Pengumuman lain" }),
      postAt("F", -55 * DAY_MS, { mediaType: "CAROUSEL_ALBUM" }),
    ];

    expect(chooseOrganiserPost(media, JUDUL_KEY, PROMO_POSTED_AT)).toBeNull();
  });

  it("takes the first in the list when two posts share the oldest timestamp", () => {
    const media = [postAt("first", -20 * DAY_MS), postAt("second", -20 * DAY_MS)];

    expect(chooseOrganiserPost(media, JUDUL_KEY, PROMO_POSTED_AT)?.id).toBe("first");
  });
});
