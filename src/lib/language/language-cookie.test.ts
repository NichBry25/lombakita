import { describe, expect, it } from "vitest";
import { appLanguageOf } from "./language-cookie";

describe("appLanguageOf", () => {
  it("keeps id and en", () => {
    expect(appLanguageOf("id")).toBe("id");
    expect(appLanguageOf("en")).toBe("en");
  });

  it("reads anything else as Indonesian", () => {
    expect(appLanguageOf("fr")).toBe("id");
    expect(appLanguageOf("EN")).toBe("id");
    expect(appLanguageOf("")).toBe("id");
    expect(appLanguageOf(undefined)).toBe("id");
  });
});
