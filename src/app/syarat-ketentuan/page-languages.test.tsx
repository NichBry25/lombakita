// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Render a real <a> so renderToStaticMarkup can assert href attributes without a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import TermsPage, { generateMetadata } from "@/app/syarat-ketentuan/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { toPlainAddress } from "@/lib/language/english-address";
import { readRequestLanguage } from "@/server/language/request-language";

const renderIn = async (language: AppLanguage): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  return renderToStaticMarkup(await TermsPage());
};

const anchorsOf = (markup: string): string[] =>
  [...markup.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id ?? "");

const hrefsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a [^>]*?href="([^"]*)"/g)].map(([, href]) => href ?? "");

const countOf = (markup: string, pattern: RegExp): number => (markup.match(pattern) ?? []).length;

// The hero, the contents and then each numbered section.
const partsOf = (markup: string): string[] => markup.split(/(?=<section |<nav )/).slice(1);

const shapeOf = (part: string) => ({
  paragraphs: countOf(part, /<p[ >]/g),
  listItems: countOf(part, /<li[ >]/g),
  linkTargets: hrefsOf(part).map(toPlainAddress),
});

const numbersOf = (part: string): string[] => {
  // A character reference such as &#x27; holds digits that the reader does not see.
  const text = part.replace(/<[^>]+>|&#?\w+;/g, " ");
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).sort();
};

const headingsOf = (markup: string): string[] =>
  [...markup.matchAll(/class="section-title">([^<]*)<\/h2>/g)]
    .map(([, heading]) => heading ?? "")
    .slice(1)
    .map((heading) => heading.replace(/^\d+\. /, ""));

const contentsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a href="#[^"]+">([^<]*)<\/a>/g)].map(([, entry]) => entry ?? "");

const indonesian = await renderIn("id");
const english = await renderIn("en");

describe("the terms in both languages", () => {
  it("have the same anchors in the same order", () => {
    expect(anchorsOf(english)).toEqual(anchorsOf(indonesian));
    expect(anchorsOf(english)).toHaveLength(17);
  });

  it("have the same sections, each with the same paragraphs, list items and links", () => {
    expect(partsOf(english).map(shapeOf)).toEqual(partsOf(indonesian).map(shapeOf));
    expect(partsOf(english)).toHaveLength(18);
  });

  it("state the same numbers in the same section", () => {
    expect(partsOf(english).map(numbersOf)).toEqual(partsOf(indonesian).map(numbersOf));
  });

  it.each([
    ["id", indonesian],
    ["en", english],
  ])("copy each heading into the contents in %s", (_, markup) => {
    expect(contentsOf(markup)).toEqual(headingsOf(markup));
  });

  it.each([
    ["id", indonesian, ["/kebijakan-privasi", "/panduan#pedoman", "/kontak"]],
    ["en", english, ["/en/kebijakan-privasi", "/en/panduan#pedoman", "/en/kontak"]],
  ])("link the other pages in %s", (_, markup, pageAddresses) => {
    const linkedPages = hrefsOf(markup).filter((href) => href.startsWith("/"));

    expect(linkedPages).toEqual(pageAddresses);
  });

  it.each([
    [
      "id",
      indonesian,
      "Lomba institusi itu yang masih berjalan ikut dibekukan dan tetap beku sampai staf mencabut pembekuannya satu per satu, juga setelah institusi dipulihkan.",
      "Target ini tidak berlaku untuk lomba yang dibekukan karena institusinya ditangguhkan.",
    ],
    [
      "en",
      english,
      "Competitions of that institution that are still running are frozen too and stay frozen until staff lift each freeze, also after the institution is restored.",
      "This target does not apply to a competition that is frozen because its institution is suspended.",
    ],
  ])("say what a suspension does in %s", (_, markup, frozenSentence, targetSentence) => {
    expect(markup).toContain(frozenSentence);
    expect(markup).toContain(targetSentence);
  });

  it("state the version and the effective date in English", () => {
    expect(english).toContain("<span>Version 2.14</span>");
    expect(english).toContain("<span>In effect since 16 December 2026</span>");
  });
});

describe("the terms' addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage, appEnv: string) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = {
    id: "/syarat-ketentuan",
    en: "/en/syarat-ketentuan",
    "x-default": "/syarat-ketentuan",
  };

  it.each([
    [
      "id",
      "/syarat-ketentuan",
      "Syarat & Ketentuan · Lombakita",
      "Ketentuan penggunaan Lombakita: siapa yang dapat mendaftar, bagaimana biaya pendaftaran bekerja, dan apa yang menjadi tanggung jawab penyelenggara lomba.",
    ],
    [
      "en",
      "/en/syarat-ketentuan",
      "Terms & Conditions · Lombakita",
      "The terms for using Lombakita: who can sign up, how registration fees work and what competition organizers are responsible for.",
    ],
  ] as const)("names the page in %s", async (language, canonical, title, description) => {
    const metadata = await metadataIn(language, "preview");

    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates).toStrictEqual({ canonical, languages });
    expect(metadata.openGraph).toMatchObject({ title, description, url: canonical });
  });

  it("names its plain address alone with English closed", async () => {
    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: "/syarat-ketentuan" });
    expect(metadata.openGraph?.url).toBe("/syarat-ketentuan");
  });
});
