// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }));

// The setup file answers Indonesian for every test. These tests read the cookie for real.
vi.unmock("@/server/language/request-language");
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => new Headers()),
}));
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

// The follower and the sender draw nothing of their own, so a mark stands in to show where the
// layout draws each.
vi.mock("@/components/language/page-language-follower", () => ({
  PageLanguageFollower: () => <span data-page-language-follower />,
}));
vi.mock("@/components/language/account-language-sender", () => ({
  AccountLanguageSender: () => <span data-account-language-sender />,
}));

import RootLayout, { generateMetadata } from "./layout";

const radioGroupCountOf = (markup: string): number => markup.split('role="radiogroup"').length - 1;

const barMarkupOf = (html: string): string =>
  html.slice(html.indexOf('class="header-actions"'), html.indexOf('id="mobile-navigation"'));

async function renderRootLayout(): Promise<string> {
  const page = await RootLayout({ children: null });
  return renderToStaticMarkup(page);
}

beforeEach(() => {
  vi.stubEnv("APP_ENV", "preview");
});

afterEach(() => {
  cookieStore.get.mockReset();
  vi.unstubAllEnvs();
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
    vi.stubEnv("APP_ENV", "production");

    const html = await renderRootLayout();

    expect(radioGroupCountOf(html)).toBe(0);
  });

  it("draws the language switch on a preview", async () => {
    vi.stubEnv("APP_ENV", "preview");

    const html = await renderRootLayout();

    expect(radioGroupCountOf(barMarkupOf(html))).toBe(1);
  });

  it("draws the follower of the page language with the switch", async () => {
    vi.stubEnv("APP_ENV", "preview");

    const html = await renderRootLayout();

    expect(html).toContain("data-page-language-follower");
  });

  it("draws no follower of the page language in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    const html = await renderRootLayout();

    expect(html).not.toContain("data-page-language-follower");
  });

  it("draws the sender of an unsent language with the switch", async () => {
    vi.stubEnv("APP_ENV", "preview");

    const html = await renderRootLayout();

    expect(html).toContain("data-account-language-sender");
  });

  it("draws no sender of an unsent language in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    const html = await renderRootLayout();

    expect(html).not.toContain("data-account-language-sender");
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

describe("the site description", () => {
  it("is in English for a reader in English", async () => {
    cookieStore.get.mockReturnValue({ value: "en" });

    const metadata = await generateMetadata();

    expect(metadata.description).toBe(
      "Find competitions, scholarships and internships in Indonesia. Open to school students, university students, new graduates and professionals.",
    );
  });

  it("is in Indonesian without a cookie", async () => {
    cookieStore.get.mockReturnValue(undefined);

    const metadata = await generateMetadata();

    expect(metadata.description).toBe(
      "Temukan lomba, beasiswa, dan magang di Indonesia. Terbuka untuk pelajar, mahasiswa, lulusan baru, dan profesional.",
    );
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
