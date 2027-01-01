// @vitest-environment node

import { describe, expect, it } from "vitest";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

describe("isSharedHost", () => {
  it("is true for a listed host", () => {
    expect(isSharedHost("linktr.ee")).toBe(true);
    expect(isSharedHost("forms.office.com")).toBe(true);
    expect(isSharedHost("BIT.LY.")).toBe(true);
  });

  it("a Twibbon address is shared", () => {
    expect(isSharedHost("twibbo.nz")).toBe(true);
    expect(isSharedHost("twb.nz")).toBe(true);
  });

  it("is true for a longer host that ends with a listed one at a dot", () => {
    expect(isSharedHost("himadkv.blogspot.com")).toBe(true);
  });

  it("is true for a flipbook, a file store and a form host", () => {
    expect(isSharedHost("heyzine.com")).toBe(true);
    expect(isSharedHost("kampus-my.sharepoint.com")).toBe(true);
    expect(isSharedHost("forms.cloud.microsoft")).toBe(true);
  });

  it("is true for a short link, a bio page and a hosted page", () => {
    expect(isSharedHost("qrco.de")).toBe(true);
    expect(isSharedHost("linktree.com")).toBe(true);
    expect(isSharedHost("himadkv.webflow.io")).toBe(true);
  });

  it("is true for a link page and a form service", () => {
    expect(isSharedHost("linkpop.com")).toBe(true);
    expect(isSharedHost("forms.visme.co")).toBe(true);
  });

  it.each([
    "godaddysites.com",
    "blogspot.sg",
    "surge.sh",
    "neocities.org",
    "000webhostapp.com",
    "mailchi.mp",
    "bit.do",
    "tiny.one",
    "visme.co",
    "eventpop.me",
  ])("is true for a further page, link, design or ticket host: %s", (host) => {
    expect(isSharedHost(host)).toBe(true);
  });

  it.each([
    "sociabuzz.com",
    "pin.it",
    "ko-fi.com",
    "patreon.com",
    "reddit.com",
    "tumblr.com",
    "telegra.ph",
    "lit.link",
    "contactin.bio",
    "tap.bio",
    "stan.store",
    "lnkd.in",
    "v.gd",
    "short.gy",
    "blogspot.co.id",
    "github.com",
    "quora.com",
    "kitabisa.com",
    "tix.id",
    "wix.com",
    "site123.me",
    "jimdosite.com",
    "s.lazada.co.id",
  ])("is true for a page service that many bodies share: %s", (host) => {
    expect(isSharedHost(host)).toBe(true);
  });

  it.each(["bitly.ws", "shorturl.asia", "gform.id"])(
    "is true for a short link or form host: %s",
    (host) => {
      expect(isSharedHost(host)).toBe(true);
    },
  );

  it.each(["ugm.id", "canva.link", "fillout.com", "qualtrics.com"])(
    "is true for a link, design or form host: %s",
    (host) => {
      expect(isSharedHost(host)).toBe(true);
    },
  );

  it.each([
    "snapchat.com",
    "soundcloud.com",
    "open.spotify.com",
    "behance.net",
    "vk.com",
    "lemon8-app.com",
    "himadkv.substack.com",
    "shor.by",
    "bitly.cx",
    "linkr.id",
  ])("is true for a social, audio, design or short link host: %s", (host) => {
    expect(isSharedHost(host)).toBe(true);
  });

  it("is false for a host that only looks like a listed one", () => {
    expect(isSharedHost("mybit.ly.example.com")).toBe(false);
    expect(isSharedHost("habit.ly")).toBe(false);
  });
});
