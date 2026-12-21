// @vitest-environment node

import { describe, expect, it } from "vitest";
import { containsMatchKey, toMatchKey } from "@/server/instagram-worker/instagram-match-key";

describe("toMatchKey", () => {
  it("keeps letters and digits and turns every other run into one space", () => {
    expect(toMatchKey('  Lomba Cipta Puisi "Jaga Indonesia"  ')).toBe(
      "lomba cipta puisi jaga indonesia",
    );
    expect(toMatchKey("LKTI, Nasional! 2027")).toBe("lkti nasional 2027");
    expect(toMatchKey("Écrire 2027")).toBe("écrire 2027");
    expect(toMatchKey("OLIMNAS 2026")).not.toBe(toMatchKey("OLIMNAS 2027"));
  });
});

describe("containsMatchKey", () => {
  it("finds a key only as whole words", () => {
    expect(containsMatchKey("pendaftaran lkti nasional 2027 dibuka", "lkti nasional 2027")).toBe(
      true,
    );
    expect(containsMatchKey("lkti nasional 20270", "lkti nasional 2027")).toBe(false);
    expect(containsMatchKey("lkti nasional 2027", "")).toBe(false);
    expect(containsMatchKey("", "")).toBe(false);
  });
});
