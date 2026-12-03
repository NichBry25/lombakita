// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AddCompetitionPage, { metadata } from "./page";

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

const renderPage = () => renderToStaticMarkup(<AddCompetitionPage />);

const anchorsOf = (html: string): string[] => html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];

describe("the add competition page", () => {
  it("is titled and headed as the choice", () => {
    const html = renderPage();

    expect(metadata.title).toBe("Tambah lomba · Lombakita");
    expect(html).toContain("<h1");
    expect(html).toContain("Mau menambahkan lomba?");
  });

  it("holds both choices, each an h2 with its line", () => {
    const html = renderPage();

    expect(html).toMatch(/<h2[^>]*>Kelola di Lombakita<\/h2>/);
    expect(html).toContain("Pendaftaran, tim dan pembayaran berjalan di Lombakita.");
    expect(html).toMatch(/<h2[^>]*>Hanya tampilkan di Lombakita<\/h2>/);
    expect(html).toContain(
      "Kamu bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.",
    );
  });

  it("sends the first choice to the host dashboard and the second to the repost form", () => {
    const anchors = anchorsOf(renderPage());

    const manageLink = anchors.find((anchor) => anchor.includes("Kelola di Lombakita"));
    const showcaseLink = anchors.find((anchor) => anchor.includes("Hanya tampilkan di Lombakita"));
    expect(manageLink).toContain('href="/recruiter-dashboard"');
    expect(showcaseLink).toContain('href="/repost/baru"');
  });
});
