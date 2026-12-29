// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  isPromoLink,
  markedImagePositionsOf,
  organiserHandleOf,
} from "@/server/instagram-worker/instagram-promo-accounts";

const answerWithHandle = (handle: string) => ({ organizer_instagram_handle: handle });

const answerWithChecks = (...lines: string[]) => ({ reading_checks: lines });

describe("markedImagePositionsOf", () => {
  it("gives the zero based positions of the marked images", () => {
    const oneMarked = answerWithChecks("watermark | | | image 2");
    const twoMarked = answerWithChecks("  WATERMARK | | | Image 3", "watermark | | | image 1");
    const oneLineForTwo = answerWithChecks("watermark | | | image 1, image 3");
    const otherKinds = answerWithChecks("differ | | | image 1", "cut_off | | |");

    expect(markedImagePositionsOf(oneMarked, 3)).toEqual(new Set([1]));
    expect(markedImagePositionsOf(twoMarked, 3)).toEqual(new Set([0, 2]));
    expect(markedImagePositionsOf(oneLineForTwo, 3)).toEqual(new Set([0, 2]));
    expect(markedImagePositionsOf(otherKinds, 3)).toEqual(new Set());
  });

  it("gives the whole post for a line without a usable number", () => {
    const lines = [
      "watermark | | | image",
      "watermark | | | poster: @infolomba",
      "watermark | | | image 0",
      "watermark | | | image 4",
      "watermark | | | image 1, image 4",
      "watermark | | | image 1, 3",
      "watermark | | | image 1 and 2",
      "watermark | | | image 2-3",
      "watermark | | | images 1, 2",
    ];
    for (const line of lines) {
      expect(markedImagePositionsOf(answerWithChecks(line), 3)).toBe("unusable_line");
    }
  });

  it("gives the whole post when every sent image is marked", () => {
    const answer = answerWithChecks("watermark | | | image 1", "watermark | | | image 2");

    expect(markedImagePositionsOf(answer, 2)).toBe("every_image_marked");
  });

  it("an unusable line wins over every image marked", () => {
    const answer = answerWithChecks(
      "watermark | | | image 1",
      "watermark | | | image 2",
      "watermark | | | image",
    );

    expect(markedImagePositionsOf(answer, 2)).toBe("unusable_line");
  });

  it("marks nothing on a post with no image unless a line is there", () => {
    expect(markedImagePositionsOf(answerWithChecks(), 0)).toEqual(new Set());
    expect(markedImagePositionsOf(answerWithChecks("watermark | | | image 1"), 0)).toBe(
      "unusable_line",
    );
    expect(markedImagePositionsOf(null, 0)).toEqual(new Set());
  });
});

describe("isPromoLink", () => {
  it("knows a promo link on any host", () => {
    const promoLinks = [
      "https://www.instagram.com/infolomba/",
      "linktr.ee/infolomba",
      "https://www.infolomba.id/daftar",
      "infolomba.id",
    ];
    for (const link of promoLinks) expect(isPromoLink(link)).toBe(true);
    expect(isPromoLink("https://forms.gle/abc")).toBe(false);
    expect(isPromoLink("https://himatif.ui.ac.id")).toBe(false);
  });

  it("reads the account behind s, c or m on Telegram, YouTube and ig.me", () => {
    const promoLinks = [
      "https://t.me/s/infolomba",
      "https://www.youtube.com/c/infolomba",
      "https://ig.me/m/infolomba",
    ];
    for (const link of promoLinks) expect(isPromoLink(link)).toBe(true);
    expect(isPromoLink("https://himatif.ui.ac.id/s/infolomba")).toBe(false);
  });
});

describe("organiserHandleOf", () => {
  it("reads the organiser's handle without the @ and in lower case", () => {
    expect(organiserHandleOf(answerWithHandle(" @Olimnas.ID "))).toBe("olimnas.id");
  });

  it("treats a promo account, the house account and a malformed handle as no organiser", () => {
    const refused = [
      "infolomba",
      "@InfoLomba",
      "info.lomba.beasiswa",
      "lomba_mahasiswa",
      "info_beasiswa",
      "lombakita.app",
      "infolomba.",
      "@info_beasiswa.",
      "lombakita.app.",
      "",
      "olim nas",
      "a".repeat(31),
    ];
    for (const handle of refused) {
      expect(organiserHandleOf(answerWithHandle(handle))).toBeNull();
    }
    expect(organiserHandleOf({})).toBeNull();
    expect(organiserHandleOf(null)).toBeNull();
  });
});
