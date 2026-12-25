// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }));

// The setup file answers Indonesian for every test. This file tests the real read.
vi.unmock("./request-language");
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
}));

import { readRequestLanguage } from "./request-language";

afterEach(() => {
  cookieStore.get.mockReset();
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
