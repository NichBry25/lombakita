// @vitest-environment node

import { expect, it } from "vitest";
import {
  holdsAtSignOutsidePath,
  holdsPromoName,
  hostOfLink,
  isPromoWebsite,
  leadsToPromoAccount,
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
  "https://l.instagram.com/?u=https%3A%2F%2Finfolomba.id%2Fdaftar",
  "https://www.google.com/url?q=https://infolomba.id/daftar",
  "https://halamanlink.id/?infolomba",
  "https://halamanlink.id/?infolomba=1",
  "https://halamanlink.id/infolomba|x",
  "https://halamanlink.id/infolomba:1",
  "https://halamanlink.id/infolomba*",
  "https://halamanlink.id/infolomba~a",
  "https://halamanlink.id/infolomba+a",
  "https://halamanlink.id/infolomba%20",
  "https://linktr.ee/infolomba:daftar",
  "linktr.ee/infolomba(IG)",
  "https://linktr.ee/@infolomba",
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
  "https://halamanlink.id/%E0%A4%A",
  "bukan tautan",
  "wa.me/6281234567890?text=info%20lomba",
  "wa.me/6281234567890?text=info+lomba",
  "https://wa.me/6281234567890?text=info%20lomba",
  "https://himadkv.ac.id/info.lomba-esai",
  "https://lombaesai.com/info-lomba",
  "https://mail.google.com/mail/?to=info@lomba.example.com",
  "https://himadkv.ac.id/daftar?email=info%40beasiswa.example.ac.id",
])("holds no promo name: %s", (link) => {
  expect(holdsPromoName(link)).toBe(false);
});

it("reads a link of 8,800 characters of marks and file endings in under 100 ms", () => {
  const link = `https://halamanlink.id/${";a.html=".repeat(1100)}`;
  const startedAt = performance.now();

  holdsPromoName(link);

  expect(performance.now() - startedAt).toBeLessThan(100);
});

it.each(["ke-", "ke-|", "a.b:", "a(*~+)", "a&"])(
  "reads 8,800 characters of a path and of a query in under 100 ms: %s",
  (unit) => {
    const words = unit.repeat(Math.ceil(8_800 / unit.length));
    const startedAt = performance.now();

    holdsPromoName(`https://halamanlink.id/${words}`);
    holdsPromoName(`https://halamanlink.id/?${words}`);

    expect(performance.now() - startedAt).toBeLessThan(100);
  },
);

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

const ORGANISER_PAGES_ON_A_SITE_BUILDER = [
  "https://himadkv.vercel.app/infolomba",
  "https://himadkv.wordpress.com/infolomba",
  "https://himadkv.blogspot.com/infolomba/daftar",
  "https://himadkv.vercel.app/user/infolomba",
  "https://himadkv.github.io/infolomba",
  "https://himadkv.my.canva.site/infolomba",
  "https://himadkv.carrd.co/infolomba",
];

it.each(ORGANISER_PAGES_ON_A_SITE_BUILDER)(
  "judges only the host of a name on a site builder: %s",
  (link) => {
    expect(isPromoWebsite(link)).toBe(false);
    expect(leadsToPromoAccount(link)).toBe(false);
    expect(leadsToPromoAccount(`https://example.id/?u=${encodeURIComponent(link)}`)).toBe(false);
    expect(namesPromoAccount(link)).toBe(true);
  },
);

it.each([
  "https://infolomba.vercel.app",
  "https://infolomba.wordpress.com/daftar",
  "https://wordpress.com/infolomba",
  "https://vercel.app/infolomba",
  "https://www.vercel.app/user/infolomba",
  "https://linktr.ee/infolomba",
  "https://m.facebook.com/infolomba",
  "https://id.linkedin.com/company/infolomba",
])("still finds the promo account in a builder's host or on a shared host: %s", (link) => {
  expect(leadsToPromoAccount(link)).toBe(true);
});

const BUILDERS_THAT_GIVE_EACH_CUSTOMER_A_HOST = [
  "godaddysites.com",
  "blogspot.sg",
  "surge.sh",
  "neocities.org",
  "000webhostapp.com",
  "visme.co",
];

