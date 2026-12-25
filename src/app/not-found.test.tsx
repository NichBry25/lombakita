// @vitest-environment node

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui", () => ({
  ButtonLink: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  Icon: () => null,
}));

import NotFoundPage, { generateMetadata } from "./not-found";
import { readRequestLanguage } from "@/server/language/request-language";

describe("the not-found page", () => {
  it("gives the not-found page the same tab title as a missing profile", async () => {
    expect((await generateMetadata()).title).toBe("Halaman tidak ditemukan · Lombakita");
  });
});

describe("the unknown address page in English", () => {
  it("words its heading and its button in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await NotFoundPage());

    expect(html).toContain("<h1>Page not found</h1>");
    expect(html).toContain(">Explore competitions<");
  });

  it("titles its tab in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const metadata = await generateMetadata();

    expect(metadata).toStrictEqual({ title: "Page not found · Lombakita" });
  });

  it("links the competition list at its English address", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await NotFoundPage());

    expect(html).toContain('<a href="/en/competitions">Explore competitions</a>');
  });
});
