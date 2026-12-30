// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "./app-languages";
import { searchAlternatesOf } from "./search-addresses";

function runAsProduction() {
  vi.stubEnv("APP_ENV", "production");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the alternates of a public page in production", () => {
  it.each<{ language: AppLanguage; canonical: string }>([
    { language: "id", canonical: "/competitions" },
    { language: "en", canonical: "/en/competitions" },
  ])("names both addresses for a page drawn in $language", ({ language, canonical }) => {
    runAsProduction();

    expect(searchAlternatesOf("/competitions", language)).toStrictEqual({
      canonical,
      languages: { id: "/competitions", en: "/en/competitions", "x-default": "/competitions" },
    });
  });
});

describe("the alternates of a public page", () => {
  it.each<{ language: AppLanguage; plainPath: string; canonical: string; english: string }>([
    { language: "id", plainPath: "/", canonical: "/", english: "/en" },
    { language: "en", plainPath: "/", canonical: "/en", english: "/en" },
    {
      language: "id",
      plainPath: "/competitions",
      canonical: "/competitions",
      english: "/en/competitions",
    },
    {
      language: "en",
      plainPath: "/competitions/acme/lomba-1",
      canonical: "/en/competitions/acme/lomba-1",
      english: "/en/competitions/acme/lomba-1",
    },
    {
      language: "en",
      plainPath: "/institution/acme",
      canonical: "/en/institution/acme",
      english: "/en/institution/acme",
    },
    {
      language: "id",
      plainPath: "/syarat-ketentuan",
      canonical: "/syarat-ketentuan",
      english: "/en/syarat-ketentuan",
    },
    {
      language: "en",
      plainPath: "/kebijakan-privasi",
      canonical: "/en/kebijakan-privasi",
      english: "/en/kebijakan-privasi",
    },
  ])(
    "names both addresses of $plainPath for a page drawn in $language",
    ({ language, plainPath, canonical, english }) => {
      expect(searchAlternatesOf(plainPath, language)).toStrictEqual({
        canonical,
        languages: { id: plainPath, en: english, "x-default": plainPath },
      });
    },
  );
});

describe("the alternates of a page that is not public", () => {
  it.each<AppLanguage>(["id", "en"])(
    "names the plain address alone for a page drawn in %s",
    (language) => {
      expect(searchAlternatesOf("/saved", language)).toStrictEqual({ canonical: "/saved" });
    },
  );
});
