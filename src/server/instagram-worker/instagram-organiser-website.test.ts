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
      "batiknawilis.com/infolomba",
      "daftar.infolomba.com",
    ];

    for (const link of links) expect(organiserWebsiteOf({}, link)).toEqual(NOTHING);
  });

  it("gives nothing for a post that prints no site", () => {
    expect(organiserWebsiteOf({}, "Lomba untuk S.Kom dan M.Si")).toEqual(NOTHING);
  });
});
