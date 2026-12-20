import { describe, expect, it } from "vitest";
import { cabangNameMatchesTitle } from "@/lib/reposts/repost-cabang-name";

describe("cabangNameMatchesTitle", () => {
  it("matches a cabang name that is the lomba title apart from spaces and case, and nothing more", () => {
    expect(cabangNameMatchesTitle("  lomba  esai NASIONAL ", "Lomba Esai Nasional")).toBe(true);
    expect(cabangNameMatchesTitle("", "")).toBe(true);
    expect(cabangNameMatchesTitle("Esai Pelajar", "Lomba Esai Nasional")).toBe(false);
    expect(cabangNameMatchesTitle("Lomba Esai", "Lomba Esai Nasional")).toBe(false);
  });
});
