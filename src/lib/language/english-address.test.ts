// @vitest-environment node

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addressInLanguage,
  hasRepeatedEnglishPrefix,
  isEnglishAddress,
  isPublicFamilyAddress,
  NON_PUBLIC_FIRST_PARTS,
  PUBLIC_FAMILY_FIRST_PARTS,
  PUBLIC_PAGES_WITHOUT_ENGLISH,
  toEnglishAddress,
  toPlainAddress,
} from "./english-address";

describe("isEnglishAddress", () => {
  it.each(["/en", "/en/", "/en/competitions"])("is true for %s", (path) => {
    expect(isEnglishAddress(path)).toBe(true);
  });

  it.each(["/", "/competitions", "/english", "/budi/en"])("is false for %s", (path) => {
    expect(isEnglishAddress(path)).toBe(false);
  });
});

describe("hasRepeatedEnglishPrefix", () => {
  it.each(["/en/en", "/en/en/competitions", "/en/en/en/competitions"])("is true for %s", (path) => {
    expect(hasRepeatedEnglishPrefix(path)).toBe(true);
  });

  it.each(["/en", "/en/", "/en/competitions", "/en/english", "/competitions/en/en"])(
    "is false for %s",
    (path) => {
      expect(hasRepeatedEnglishPrefix(path)).toBe(false);
    },
  );
});

describe("toPlainAddress", () => {
  it.each([
    ["/en", "/"],
    ["/en/", "/"],
    ["/en/competitions/acme/lomba-1", "/competitions/acme/lomba-1"],
    ["/en/en/competitions", "/competitions"],
    ["/en//evil.com", "//evil.com"],
    ["/competitions", "/competitions"],
    ["/english", "/english"],
  ])("answers %s with %s", (path, plainPath) => {
    expect(toPlainAddress(path)).toBe(plainPath);
  });
});

describe("toEnglishAddress", () => {
  it.each([
    ["/", "/en"],
    ["/competitions", "/en/competitions"],
    ["/institution/acme", "/en/institution/acme"],
  ])("answers %s with %s", (plainPath, englishPath) => {
    expect(toEnglishAddress(plainPath)).toBe(englishPath);
  });
});

describe("isPublicFamilyAddress", () => {
  it.each([
    "/",
    "/competitions",
    "/competitions/acme/lomba-1",
    "/competitions/acme/lomba-1/ulasan",
    "/institution/acme",
    "/budi",
    "/panduan",
    "/tentang",
    "/kontak",
    "/tambah-lomba",
  ])("is true for %s", (path) => {
    expect(isPublicFamilyAddress(path)).toBe(true);
  });

  it.each([
    "/institution",
    "/institution/create",
    "/institution/acme/competitions",
    "/institution/acme/competitions/123",
    "/competitions/acme",
    "/competitions/acme/lomba-1/registration",
    "/competitions/acme/lomba-1/ulasan/1",
    "/panduan/lain",
    "/budi/lain",
    "/syarat-ketentuan",
    "/kebijakan-privasi",
    "/admin",
    "/admin/moderation",
    "/api",
    "/auth/login",
    "/candidate-dashboard",
    "/dev",
    "/finance",
    "/inbox",
    "/klaim",
    "/profile",
    "/recruiter-dashboard",
    "/repost",
    "/saved",
    "/suspended",
    "/competitions/",
    "//competitions",
    "/competitions//lomba-1",
  ])("is false for %s", (path) => {
    expect(isPublicFamilyAddress(path)).toBe(false);
  });

  it("is true for the plain form of /en alone", () => {
    expect(isPublicFamilyAddress(toPlainAddress("/en"))).toBe(true);
  });
});

describe("addressInLanguage", () => {
  it.each([
    ["id", "/competitions", "/competitions"],
    ["id", "/competitions/acme/lomba-1?page=2", "/competitions/acme/lomba-1?page=2"],
    ["en", "/", "/en"],
    ["en", "/?q=robot", "/en?q=robot"],
    ["en", "/competitions", "/en/competitions"],
    ["en", "/competitions?q=robot&page=2", "/en/competitions?q=robot&page=2"],
    ["en", "/panduan#pedoman", "/en/panduan#pedoman"],
    ["en", "/competitions/acme/lomba-1", "/en/competitions/acme/lomba-1"],
    [
      "en",
      "/competitions/acme/lomba-1/ulasan?page=2",
      "/en/competitions/acme/lomba-1/ulasan?page=2",
    ],
    ["en", "/institution/acme?tampilan=publik", "/en/institution/acme?tampilan=publik"],
    ["en", "/budi", "/en/budi"],
    ["en", "/tambah-lomba", "/en/tambah-lomba"],
    ["en", "/competitions/acme/lomba-1/registration", "/competitions/acme/lomba-1/registration"],
    ["en", "/syarat-ketentuan", "/syarat-ketentuan"],
    ["en", "/kebijakan-privasi", "/kebijakan-privasi"],
    ["en", "/auth/login?callbackUrl=%2Fcompetitions", "/auth/login?callbackUrl=%2Fcompetitions"],
    ["en", "/candidate-dashboard", "/candidate-dashboard"],
    ["en", "/institution/acme/competitions", "/institution/acme/competitions"],
    ["en", "/institution/create", "/institution/create"],
    ["en", "/en/competitions", "/en/competitions"],
    ["en", "https://example.com/competitions", "https://example.com/competitions"],
    ["en", "//example.com", "//example.com"],
    ["en", "#bagian", "#bagian"],
    ["en", "mailto:halo@example.com", "mailto:halo@example.com"],
  ] as const)("in %s answers %s with %s", (language, address, answer) => {
    expect(addressInLanguage(language, address)).toBe(answer);
  });
});

describe("the top-level folders of src/app", () => {
  // groupedFolders holds the folders of a route group, and is empty for any other folder.
  type AppFolder = { name: string; groupedFolders: AppFolder[] };

  const isRouteGroup = (name: string) => name.startsWith("(");

  const readFolders = (path: string): AppFolder[] =>
    readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => ({
        name,
        groupedFolders: isRouteGroup(name) ? readFolders(join(path, name)) : [],
      }));

  const isClassified = (name: string) =>
    name === "[username]" ||
    PUBLIC_FAMILY_FIRST_PARTS.includes(name) ||
    NON_PUBLIC_FIRST_PARTS.includes(name) ||
    PUBLIC_PAGES_WITHOUT_ENGLISH.includes(name);

  // A route group adds no part to an address: a page at its own root is the home page, which is of
  // a public family, and each folder inside it is a top-level one.
  const unclassifiedNamesIn = (folders: AppFolder[]): string[] =>
    folders.flatMap(({ name, groupedFolders }) => {
      if (isRouteGroup(name)) return unclassifiedNamesIn(groupedFolders);
      return isClassified(name) ? [] : [name];
    });

  it("are each a public family, a part that is not public or a page without English", () => {
    const folders = readFolders(join(process.cwd(), "src/app"));

    expect(folders.map((folder) => folder.name)).toContain("competitions");
    expect(unclassifiedNamesIn(folders)).toEqual([]);
  });

  it("fail the rule for an unclassified folder inside a route group", () => {
    const groupedFolders = [
      { name: "tentang", groupedFolders: [] },
      { name: "lomba-baru", groupedFolders: [] },
    ];

    expect(unclassifiedNamesIn([{ name: "(umum)", groupedFolders }])).toEqual(["lomba-baru"]);
  });
});
