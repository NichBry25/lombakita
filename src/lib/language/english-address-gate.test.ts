// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { areEnglishAddressesOpen } from "./english-address-gate";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("areEnglishAddressesOpen", () => {
  it.each(["local", "dev", "test", "preview", "staging"])("is open for %s", (name) => {
    vi.stubEnv("APP_ENV", name);

    expect(areEnglishAddressesOpen()).toBe(true);
  });

  it.each(["production", "prod"])("is closed for %s", (name) => {
    vi.stubEnv("APP_ENV", name);

    expect(areEnglishAddressesOpen()).toBe(false);
  });

  it("reads NEXT_PUBLIC_APP_ENV when APP_ENV is absent", () => {
    vi.stubEnv("APP_ENV", undefined);
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "production");

    expect(areEnglishAddressesOpen()).toBe(false);
  });

  it("puts APP_ENV ahead of NEXT_PUBLIC_APP_ENV", () => {
    vi.stubEnv("APP_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "production");

    expect(areEnglishAddressesOpen()).toBe(true);
  });

  it("reads the variables on each call", () => {
    vi.stubEnv("APP_ENV", "production");
    expect(areEnglishAddressesOpen()).toBe(false);

    vi.stubEnv("APP_ENV", "preview");
    expect(areEnglishAddressesOpen()).toBe(true);
  });
});
