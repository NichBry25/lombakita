// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }));
const requestHeaders = vi.hoisted(() => ({ get: vi.fn() }));

// The setup file answers Indonesian for every test. This file tests the real read.
vi.unmock("./request-language");
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => requestHeaders),
}));

import { readRequestLanguage } from "./request-language";

function bringMark(mark: string) {
  requestHeaders.get.mockImplementation((name: string) =>
    name === "x-lombakita-language" ? mark : null,
  );
}

beforeEach(() => {
  vi.stubEnv("APP_ENV", "preview");
});

afterEach(() => {
  cookieStore.get.mockReset();
  requestHeaders.get.mockReset();
  vi.unstubAllEnvs();
});

describe("readRequestLanguage", () => {
  it("answers en for a cookie en", async () => {
    cookieStore.get.mockReturnValue({ value: "en" });

    await expect(readRequestLanguage()).resolves.toBe("en");

    expect(cookieStore.get).toHaveBeenCalledWith("lombakita-language");
  });

  it("answers id without a cookie", async () => {
    cookieStore.get.mockReturnValue(undefined);

    await expect(readRequestLanguage()).resolves.toBe("id");

    expect(cookieStore.get).toHaveBeenCalledWith("lombakita-language");
  });

  it("answers id for a cookie outside the list", async () => {
    cookieStore.get.mockReturnValue({ value: "fr" });

    await expect(readRequestLanguage()).resolves.toBe("id");

    expect(cookieStore.get).toHaveBeenCalledWith("lombakita-language");
  });
});

describe("readRequestLanguage with English closed", () => {
  it("answers id for a cookie en", async () => {
    vi.stubEnv("APP_ENV", "production");
    cookieStore.get.mockReturnValue({ value: "en" });

    await expect(readRequestLanguage()).resolves.toBe("id");
  });
});

describe("readRequestLanguage with a mark", () => {
  it("answers en for the mark en without a cookie", async () => {
    bringMark("en");
    cookieStore.get.mockReturnValue(undefined);

    await expect(readRequestLanguage()).resolves.toBe("en");
  });

  it("answers id for the mark id with the cookie en", async () => {
    bringMark("id");
    cookieStore.get.mockReturnValue({ value: "en" });

    await expect(readRequestLanguage()).resolves.toBe("id");
  });

  it("answers en for an unknown mark with the cookie en", async () => {
    bringMark("fr");
    cookieStore.get.mockReturnValue({ value: "en" });

    await expect(readRequestLanguage()).resolves.toBe("en");
  });

  it("answers en for no mark with the cookie en", async () => {
    requestHeaders.get.mockReturnValue(null);
    cookieStore.get.mockReturnValue({ value: "en" });

    await expect(readRequestLanguage()).resolves.toBe("en");
  });
});