it.each(BUILDERS_THAT_GIVE_EACH_CUSTOMER_A_HOST)(
  "judges only the host of a customer of %s",
  (builder) => {
    expect(isPromoWebsite(`himti.${builder}/infolomba`)).toBe(false);
    expect(isPromoWebsite(`infolomba.${builder}`)).toBe(true);
    expect(leadsToPromoAccount(`https://himti.${builder}/infolomba`)).toBe(false);
    expect(leadsToPromoAccount(`https://infolomba.${builder}`)).toBe(true);
  },
);

it.each(["https://my.visme.co/infolomba", "https://forms.visme.co/infolomba"])(
  "reads a shared page of visme.co as a page of no customer: %s",
  (link) => {
    expect(isPromoWebsite(link)).toBe(true);
    expect(leadsToPromoAccount(link)).toBe(true);
  },
);

it.each(["a.", "a-", "a/", "a.vercel.app/"])(
  "judges a site builder link of 2,048 characters in under 100 ms: %s",
  (unit) => {
    const words = unit.repeat(Math.ceil(2_048 / unit.length)).slice(0, 2_000);
    const startedAt = performance.now();

    leadsToPromoAccount(`https://himadkv.vercel.app/${words}`);
    leadsToPromoAccount(`https://${words}.vercel.app/infolomba`);
    leadsToPromoAccount(`https://example.id/?u=himadkv.vercel.app/infolomba/${words}`);

    expect(performance.now() - startedAt).toBeLessThan(100);
  },
);

it.each([
  "panitia@example.com",
  "mailto:panitia@example.com",
  "@himadkv",
  "https://lombaesai.com/daftar?email=a@example.com",
])("holds an @ outside its path: %s", (link) => {
  expect(holdsAtSignOutsidePath(link)).toBe(true);
});

it.each(["https://lombaesai.com/@himadkv/daftar", "lombaesai.com/daftar", "bukan tautan"])(
  "holds no @ outside its path: %s",
  (link) => {
    expect(holdsAtSignOutsidePath(link)).toBe(false);
  },
);

it.each([
  "https://l.instagram.com/?u=https%3A%2F%2Finstagram.com%2Finfolomba",
  "https://l.instagram.com/?u=instagram.com/infolomba",
  "https://instagram.com/_u/infolomba",
  "https://www.instagram.com/_U/infolomba",
  "https://instagram.com/stories/infolomba/123",
  "https://facebook.com/groups/infolomba",
  "https://m.facebook.com/groups/infolomba",
  "https://www.google.com/url?q=https://infolomba.id",
  "https://example.id/?u=https://infolomba.id",
  "https://example.id/?u=Infolomba.Id",
  "https://example.id/?u=lomba_mahasiswa.com",
  "https://example.id/?u=info_beasiswa.id",
  "https://example.id/?u=instagram.com/_u/infolomba",
  "https://example.id/?u=instagram.com/_u/lomba_mahasiswa",
  "https://example.id/?u=https://facebook.com/groups/infolomba",
  "https://example.id/?u=https://user@infolomba.id",
  "https://example.id/?u=https://a@b:c@infolomba.id/daftar",
  "https://example.id/?u=https%253A%252F%252Finfolomba.id",
  "https://example.id/?u=infolomba.id",
  "https://example.id/?url=infolomba.id",
  "https://example.id/?q=infolomba.id",
  "https://example.id/?link=infolomba.id",
  "https://example.id/?to=infolomba.id",
  "https://example.id/?target=infolomba.id",
  "https://example.id/?dest=infolomba.id",
  "https://example.id/?destination=infolomba.id",
  "https://example.id/?redirect=infolomba.id",
  "https://example.id/?redirect_url=infolomba.id",
  "https://example.id/?redirect_uri=infolomba.id",
  "https://example.id/?next=infolomba.id",
  "https://example.id/?u=https%3A%2F%2Fexample.org%2F%3Fnext%3Dinfolomba.id",
  "https://linkedin.com/company/infolomba",
  "https://youtube.com/user/infolomba",
  "https://facebook.com/pg/infolomba",
  "https://facebook.com/pages/infolomba/123",
  "https://facebook.com/people/infolomba/1000",
  "https://snapchat.com/add/infolomba",
])("leads to a promo account: %s", (link) => {
  expect(leadsToPromoAccount(link)).toBe(true);
});

