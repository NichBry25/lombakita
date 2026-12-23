// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  isPromoLink,
  organiserHandleOf,
  watermarkAccountOf,
} from "@/server/instagram-worker/instagram-promo-accounts";

const answerWithHandle = (handle: string) => ({ organizer_instagram_handle: handle });

const answerWithChecks = (...lines: string[]) => ({ reading_checks: lines });

describe("watermarkAccountOf", () => {
  it("finds a promo account in a watermark line however it is written", () => {
    const lines = [
      "watermark | | | poster: Info Lomba",
      "watermark | | | poster: @infolomba logo",
      "watermark | | | poster: info_lomba",
    ];
    for (const line of lines) {
      expect(watermarkAccountOf(answerWithChecks(line))).not.toBeNull();
    }
  });

  it("ignores a watermark line that names another account", () => {
    expect(watermarkAccountOf(answerWithChecks("watermark | | | poster: @himatif_ui"))).toBeNull();
  });

  it("checks every line and ignores other kinds and malformed answers", () => {
    const lines = [
      "cut_off | | |",
      "watermark | | | poster: @himatif_ui",
      "watermark | | | poster: @info_beasiswa",
    ];
    expect(watermarkAccountOf(answerWithChecks(...lines))).toBe("@info_beasiswa");
    expect(watermarkAccountOf(answerWithChecks("differ | | | poster: @infolomba"))).toBeNull();
    expect(watermarkAccountOf({ reading_checks: "watermark | | | poster: @infolomba" })).toBeNull();
    expect(watermarkAccountOf(null)).toBeNull();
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
