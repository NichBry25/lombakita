// @vitest-environment node

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { FeaturedCarousel } from "./featured-carousel";

// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

// With no featured competition the one link left is the link to the competition list.
const listAddressIn = (language: AppLanguage): string | undefined => {
  const html = renderToStaticMarkup(
    <LanguageProvider language={language}>
      <FeaturedCarousel items={[]} />
    </LanguageProvider>,
  );
  return html.match(/<a\b[^>]*href="([^"]*)"/)?.[1];
};

describe("the link of the featured carousel to the competition list", () => {
  it("leads to the English address in English", () => {
    expect(listAddressIn("en")).toBe("/en/competitions");
  });

  it("leads to the plain address in Indonesian", () => {
    expect(listAddressIn("id")).toBe("/competitions");
  });
});
