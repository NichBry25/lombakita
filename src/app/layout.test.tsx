// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }));
const environment = vi.hoisted(() => ({ appEnv: "preview" }));

// The setup file answers Indonesian for every test. These tests read the cookie for real.
vi.unmock("@/server/language/request-language");
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
}));
vi.mock("@/config/env.server", () => ({ serverEnv: environment }));
vi.mock("next/font/local", () => ({
  default: ({ variable }: { variable: string }) => ({ variable: variable.slice(2) }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: unknown }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
  signOut: vi.fn(),
}));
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

import RootLayout from "./layout";

const radioGroupCountOf = (markup: string): number => markup.split('role="radiogroup"').length - 1;

const barMarkupOf = (html: string): string =>
  html.slice(html.indexOf('class="header-actions"'), html.indexOf('id="mobile-navigation"'));

async function renderRootLayout(): Promise<string> {
  const page = await RootLayout({ children: null });
  return renderToStaticMarkup(page);
}

afterEach(() => {
  cookieStore.get.mockReset();
  environment.appEnv = "preview";
});

describe("the root layout", () => {
  it("sends the page in the language of the cookie", async () => {
    cookieStore.get.mockReturnValue({ value: "en" });

    const html = await renderRootLayout();

    expect(html).toContain('lang="en"');
  });

  it("sends the page in Indonesian without a cookie", async () => {
    cookieStore.get.mockReturnValue(undefined);

    const html = await renderRootLayout();

    expect(html).toContain('lang="id"');
  });

  it("draws no language switch in production", async () => {
    environment.appEnv = "production";

    const html = await renderRootLayout();

    expect(radioGroupCountOf(html)).toBe(0);
  });

  it("draws the language switch on a preview", async () => {
    environment.appEnv = "preview";

    const html = await renderRootLayout();

    expect(radioGroupCountOf(barMarkupOf(html))).toBe(1);
  });

  it("hands the language of the cookie to client components", async () => {
    cookieStore.get.mockReturnValue({ value: "en" });

    const html = await renderRootLayout();

    expect(barMarkupOf(html)).toContain('role="radiogroup" aria-label="Language"');
  });

  it("puts the four font variable classes on the html element", async () => {
    const html = await renderRootLayout();

    const classAttribute = /<html[^>]* class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(classAttribute.split(" ")).toEqual(
      expect.arrayContaining([
        "font-dm-sans",
        "font-dm-sans-ext",
        "font-young-serif",
        "font-young-serif-ext",
      ]),
    );
  });
});
