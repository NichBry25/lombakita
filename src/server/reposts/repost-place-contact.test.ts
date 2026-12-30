import { describe, expect, it } from "vitest";
import { placeHoldsLinkOrPhoneNumber } from "./repost-place-contact";

describe("a place that holds a way to reach the organiser", () => {
  it.each([
    "goo.gl/maps/AbCd12",
    "rb.gy/abc12",
    "s.id/lomba",
    "msha.ke/panitia",
    "qrco.de/bf1",
    "instagr.am/panitia",
    "Aula Utama, goo.gl/maps/AbCd12",
    "Aula Utama, bit.ly/aulauji",
    "Aula Utama, hubungi 081234567890",
    "Gd.AI Center, rb.gy/abc12",
    "lombaku.com",
  ])("is refused: %s", (place) => {
    expect(placeHoldsLinkOrPhoneNumber(place)).toBe(true);
  });

  it.each([
    "Lt.II/Ruang 3",
    "Gd.FT/UGM",
    "Fak.Tek/UGM",
    "Fak.Bio, UGM",
    "Gd.ME lantai 2",
    "Gd.AI Center",
    "Gd. AI Center, UGM",
    "Jl.Id No.2",
    "Aula Utama, Bandung",
  ])("holds none: %s", (place) => {
    expect(placeHoldsLinkOrPhoneNumber(place)).toBe(false);
  });
});
