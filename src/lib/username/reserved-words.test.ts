// @vitest-environment node

import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_LANGUAGES } from "@/lib/language/app-languages";
import { RESERVED_WORDS } from "@/lib/username/reserved-words";
import { parseUsername } from "@/server/user-profile/profile-core";

// CCR-20 / B8 mandated minimum — the reserved list must always cover every one
// of these system route segments.
const CCR20_MINIMUM = [
  "auth",
  "profile",
  "settings",
  "candidate-dashboard",
  "recruiter-dashboard",
  "institution",
  "notifications",
  "certificates",
  "competitions",
  "compete",
  "hackathons",
  "scholarships",
  "workshops",
  "conferences",
  "faq",
  "about",
  "terms",
  "privacy",
  "refund-policy",
  "admin",
  "api",
  "static",
];

const APP_DIRECTORY = path.join(process.cwd(), "src/app");

// A name that starts with one of these cannot be typed as a username or an institution address.
const UNCLAIMABLE_FOLDER_PREFIXES = ["(", "[", "."];

function holdsPageOrRoute(folder: string): boolean {
  const entries = readdirSync(folder, { recursive: true, encoding: "utf8" });
  return entries.some((entry) => ["page.tsx", "route.ts"].includes(path.basename(entry)));
}

function readTopLevelAddresses(): string[] {
  const entries = readdirSync(APP_DIRECTORY, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !UNCLAIMABLE_FOLDER_PREFIXES.some((prefix) => name.startsWith(prefix)))
    .filter((name) => holdsPageOrRoute(path.join(APP_DIRECTORY, name)));
}

describe("RESERVED_WORDS", () => {
  it("covers every CCR-20 / B8 mandated word", () => {
    for (const word of CCR20_MINIMUM) {
      expect(RESERVED_WORDS).toContain(word);
    }
  });

  it("reserves every top-level address that has a page or a route", () => {
    const addresses = readTopLevelAddresses();
    expect(addresses).toEqual(expect.arrayContaining(["inbox", "competitions"]));

    const unreserved = addresses.filter((address) => !RESERVED_WORDS.includes(address));
    expect(unreserved).toEqual([]);
  });

  it("reserves every language code of the site", () => {
    for (const language of APP_LANGUAGES) {
      expect(RESERVED_WORDS).toContain(language);
    }
  });

  it("reserves the guide route segment", () => {
    expect(RESERVED_WORDS).toContain("panduan");
  });

  it.each(["info_lomba", "info-lomba", "pembaca_instagram"])("refuses %s as a username", (word) => {
    expect(RESERVED_WORDS).toContain(word);
    expect(() => parseUsername(word)).toThrowError(
      expect.objectContaining({ code: "profile_username_reserved" }),
    );
  });

  it("is entirely lowercase", () => {
    for (const word of RESERVED_WORDS) {
      expect(word).toBe(word.toLowerCase());
    }
  });

  it("contains no duplicate entries", () => {
    expect(new Set(RESERVED_WORDS).size).toBe(RESERVED_WORDS.length);
  });
});
