// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { rememberListingAddress } from "../../listing-address";
import { BackToListingLink } from "./back-to-listing-link";

vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

const arrowAddressIn = (language: AppLanguage): string | null => {
  render(
    <LanguageProvider language={language}>
      <BackToListingLink />
    </LanguageProvider>,
  );
  return screen.getByRole("link").getAttribute("href");
};

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe("the back arrow of a competition page", () => {
  it("opens the remembered listing at its English address in English", () => {
    rememberListingAddress("/competitions?q=robot");

    expect(arrowAddressIn("en")).toBe("/en/competitions?q=robot");
  });

  it("opens the English listing in English when nothing is remembered", () => {
    expect(arrowAddressIn("en")).toBe("/en/competitions");
  });

  it("opens the remembered listing at its plain address in Indonesian", () => {
    rememberListingAddress("/competitions?q=robot");

    expect(arrowAddressIn("id")).toBe("/competitions?q=robot");
  });

  it("opens the plain listing in Indonesian when nothing is remembered", () => {
    expect(arrowAddressIn("id")).toBe("/competitions");
  });
});
