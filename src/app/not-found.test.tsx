// @vitest-environment node

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui", () => ({
  ButtonLink: ({ children }: { children: ReactNode }) => children,
  Icon: () => null,
}));

import NotFoundPage, { metadata } from "./not-found";
import { readRequestLanguage } from "@/server/language/request-language";

describe("the not-found page", () => {
  it("gives the not-found page the same tab title as a missing profile", () => {
    expect(metadata.title).toBe("Halaman tidak ditemukan · Lombakita");
  });
});

describe("the unknown address page in English", () => {
  it("words its heading and its button in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await NotFoundPage());

    expect(html).toContain("<h1>Page not found</h1>");
    expect(html).toContain(">Explore competitions<");
  });
});
