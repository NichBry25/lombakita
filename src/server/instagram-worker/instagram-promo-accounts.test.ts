// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  isPromoLink,
  organiserHandleOf,
  showsPromoWatermark,
} from "@/server/instagram-worker/instagram-promo-accounts";

const answerWithHandle = (handle: string) => ({ organizer_instagram_handle: handle });

const answerWithChecks = (...lines: string[]) => ({ reading_checks: lines });

describe("showsPromoWatermark", () => {
  it("finds a promo account in a watermark line however it is written", () => {
    const lines = [
      "watermark | | | poster: Info Lomba",
      "watermark | | | poster: @infolomba logo",
      "watermark | | | poster: info_lomba",
    ];
    for (const line of lines) {
      expect(showsPromoWatermark(answerWithChecks(line))).toBe(true);
    }
  });

  it("finds a promo account in a watermark line without the poster marker", () => {
    const lines = [
      "watermark | | | @infolomba",
      "watermark | | | poster 2: @infolomba",
      "watermark | | | poster : @infolomba",
      "watermark: @infolomba",
      "watermark | | | slide 3: @infolomba",
    ];
    for (const line of lines) {
      expect(showsPromoWatermark(answerWithChecks(line))).toBe(true);
    }
  });

  it("ignores a watermark line that names another account", () => {
    expect(showsPromoWatermark(answerWithChecks("watermark | | | poster: @himatif_ui"))).toBe(
      false,
    );
  });

  it("ignores a promo account named in a line of another form", () => {
    expect(showsPromoWatermark(answerWithChecks("differ | | | @infolomba"))).toBe(false);
    expect(showsPromoWatermark(answerWithChecks("missing | | | infolomba"))).toBe(false);
    expect(showsPromoWatermark(answerWithChecks("watermark | | | @himatif_ui"))).toBe(false);
  });

  it("checks every line and ignores other kinds and malformed answers", () => {
    const lines = [
      "cut_off | | |",
      "watermark | | | poster: @himatif_ui",
      "watermark | | | poster: @info_beasiswa",
    ];
    expect(showsPromoWatermark(answerWithChecks(...lines))).toBe(true);
    expect(showsPromoWatermark(answerWithChecks("differ | | | poster: @infolomba"))).toBe(false);
    expect(showsPromoWatermark({ reading_checks: "watermark | | | poster: @infolomba" })).toBe(
      false,
    );
    expect(showsPromoWatermark(null)).toBe(false);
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
