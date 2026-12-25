// @vitest-environment node

import { describe, expect, it } from "vitest";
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

describe("RESERVED_WORDS", () => {
  it("covers every CCR-20 / B8 mandated word", () => {
    for (const word of CCR20_MINIMUM) {
      expect(RESERVED_WORDS).toContain(word);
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

  it.each(["en", "id", "inbox", "finance", "suspended", "dev"])("reserves %s", (word) => {
    expect(RESERVED_WORDS).toContain(word);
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
