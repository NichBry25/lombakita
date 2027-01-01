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
    "x.gd/abc12",
    "kutt.it/abc12",
    "clck.ru/abc12",
    "soo.gd/abc12",
    "da.gd/abc12",
    "han.gl/abc12",
    "goo.gl?q=AbCd",
    "rb.gy:443/abc12",
    "rb.gy#abc12",
    "_rb.gy/abc12",
    "Gd.ME/panitia",
    "lt.me/abc",
    "gd.id/lomba",
    "ds.link/panitia",
    "rb.gy./abc",
    "goo.gl.?q=AbCd",
    "rb.gy.:443/abc",
  ])("is refused: %s", (place) => {
    expect(placeHoldsLinkOrPhoneNumber(place)).toBe(true);
  });

  it.each([
    "Lt.II/Ruang 3",
    "Gd.FT/UGM",
    "Fak.Tek/UGM",
    "Fak.Bio/UGM",
    "Fak.Bio, UGM",
    "Gd.ME lantai 2",
    "Gd.AI Center",
    "Gd. AI Center, UGM",
    "Jl.Id No.2",
    "Aula Utama, Bandung",
    "Gd.FT./UGM",
    "Jl. Merdeka No.5/7",
  ])("holds none: %s", (place) => {
    expect(placeHoldsLinkOrPhoneNumber(place)).toBe(false);
  });
});
