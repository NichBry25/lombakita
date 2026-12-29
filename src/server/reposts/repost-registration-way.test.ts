// @vitest-environment node

import { describe, expect, it } from "vitest";
import { organiserHandleOf } from "@/server/instagram-worker/instagram-promo-accounts";
import {
  readRegistrationWays,
  registrationLinkOf,
  type RegistrationLinkSources,
} from "@/server/reposts/repost-registration-way";

const PRINTED_LINK = "https://lomba.example/daftar";
const SOURCE_POST = "https://www.instagram.com/p/contoh/";
const PROFILE = "https://www.instagram.com/himpunanuji";

const NOTHING_PRINTED: RegistrationLinkSources = {
  printedLink: null,
  sourcePostUrl: SOURCE_POST,
  organiserHandle: "himpunanuji",
};

const linkOf = (ways: string, sources: Partial<RegistrationLinkSources> = {}): string | null =>
  registrationLinkOf(readRegistrationWays(ways), { ...NOTHING_PRINTED, ...sources });

describe("readRegistrationWays", () => {
  it("reads the ways in their order and keeps the number of a whatsapp way", () => {
    expect(readRegistrationWays(" This_Post ; whatsapp 0812-3456-7890 ;email")).toEqual([
      { kind: "this_post", number: "" },
      { kind: "whatsapp", number: "0812-3456-7890" },
      { kind: "email", number: "" },
    ]);
  });

  it("the ways follow the hierarchy, whatever the order of the answer", () => {
    const answered = [
      "not_stated",
      "other",
      "email",
      "guidebook",
      "whatsapp 0812-1111-1111",
      "organiser_profile",
      "organiser_post",
      "this_post",
      "whatsapp 0812-2222-2222",
      "qr_code",
      "printed_link",
    ].join(";");

    const ways = readRegistrationWays(answered);

    expect(ways.map(({ kind, number }) => `${kind} ${number}`.trim())).toEqual([
      "printed_link",
      "qr_code",
      "this_post",
      "organiser_post",
      "organiser_profile",
      "whatsapp 0812-1111-1111",
      "whatsapp 0812-2222-2222",
      "guidebook",
      "email",
      "other",
      "not_stated",
    ]);
    expect(linkOf("whatsapp 0812-3456-7890;organiser_profile;this_post")).toBe(SOURCE_POST);
  });

  it("drops a word that is no way, and reads anything but a text as no way", () => {
    expect(readRegistrationWays("carrier_pigeon;;guidebook;")).toEqual([
      { kind: "guidebook", number: "" },
    ]);
    expect(readRegistrationWays(undefined)).toEqual([]);
    expect(readRegistrationWays(5)).toEqual([]);
  });
});

describe("registrationLinkOf", () => {
  it.each<[string, string | null]>([
    ["printed_link", null],
    ["this_post", SOURCE_POST],
    ["organiser_post", PROFILE],
    ["organiser_profile", PROFILE],
    ["whatsapp 0812-3456-7890", "https://wa.me/6281234567890"],
    ["qr_code", null],
    ["guidebook", null],
    ["email", null],
    ["other", null],
    ["not_stated", null],
  ])("gives %s its link when no source prints one", (way, link) => {
    expect(linkOf(way)).toBe(link);
  });

  it.each([
    "qr_code",
    "this_post",
    "organiser_post",
    "organiser_profile",
    "whatsapp 0812-3456-7890",
    "guidebook",
    "email",
    "other",
    "not_stated",
  ])("lets a printed link win over %s", (way) => {
    expect(linkOf(way, { printedLink: PRINTED_LINK })).toBe(PRINTED_LINK);
  });

  it("takes the first way that has a link", () => {
    expect(linkOf("email;organiser_profile;this_post")).toBe(SOURCE_POST);
    expect(linkOf("this_post;organiser_profile")).toBe(SOURCE_POST);
    expect(linkOf("this_post;organiser_profile", { sourcePostUrl: null })).toBe(PROFILE);
  });

  it("gives no profile link when the organiser handle is a promo account", () => {
    const organiserHandle = organiserHandleOf({ organizer_instagram_handle: "@infolomba" });

    expect(linkOf("organiser_profile", { organiserHandle })).toBeNull();
  });

  it("gives no chat link for a number that is no phone number", () => {
    expect(linkOf("whatsapp 123")).toBeNull();
    expect(linkOf("whatsapp admin")).toBeNull();
    expect(linkOf("whatsapp")).toBeNull();
  });
});
