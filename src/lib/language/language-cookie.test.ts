import { describe, expect, it } from "vitest";
import {
  appLanguageOf,
  knownAppLanguageOf,
  languageCookieTextOf,
  languageNamedInCookies,
} from "./language-cookie";

describe("languageCookieTextOf", () => {
  it("writes the whole cookie", () => {
    expect(languageCookieTextOf("en")).toBe(
      "lombakita-language=en; path=/; max-age=31536000; SameSite=Lax",
    );
  });
});

describe("knownAppLanguageOf", () => {
  it("keeps id and en", () => {
    expect(knownAppLanguageOf("id")).toBe("id");
    expect(knownAppLanguageOf("en")).toBe("en");
  });

  it("answers nothing for a missing or unknown value", () => {
    expect(knownAppLanguageOf("fr")).toBeUndefined();
    expect(knownAppLanguageOf("")).toBeUndefined();
    expect(knownAppLanguageOf(null)).toBeUndefined();
    expect(knownAppLanguageOf(undefined)).toBeUndefined();
  });
});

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

describe("languageNamedInCookies", () => {
  it("finds the language cookie among the others", () => {
    expect(languageNamedInCookies("lombakita-language=en")).toBe("en");
    expect(languageNamedInCookies("tema=gelap; lombakita-language=id; a=1")).toBe("id");
  });

  it("answers nothing when the cookie is absent or names no known language", () => {
    expect(languageNamedInCookies("")).toBeUndefined();
    expect(languageNamedInCookies("lombakita-language=fr")).toBeUndefined();
    expect(languageNamedInCookies("x-lombakita-language=en")).toBeUndefined();
  });
});
