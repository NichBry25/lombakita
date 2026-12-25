// @vitest-environment node

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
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

describe("the top-level folders of src/app", () => {
  const folderNames = readdirSync(join(process.cwd(), "src/app"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  const isClassified = (name: string) =>
    name === "[username]" ||
    name.startsWith("(") ||
    PUBLIC_FAMILY_FIRST_PARTS.includes(name) ||
    NON_PUBLIC_FIRST_PARTS.includes(name) ||
    PUBLIC_PAGES_WITHOUT_ENGLISH.includes(name);

  it("are each a public family, a part that is not public, a page without English or a group", () => {
    expect(folderNames).toContain("competitions");
    expect(folderNames.filter((name) => !isClassified(name))).toEqual([]);
  });
});
