// @vitest-environment node

import { expect, it } from "vitest";
import {
  holdsPromoName,
  hostOfLink,
  isPromoWebsite,
  namesPromoAccount,
} from "@/server/instagram-worker/instagram-promo-site";

it.each([
  "https://linktr.ee/infolomba",
  "https://www.reddit.com/r/infolomba",
  "https://halamanlink.id/u/infolomba",
  "https://halamanlink.id/?u=infolomba",
  "https://halamanlink.id/#infolomba",
  "https://halamanlink.id/info%6Comba",
  "https://facebook.com/groups/infolomba",
  "patreon.com/c/infolomba",
  "https://halamanlink.id/infolomba&igsh=1",
  "https://halamanlink.id/infolomba;x",
  "https://halamanlink.id/infolomba.html",
  "https://halamanlink.id/infolomba.HTM",
  "https://halamanlink.id/infolomba.php",
  "https://halamanlink.id/a%2Finfolomba",
  "https://halamanlink.id/#/infolomba",
  "https://halamanlink.id/?next=/infolomba",
  "https://l.instagram.com/?u=https%3A%2F%2Flinktr.ee%2Finfolomba",
  "https://www.google.com/url?q=https://linktr.ee/infolomba",
  "https://halamanlink.id/\uFF49nfolomba",
  "https://halamanlink.id/info\u200Blomba",
  "https://halamanlink.id/info%E2%80%8Blomba",
])("holds a promo name: %s", (link) => {
  expect(holdsPromoName(link)).toBe(true);
});

it.each(["https://halamanlink.id/infolomba", "https://infolomba.com/a", "linktr.ee/infolomba"])(
  "names a promo account: %s",
  (link) => {
    expect(namesPromoAccount(link)).toBe(true);
  },
);

it.each([
  "https://himadkv.ac.id/lomba/infolomba-2026",
  "https://halamanlink.id/?infolomba=1",
  "https://halamanlink.id/%E0%A4%A",
  "bukan tautan",
  "wa.me/6281234567890?text=info%20lomba",
  "wa.me/6281234567890?text=info+lomba",
])("holds no promo name: %s", (link) => {
  expect(holdsPromoName(link)).toBe(false);
});

it("reads a link of 8,800 characters of marks and file endings in under 100 ms", () => {
  const link = `https://halamanlink.id/${";a.html=".repeat(1100)}`;
  const startedAt = performance.now();

  holdsPromoName(link);

  expect(performance.now() - startedAt).toBeLessThan(100);
});

it("reads a link of 8,800 characters for a promo name in under 100 ms", () => {
  const link = `https://halamanlink.id/${"a%6C/".repeat(880)}?${"u=b&".repeat(1100)}`;
  const startedAt = performance.now();

  holdsPromoName(link);

  expect(performance.now() - startedAt).toBeLessThan(100);
});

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
