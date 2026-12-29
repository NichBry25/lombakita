// @vitest-environment node

import { expect, it } from "vitest";
import { hostOfLink, isPromoWebsite } from "@/server/instagram-worker/instagram-promo-site";

it.each(["infolomba.com", "https://daftar.infolomba.com", "linktr.ee/infolomba"])(
  "is the website of a promo account: %s",
  (website) => {
    expect(isPromoWebsite(website)).toBe(true);
  },
);

it.each(["https://himadkv.ac.id/infolomba", "linktr.ee/himadkv", "bukan tautan"])(
  "is no website of a promo account: %s",
  (website) => {
    expect(isPromoWebsite(website)).toBe(false);
  },
);

it.each(["https://biolinky.co/infolomba", "bento.me/infolomba", "t.me/s/infolomba"])(
  "reads a promo account's page on a shared host as its site: %s",
  (website) => {
    expect(isPromoWebsite(website)).toBe(true);
  },
);

it("gives the host in lower case without www and without a final dot", () => {
  expect(hostOfLink("WWW.BatikNawilis.com./lomba")).toBe("batiknawilis.com");
  expect(hostOfLink("bukan tautan")).toBeNull();
});