const LINKS_THAT_ONLY_MENTION_A_PROMO_SITE = [
  "https://himadkv.ac.id/daftar?utm_source=infolomba.id",
  "https://forms.gle/abc?ref=infolomba.id",
  "https://himadkv.ac.id/files/Info_Lomba.zip",
  "https://himadkv.ac.id/partner/infolomba.id",
  "https://wa.me/6281234567890?text=infolomba.id",
  "https://wa.me/6281234567890?text=Halo%2C%20saya%20dari%20infolomba.id",
  "https://himadkv.ac.id/#info dari infolomba.id",
];

it.each([
  ...LINKS_THAT_ONLY_MENTION_A_PROMO_SITE,
  "https://example.id/https%253A%252F%252Finfolomba.id",
  "https://example.id/?u=info%20dari%20infolomba.id",
  "https://example.id/?u=panitia@infolomba.test",
  "https://example.id/?u=info_beasiswa",
  "https://example.id/?U=infolomba.id",
  "https://example.id/?u=a.id%3Fu%3Db.id%253Fu%253Dc.id%25253Fu%25253Dinfolomba.id",
])("does not lead to a promo account that it only mentions: %s", (link) => {
  expect(leadsToPromoAccount(link)).toBe(false);
});

it.each(LINKS_THAT_ONLY_MENTION_A_PROMO_SITE)("names the promo account it mentions: %s", (link) => {
  expect(namesPromoAccount(link)).toBe(true);
});

it.each([
  "https://linkedin.com/company/himadkv",
  "https://facebook.com/pages/himadkv/123",
  "https://himadkv.ac.id/company/infolomba",
  "https://wa.me/6281234567890?text=Halo%20dari%20himadkv.ac.id",
])("leads to no promo account on a page of another account: %s", (link) => {
  expect(leadsToPromoAccount(link)).toBe(false);
});

it.each([
  "https://himadkv.ac.id/infolomba",
  "https://example.id/daftar?ref=infolomba",
  "https://himadkv.ac.id/groups/infolomba",
  "https://himadkv.ac.id/_u/infolomba",
  "https://instagram.com/p/infolomba",
  "https://example.id/?u=https://panitia@himadkv.ac.id/infolomba",
])("does not lead to a promo account: %s", (link) => {
  expect(leadsToPromoAccount(link)).toBe(false);
});

it.each(["a.", "a-", "a_", "a/", "//", "//a@", "@", "%25", "a.id/", "&u=a.id", "?u=a.id/"])(
  "searches a link of 2,048 characters for a promo site inside it in under 100 ms: %s",
  (unit) => {
    const words = unit.repeat(Math.ceil(2_048 / unit.length)).slice(0, 2_000);
    const startedAt = performance.now();

    namesPromoAccount(`https://halamanlink.id/${words}`);
    namesPromoAccount(`https://halamanlink.id/?u=${words}b`);
    leadsToPromoAccount(`https://halamanlink.id/?u=${words}b`);
    leadsToPromoAccount(`https://halamanlink.id/?u=a.id/?${words}`);

    expect(performance.now() - startedAt).toBeLessThan(100);
  },
);

it("gives the host in lower case without www and without a final dot", () => {
  expect(hostOfLink("WWW.BatikNawilis.com./lomba")).toBe("batiknawilis.com");
  expect(hostOfLink("bukan tautan")).toBeNull();
});

it.each([
  "weebly.com",
  "blogspot.co.id",
  "mystrikingly.com",
  "jimdosite.com",
  "site123.me",
  "gitbook.io",
  "softr.app",
  "substack.com",
  "tumblr.com",
  "canva.site",
])("judges a customer's host on %s by its name, not by its path", (builder) => {
  expect(isPromoWebsite(`https://himadkv.${builder}/infolomba`)).toBe(false);
  expect(isPromoWebsite(`https://infolomba.${builder}/poster`)).toBe(true);
});

it.each(["my.canva.site", "at.tumblr.com", "m.tumblr.com", "open.substack.com", "app.gitbook.io"])(
  "takes %s as a whole host for no site of its own",
  (host) => {
    expect(isPromoWebsite(`https://${host}/infolomba`)).toBe(true);
    expect(isPromoWebsite(`https://himadkv.${host}/infolomba`)).toBe(false);
  },
);

it("takes an address on translate.goog for no site of its own", () => {
  expect(isPromoWebsite("https://himadkv.translate.goog/infolomba")).toBe(true);
  expect(isPromoWebsite("https://himadkv.translate.goog/poster")).toBe(false);
});
