// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  isPromoLink,
  markedImagePositionsOf,
  namesImageOutsideList,
  organiserHandleOf,
  unprovenWatermarkLineCountOf,
} from "@/server/instagram-worker/instagram-promo-accounts";

const answerWithHandle = (handle: string) => ({ organizer_instagram_handle: handle });

const answerWithChecks = (...lines: string[]) => ({ reading_checks: lines });

const markOn = (images: string, words = "@infolomba") => `watermark | | | ${images}: ${words}`;

describe("markedImagePositionsOf", () => {
  it("gives the zero based positions of the marked images", () => {
    const oneMarked = answerWithChecks(markOn("image 2"));
    const twoMarked = answerWithChecks(`  ${markOn("Image 3").toUpperCase()}`, markOn("image 1"));
    const oneLineForTwo = answerWithChecks(markOn("image 1, image 3"));
    const otherKinds = answerWithChecks("differ | | | image 1", "cut_off | | |");

    expect(markedImagePositionsOf(oneMarked, 3)).toEqual(new Set([1]));
    expect(markedImagePositionsOf(twoMarked, 3)).toEqual(new Set([0, 2]));
    expect(markedImagePositionsOf(oneLineForTwo, 3)).toEqual(new Set([0, 2]));
    expect(markedImagePositionsOf(otherKinds, 3)).toEqual(new Set());
  });

  it("reads every whole number before the first colon as an image number", () => {
    const positionsOf = (images: string) =>
      markedImagePositionsOf(answerWithChecks(markOn(images)), 4);

    expect(positionsOf("image 1, 3")).toEqual(new Set([0, 2]));
    expect(positionsOf("image 1 and 2")).toEqual(new Set([0, 1]));
    expect(positionsOf("image 2-3")).toEqual(new Set([1, 2]));
    expect(positionsOf("images 1, 2")).toEqual(new Set([0, 1]));
    expect(positionsOf("image 1, image 5")).toEqual(new Set([0]));
  });

  it("takes no image number from the printed words", () => {
    const answer = answerWithChecks(markOn("image 1", "@infolomba 2, pukul 10:30, 3 Januari"));

    expect(markedImagePositionsOf(answer, 3)).toEqual(new Set([0]));
  });

  it("says that a proven mark numbers no image that was sent", () => {
    for (const images of ["image", "poster", "image 0", "image 4"]) {
      const answer = answerWithChecks(markOn(images));
      expect(markedImagePositionsOf(answer, 3)).toBe("mark_without_image");
    }
  });

  it("gives the whole post when every sent image is marked", () => {
    const answer = answerWithChecks(markOn("image 1"), markOn("image 2"));

    expect(markedImagePositionsOf(answer, 2)).toBe("every_image_marked");
  });

  it("a mark without an image wins over every image marked", () => {
    const answer = answerWithChecks(markOn("image 1"), markOn("image 2"), markOn("image"));

    expect(markedImagePositionsOf(answer, 2)).toBe("mark_without_image");
  });

  it("marks nothing on a post with no image unless a line with proof is there", () => {
    expect(markedImagePositionsOf(answerWithChecks(), 0)).toEqual(new Set());
    expect(markedImagePositionsOf(answerWithChecks(markOn("image 1")), 0)).toBe(
      "mark_without_image",
    );
    expect(markedImagePositionsOf(answerWithChecks(markOn("image 1", "none")), 0)).toEqual(
      new Set(),
    );
    expect(markedImagePositionsOf(null, 0)).toEqual(new Set());
  });

  it.each([
    "@infolomba, www.infolomba.id",
    "@infolomba www.infolomba.id",
    "@infolomba; www.infolomba.id",
    "@info_beasiswa",
    "@info.lomba.beasiswa",
    "@LOMBA_ MAHASISWA",
    "@INFO_BEASISWA",
    "Follow Instagram @info_beasiswa untuk informasi beasiswa lainnya",
    "www.infolomba.id",
    "(@infolomba).",
    "@INFO LOMBA BEASISWA",
    "@infolomba!",
    '"@infolomba"',
    "\u201C@infolomba\u201D",
    "IG:@infolomba",
    "IG.@info_beasiswa",
    "@infolomba|www.infolomba.id",
    "@infolomba/@info_beasiswa",
    "https://www.infolomba.id/daftar",
    "\u00A9infolomba",
    "@info.lomba.beasiswa:",
    "\u2022@infolomba",
    "@infolomba*",
    "\uFF20infolomba",
    "@info\u200Blomba",
    "@lomba_ mahasiswa",
    "@infolomba #lombanasional",
    "@infolomba/www.infolomba.id",
  ])("counts a mark for the printed words %s", (words) => {
    const answer = answerWithChecks(markOn("image 1", words));

    expect(markedImagePositionsOf(answer, 2)).toEqual(new Set([0]));
    expect(unprovenWatermarkLineCountOf(answer)).toBe(0);
  });

  it.each([
    "none",
    "",
    "@globalyouthaction",
    "sentralolimpiade.com",
    "@Lombamahasiswa.id",
    "INFO LOMBA",
    "Lomba Mahasiswa 2026",
    "@lomba mahasiswa.id",
    "info@beasiswa.example.com",
    "panitia@infolomba.example.com",
    `${"a ".repeat(150)}@infolomba`,
    "unair.ac.id/infolomba",
    "sentralolimpiade.com/infolomba",
    "#infolomba",
    "#LombaMahasiswa",
    "#infobeasiswa #info_lomba",
    "@lomba: mahasiswa umum",
    "@info / lomba",
  ])("counts no mark for the printed words %s", (words) => {
    const answer = answerWithChecks(markOn("image 1", words), markOn("image", words));

    expect(markedImagePositionsOf(answer, 2)).toEqual(new Set());
    expect(unprovenWatermarkLineCountOf(answer)).toBe(2);
  });

  it("counts no mark for a line without printed words", () => {
    const answer = answerWithChecks("watermark | | | image 1", "watermark | | | image");

    expect(markedImagePositionsOf(answer, 1)).toEqual(new Set());
    expect(unprovenWatermarkLineCountOf(answer)).toBe(2);
  });

  it("reads the words behind the image numbers of a line without a colon", () => {
    const positionsOf = (line: string) =>
      markedImagePositionsOf(answerWithChecks(`watermark | | | ${line}`), 4);

    expect(positionsOf("image 1 @infolomba")).toEqual(new Set([0]));
    expect(positionsOf("image 1 - @infolomba")).toEqual(new Set([0]));
    expect(positionsOf("image 1, image 3 @infolomba 2")).toEqual(new Set([0, 2]));
    expect(positionsOf("image 1 and 2 @infolomba")).toEqual(new Set([0, 1]));
  });

  it.each<[string, number[]]>([
    ["image 1 2 Januari @infolomba", [0]],
    ["image 1 @infolomba 10:00", [0]],
    ["image 1 @infolomba, info: 0812", [0]],
    ["image 1 @infolomba | WA: 08", [0]],
    ["image 1 dan 2 @infolomba", [0, 1]],
    ["image 1, 2: @infolomba", [0, 1]],
    ["images 1 & gambar 2 @infolomba", [0, 1]],
  ])("reads the image numbers of the line %s", (line, positions) => {
    const answer = answerWithChecks(`watermark | | | ${line}`);

    expect(markedImagePositionsOf(answer, 4)).toEqual(new Set(positions));
  });

  it.each<[string, number[]]>([
    ["image 1 2 Januari 10:00 @infolomba", [0]],
    ["image 1, 2 Januari @infolomba", [0]],
    ["image 1 of 2: @infolomba", [0]],
    ["image 1 - 2 Januari @infolomba", [0]],
    ["images 1-3: @infolomba", [0, 1, 2]],
    ["image 1 infolomba.id | WA: 08", [0]],
    ["image 1 www.infolomba.id, info: 0812", [0]],
    ["image 1, 2: @infolomba", [0, 1]],
    ["image 1 and image 2: @infolomba", [0, 1]],
    ["image 1, 3-4: @infolomba", [0, 2, 3]],
  ])("ends the image list before the printed words of the line %s", (line, positions) => {
    const answer = answerWithChecks(`watermark | | | ${line}`);

    expect(markedImagePositionsOf(answer, 4)).toEqual(new Set(positions));
  });

  it("takes a range no further than the images that were sent", () => {
    const answer = answerWithChecks(markOn("images 2-999999999999"));

    expect(markedImagePositionsOf(answer, 3)).toEqual(new Set([1, 2]));
  });

  it.each(["semua gambar: @infolomba", "poster: 2 Januari @infolomba", "@infolomba, 2"])(
    "finds no image number in the line %s",
    (line) => {
      const answer = answerWithChecks(`watermark | | | ${line}`);

      expect(markedImagePositionsOf(answer, 4)).toBe("mark_without_image");
    },
  );

  it.each([
    "IG:lomba_mahasiswa",
    "Instagram:infolomba",
    "@infolomba:www.infolomba.id",
    "daftar.infolomba.id",
    "infolomba.blogspot.com",
  ])("counts a mark behind a colon or on an account's site: %s", (words) => {
    const answer = answerWithChecks(markOn("image 1", words));

    expect(markedImagePositionsOf(answer, 2)).toEqual(new Set([0]));
  });

  it.each([
    "@lomba:mahasiswa",
    "# infolomba",
    "#@infolomba",
    "# @infolomba",
    "infolomba.unair.ac.id",
  ])("counts no mark for a split name, a topic or another's site: %s", (words) => {
    const answer = answerWithChecks(markOn("image 1", words));

    expect(markedImagePositionsOf(answer, 2)).toEqual(new Set());
    expect(unprovenWatermarkLineCountOf(answer)).toBe(1);
  });

  it.each<[string, number[]]>([
    ["watermark | | Lomba Esai 2026 | image 1: @infolomba", [0]],
    ["watermark | | 2 | image 1: @infolomba", [0]],
    ["watermark | | Lomba: Esai | image 2: @infolomba", [1]],
    ["watermark | image 2: @infolomba", [1]],
    ["watermark | | image 3: @infolomba", [2]],
  ])("reads the image list behind the third bar of the line %s", (line, positions) => {
    expect(markedImagePositionsOf(answerWithChecks(line), 4)).toEqual(new Set(positions));
  });

  it.each<[string, number[]]>([
    ["images 1\u20133: @infolomba", [0, 1, 2]],
    ["images 1, 2\u20133: @infolomba", [0, 1, 2]],
    ["images 1, 2, 3: @infolomba", [0, 1, 2]],
    ["images 1, 2 dan 3: @infolomba", [0, 1, 2]],
    ["images 1, 2, gambar 3 @infolomba", [0, 1, 2]],
    ["images 1, 2, @infolomba", [0, 1]],
    ["image 1, 2, 3 Januari @infolomba", [0]],
    ["image 1-2 Januari @infolomba", [0]],
    ["image 1\u20132 Januari @infolomba", [0]],
    ["images 1, 2-3 Januari @infolomba", [0]],
    ["image 1, 2 - Januari @infolomba", [0]],
    ["images 1, 2, www.infolomba.id", [0]],
  ])("joins to the image list only numbers that end it: %s", (line, positions) => {
    const answer = answerWithChecks(`watermark | | | ${line}`);

    expect(markedImagePositionsOf(answer, 4)).toEqual(new Set(positions));
  });

  it.each(["#lomba:infolomba", "(#info:@infolomba", "# lomba:infolomba", "#a:b:infolomba"])(
    "splits no hashtag at a colon: %s",
    (words) => {
      const answer = answerWithChecks(markOn("image 1", words));

      expect(markedImagePositionsOf(answer, 2)).toEqual(new Set());
    },
  );

  it.each([
    "images 1 2 3: @infolomba",
    "images 1/2: @infolomba",
    "image 1; 2: @infolomba",
    "images 1 - 3: @infolomba",
    "images 1 \u2013 3: @infolomba",
    "images 1, 2 www.infolomba.id",
    "image 1, 2, 3 Januari @infolomba",
    "image 1-2 Januari @infolomba",
    "image 1: @infolomba, image 2: @infolomba",
    "image 1: @infolomba dan gambar 2",
    "image 1: @infolomba | images2",
    "image 1: lomba 2026 @infolomba",
  ])("finds a number of an image outside the list of the line %s", (line) => {
    const answer = answerWithChecks(`watermark | | | ${line}`);

    expect(namesImageOutsideList(answer)).toBe(true);
  });

  it.each([
    "image 1: @infolomba",
    "images 1, 2: @infolomba",
    "images 1-3: @infolomba",
    "image 1: @infolomba, pukul 10:00, 3 Januari",
    "image 1: @infolomba 2",
    "image 1: lomba2 @infolomba",
    "images 1 2: INFO LOMBA",
    "image 1: INFO LOMBA, image 2",
  ])("finds no number of an image outside the list of the line %s", (line) => {
    const answer = answerWithChecks(`watermark | | | ${line}`);

    expect(namesImageOutsideList(answer)).toBe(false);
  });

  const timedLinesOf = (length: number): [string, string][] => [
    ["a run of dots", `watermark | | | image 1: ${".".repeat(length)}a`],
    ["a run of dots without a colon", `watermark | | | image 1 ${".".repeat(length)}a`],
    ["a run of spaces before the number", `watermark${" ".repeat(length)}a`],
    ["a run of numbers", `watermark | | | image ${"1 ".repeat(length / 2)}a`],
    ["a run of tied numbers", `watermark | | | image ${"1, ".repeat(length / 3)}a`],
    ["a run of commas after a number", `watermark | | | image 1${" ,".repeat(length / 2)}a`],
    ["a run of at signs", `watermark | | | image 1: ${"@".repeat(length)}a`],
    ["a run of hash signs", `watermark | | | image 1: ${"#".repeat(length)}a`],
    ["a run of lone hash signs", `watermark | | | image 1: ${"# ".repeat(length / 2)}a`],
    ["a run of colons", `watermark | | | image 1: ${":".repeat(length)}a`],
    ["a run of links between numbers", `watermark | | | image 1 ${"dan ".repeat(length / 4)}a`],
    ["a run of ranges", `watermark | | | images ${"1-2, ".repeat(length / 5)}a`],
    ["a run of hyphens between numbers", `watermark | | | image ${"1-".repeat(length / 2)}a`],
    ["a run of en dashes", `watermark | | | image 1 ${"\u2013".repeat(length)}a`],
    [
      "a run of spaced numbers and dashes",
      `watermark | | | image ${"1 \u2013 ".repeat(length / 4)}`,
    ],
    ["a long number after a number", `watermark | | | image 1, ${"2".repeat(length)} a`],
    ["a run of spaces before a dash", `watermark | | | image 1${" ".repeat(length)}- a`],
    ["a run of bars", `watermark ${"|".repeat(length)} image 1: @infolomba`],
    ["a hash word with a run of colons", `watermark | | | image 1: #${"a:".repeat(length / 2)}`],
    ["a run of signs before no hash sign", `watermark | | | image 1: ${"!".repeat(length)}:a`],
    ["a run of image words", `watermark | | | image 1: @infolomba ${"image ".repeat(length / 6)}`],
    ["a run of digits in the words", `watermark | | | image 1: ${"1".repeat(length)} @infolomba`],
    [
      "a run of alternating combining marks",
      `watermark | | | image 1: a${"\u0300\u0316".repeat(length / 2)}`,
    ],
  ];

  it.each([...timedLinesOf(8800), ...timedLinesOf(60_000)])(
    "reads a long line with %s in under 100 ms (%#)",
    (_case, line) => {
      const startedAt = performance.now();

      markedImagePositionsOf(answerWithChecks(line), 2);
      namesImageOutsideList(answerWithChecks(line));

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );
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

describe("a printed site on a site builder", () => {
  const markedPositionsOf = (site: string) =>
    markedImagePositionsOf(answerWithChecks(markOn("image 1", site)), 2);

  it("is judged by its host alone, so a promo word in the path makes no mark", () => {
    expect(markedPositionsOf("himadkv.vercel.app/infolomba")).toEqual(new Set());
  });

  it("stays a mark when its host is a promo account", () => {
    expect(markedPositionsOf("infolomba.vercel.app/poster")).toEqual(new Set([0]));
  });
});
