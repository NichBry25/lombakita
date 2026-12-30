// @vitest-environment node
//
// The language the browser of a sign-in is given. The account read is replaced.

import { afterEach, describe, expect, it, vi } from "vitest";

const { readAccountLanguageMock, reportUnexpectedErrorMock } = vi.hoisted(() => ({
  readAccountLanguageMock: vi.fn(),
  reportUnexpectedErrorMock: vi.fn(),
}));

vi.mock("@/server/accounts/account-language-service", () => ({
  readAccountLanguage: readAccountLanguageMock,
}));
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: reportUnexpectedErrorMock,
}));

import { readSavedLanguageForBrowser } from "@/server/auth/sign-in-language";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("the saved language for the browser", () => {
  it.each(["en", "id"])("is %s for an account that holds it", async (saved) => {
    readAccountLanguageMock.mockResolvedValue(saved);

    await expect(readSavedLanguageForBrowser("user_1")).resolves.toBe(saved);

    expect(readAccountLanguageMock.mock.calls).toEqual([["user_1"]]);
    expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
  });

  it("is the account's language in production", async () => {
    vi.stubEnv("APP_ENV", "production");
    readAccountLanguageMock.mockResolvedValue("en");

    await expect(readSavedLanguageForBrowser("user_1")).resolves.toBe("en");

    expect(readAccountLanguageMock.mock.calls).toEqual([["user_1"]]);
  });

  it("is none for an account that does not exist", async () => {
    readAccountLanguageMock.mockResolvedValue(undefined);

    await expect(readSavedLanguageForBrowser("user_1")).resolves.toBeUndefined();

    expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
  });

  it("is none after a failed read, which is reported", async () => {
    const failure = new Error("read failed");
    readAccountLanguageMock.mockRejectedValue(failure);

    await expect(readSavedLanguageForBrowser("user_1")).resolves.toBeUndefined();

    expect(reportUnexpectedErrorMock.mock.calls).toEqual([["sign-in language", failure]]);
  });
});
