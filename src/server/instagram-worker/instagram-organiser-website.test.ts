// @vitest-environment node

import { describe, expect, it } from "vitest";
import { organiserWebsiteOf } from "@/server/instagram-worker/instagram-organiser-website";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";

// Only the links of a cabang are read here.
const cabangWith = (links: {
  registrationUrl?: string;
  guidebookUrl?: string;
}): RepostCabangInput => links as RepostCabangInput;

const websiteOfCaption = (caption: string, input: RepostInput = {}) =>
  organiserWebsiteOf(input, caption).website;

const NOTHING = { website: null, note: null };

const unusedWebsiteNote = (address: string): string =>
  `Situs penyelenggara tidak diisi dari alamat ini karena memuat nama akun promosi: ${address}`;

const takenWebsiteNote = (address: string): string =>
  `Situs penyelenggara diambil dari alamat yang memuat nama akun promosi: ${address}. Periksa dulu.`;

describe("organiserWebsiteOf", () => {
  it("keeps the website the input holds, whatever the caption names", () => {
    const input = { organizerWebsiteUrl: "https://batiknawilis.com/lomba" };

    expect(organiserWebsiteOf(input, "ajanglomba.com")).toEqual({
      website: "https://batiknawilis.com/lomba",
      note: null,
    });
  });

  it("drops a held website that is a promo link, and reads the post instead", () => {
    const input = { organizerWebsiteUrl: "https://daftar.infolomba.com" };

    expect(organiserWebsiteOf(input, "Info lomba")).toEqual(NOTHING);
    expect(websiteOfCaption("ajanglomba.com", input)).toBe("https://ajanglomba.com");
  });

  it("fills the site of a held website whose path alone names a promo account", () => {
    const input = { organizerWebsiteUrl: "https://himadkv.ac.id/infolomba" };

    expect(organiserWebsiteOf(input, "")).toEqual({
      website: "https://himadkv.ac.id",
      note: takenWebsiteNote("https://himadkv.ac.id/infolomba"),
    });
  });

  it("reads the other links when the held website holds a promo name", () => {
    const input = { organizerWebsiteUrl: "https://halamanlink.id/infolomba" };
    const heldWebsiteNote = unusedWebsiteNote("https://halamanlink.id/infolomba");

    expect(organiserWebsiteOf(input, "ajanglomba.com")).toEqual({
      website: "https://ajanglomba.com",
      note: null,
      heldWebsiteNote,
    });
    expect(organiserWebsiteOf(input, "batiknawilis.com, ajanglomba.com")).toEqual({
      website: null,
      note: "Ada lebih dari satu situs di postingan, tidak ada yang diisi: batiknawilis.com, ajanglomba.com",
      heldWebsiteNote,
    });
  });

  it.each([
    "https://halamanlink.id/infolomba",
    "https://halamanlink.id/u/infolomba",
    "https://halamanlink.id/?u=infolomba",
    "https://halamanlink.id/#infolomba",
    "https://halamanlink.id/info%6Comba",
    "https://halamanlink.id/#linktr.ee/infolomba",
    "https://halamanlink.id/go/https://infolomba.id",
  ])("fills the site alone for a promo name behind the host: %s", (link) => {
    expect(organiserWebsiteOf({}, link)).toEqual({
      website: "https://halamanlink.id",
      note: takenWebsiteNote(link),
    });
  });

  it("fills the site with a note for a held website whose query text names a promo site", () => {
    const held = "https://himadkv.ac.id/daftar?pesan=dari%20infolomba.id";

    expect(organiserWebsiteOf({ organizerWebsiteUrl: held }, "")).toEqual({
      website: "https://himadkv.ac.id",
      note: takenWebsiteNote(held),
    });
  });

  it.each([
    "https://www.reddit.com/r/infolomba",
    "https://facebook.com/groups/infolomba",
    "https://sociabuzz.com/infolomba",
    "https://infolomba.himadkv.ac.id",
    "https://example.id/?u=https://infolomba.id",
    "https://example.id/?u=https%3A%2F%2Fwww.infolomba.id%2Fdaftar",
    "https://example.id/?u=infolomba.id",
    "infolomba.id",
  ])("reads no site from %s", (link) => {
    expect(organiserWebsiteOf({}, link)).toEqual(NOTHING);
  });

  it("lets a link without a promo name decide before one with a promo name behind its host", () => {
    const caption = "himadkv.ac.id/infolomba dan batiknawilis.com";

    expect(organiserWebsiteOf({}, caption)).toEqual({
      website: "https://batiknawilis.com",
      note: null,
    });
  });

  it("names the sites of two links with a promo name behind the host", () => {
    const caption = "himadkv.ac.id/infolomba, batiknawilis.com/infolomba";

    expect(organiserWebsiteOf({}, caption)).toEqual({
      website: null,
      note: "Ada lebih dari satu situs di postingan, tidak ada yang diisi: himadkv.ac.id, batiknawilis.com",
    });
  });

  it("notes the held website that another link's site stands in place of", () => {
    const input = { organizerWebsiteUrl: "https://himadkv.ac.id/infolomba" };

    expect(organiserWebsiteOf(input, "batiknawilis.com")).toEqual({
      website: "https://batiknawilis.com",
      note: null,
      heldWebsiteNote: unusedWebsiteNote("https://himadkv.ac.id/infolomba"),
    });
  });

  it("reads the caption without the characters nobody sees", () => {
    expect(websiteOfCaption("Info: kampus\u200Bjaya.com")).toBe("https://kampusjaya.com");
  });

  it("reads the site alone from a link whose path names a promo account", () => {
    expect(websiteOfCaption("batiknawilis.com/infolomba")).toBe("https://batiknawilis.com");
  });

  it("gives the site of a sign-up or guidebook link with a promo name behind its host", () => {
    const link = "https://halamanlink.id/infolomba";
    const bySignUp = { categories: [cabangWith({ registrationUrl: link })] };
    const byGuide = { guidebooks: [{ name: "Panduan", url: link, fileId: null }] };
    const filled = { website: "https://halamanlink.id", note: takenWebsiteNote(link) };

    expect(organiserWebsiteOf(bySignUp, "")).toEqual(filled);
    expect(organiserWebsiteOf(byGuide, "")).toEqual(filled);
  });

  it("takes no sign-up link whose written host holds other letters", () => {
    const address = "https://instagram.com\u2044p\u2044x.evil.com/";
    const input = { categories: [cabangWith({ registrationUrl: address })] };

    expect(organiserWebsiteOf(input, `Daftar ${address}`)).toEqual(NOTHING);
  });

  it("takes no caption link whose written host holds other letters", () => {
    const caption = "Daftar https://instagram.com\u2044p\u2044x.evil.com/";

    expect(organiserWebsiteOf({}, caption)).toEqual(NOTHING);
  });

  it("gives the host of the one site in lower case, without www and without a path", () => {
    expect(websiteOfCaption("Daftar: https://WWW.BatikNawilis.com/lomba?a=1")).toBe(
      "https://batiknawilis.com",
    );
  });

  it("reads the sign-up links and the guidebook links of the input", () => {
    const bySignUp = { categories: [cabangWith({ registrationUrl: "https://satu.com/daftar" })] };
    const byCabangGuide = {
      categories: [cabangWith({ guidebookUrl: "https://dua.com/panduan" })],
    };
    const byGuide = {
      guidebooks: [{ name: "Panduan", url: "https://tiga.com/panduan", fileId: null }],
    };

    expect(websiteOfCaption("", bySignUp)).toBe("https://satu.com");
    expect(websiteOfCaption("", byCabangGuide)).toBe("https://dua.com");
    expect(websiteOfCaption("", byGuide)).toBe("https://tiga.com");
  });

  it("counts two hosts of one registrable domain as one site, with the first host", () => {
    const caption = "lomba.batiknawilis.com dan batiknawilis.com";

    expect(organiserWebsiteOf({}, caption)).toEqual({
      website: "https://lomba.batiknawilis.com",
      note: null,
    });
  });

  it("fills none and names the sites when there are two or more", () => {
    const caption = "batiknawilis.com, ajanglomba.com";

    expect(organiserWebsiteOf({}, caption)).toEqual({
      website: null,
      note: "Ada lebih dari satu situs di postingan, tidak ada yang diisi: batiknawilis.com, ajanglomba.com",
    });
  });

  it("takes no shared host, person's link, promo link or promo name", () => {
    const links = [
      "himadkv.blogspot.com",
      "bit.ly/daftar",
      "wa.link/abc123",
      "daftar.infolomba.com",
    ];

    for (const link of links) expect(organiserWebsiteOf({}, link)).toEqual(NOTHING);
  });

  it("takes no public mail host and no address with a user name part", () => {
    const captions = [
      "panitia (at) gmail.com",
      "panitia @ gmail.com",
      "https://google.com@evil.com/x",
    ];

    for (const caption of captions) {
      expect.soft(organiserWebsiteOf({}, caption), caption).toEqual(NOTHING);
    }
  });

  it("a bare name that ends like an account name is no website", () => {
    const captions = ["Follow quartal.id", "Instagram: efortion.ibm", "Klik: osirisofficial.id"];

    for (const caption of captions) {
      expect.soft(organiserWebsiteOf({}, caption), caption).toEqual(NOTHING);
    }
  });

  it("a bare address with a common ending is a website", () => {
    expect(websiteOfCaption("ou-festival.com")).toBe("https://ou-festival.com");
    expect(websiteOfCaption("pgsd.hamzanwadi.ac.id")).toBe("https://pgsd.hamzanwadi.ac.id");
  });

  it("an address with a scheme, www or a path is a website whatever its ending", () => {
    expect(websiteOfCaption("https://semarak.id")).toBe("https://semarak.id");
    expect(websiteOfCaption("www.thiga.id")).toBe("https://thiga.id");
    expect(websiteOfCaption("prismacendekia.id/opn")).toBe("https://prismacendekia.id");
  });

  it("gives nothing for a post that prints no site", () => {
    expect(organiserWebsiteOf({}, "Lomba untuk S.Kom dan M.Si")).toEqual(NOTHING);
  });
});
