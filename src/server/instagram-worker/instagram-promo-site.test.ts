// @vitest-environment node

import { expect, it } from "vitest";
import {
  hostOfLink,
  isPromoSite,
  isPromoWebsite,
} from "@/server/instagram-worker/instagram-promo-site";

it.each([
  "infolomba.com",
  "www.infolomba.id",
  "https://daftar.infolomba.com",
  "linktr.ee/infolomba",
  "info_beasiswa.web.id",
])("is a site of a promo account: %s", (link) => {
  expect(isPromoSite(link)).toBe(true);
});

it.each(["infolombaku.com", "lomba.batiknawilis.com", "bukan tautan"])(
  "is no site of a promo account: %s",
  (link) => {
    expect(isPromoSite(link)).toBe(false);
  },
);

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

it("gives the host in lower case without www and without a final dot", () => {
  expect(hostOfLink("WWW.BatikNawilis.com./lomba")).toBe("batiknawilis.com");
  expect(hostOfLink("bukan tautan")).toBeNull();
});
