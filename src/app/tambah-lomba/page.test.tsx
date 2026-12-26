// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readRequestLanguage } from "@/server/language/request-language";
import AddCompetitionPage, { generateMetadata } from "./page";

const mocks = vi.hoisted(() => ({ getCurrentSession: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.getCurrentSession }));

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

const renderPage = async (role: string | null = null) => {
  mocks.getCurrentSession.mockResolvedValue(role === null ? null : { user: { id: "u1", role } });
  return renderToStaticMarkup(await AddCompetitionPage());
};

const anchorsOf = (html: string): string[] => html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];

describe("the add competition page", () => {
  it("is titled and headed as the choice", async () => {
    const html = await renderPage();

    expect((await generateMetadata()).title).toBe("Tambah lomba · Lombakita");
    expect(html).toContain("<h1");
    expect(html).toContain("Mau menambahkan lomba?");
  });

  it("holds both choices, each an h2 with its line", async () => {
    const html = await renderPage();

    expect(html).toMatch(/<h2[^>]*>Buat dan Kelola<\/h2>/);
    expect(html).toContain("Pendaftaran, tim dan pembayaran berjalan di Lombakita.");
    expect(html).toMatch(/<h2[^>]*>Repost<\/h2>/);
    expect(html).toContain(
      "Anda bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.",
    );
  });

  it("leads back to Jelajahi from its header", async () => {
    const backLink = anchorsOf(await renderPage()).find((anchor) =>
      anchor.includes('aria-label="Kembali ke Jelajahi"'),
    );

    expect(backLink).toContain('href="/competitions"');
  });

  it("makes each whole panel one link: Buat dan Kelola to the host dashboard, Repost to the repost form", async () => {
    const anchors = anchorsOf(await renderPage());

    expect(anchors).toHaveLength(4);
    const manageLink = anchors.find((anchor) => anchor.includes(">Buat dan Kelola</h2>"));
    const showcaseLink = anchors.find((anchor) => anchor.includes(">Repost</h2>"));
    expect(manageLink).toContain('href="/recruiter-dashboard"');
    expect(manageLink).toContain("Pendaftaran, tim dan pembayaran berjalan di Lombakita.");
    expect(showcaseLink).toContain('href="/repost/baru"');
    expect(showcaseLink).toContain("Pendaftaran tetap di situs penyelenggara.");
  });

  it.each([null, "candidate", "recruiter"])(
    "links one's own reposts under the Repost panel and before Buat dan Kelola for the account %s",
    async (role) => {
      const html = await renderPage(role);

      const ownReposts = anchorsOf(html).find((anchor) => anchor.includes("Lihat repost saya"));
      expect(ownReposts).toContain('href="/repost"');
      expect(html.indexOf(">Repost</h2>")).toBeLessThan(html.indexOf("Lihat repost saya"));
      expect(html.indexOf("Lihat repost saya")).toBeLessThan(html.indexOf(">Buat dan Kelola</h2>"));
    },
  );

  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"])(
    "shows a %s account the Repost panel alone",
    async (role) => {
      const html = await renderPage(role);

      expect(html).toMatch(/<h2[^>]*>Repost<\/h2>/);
      expect(html).not.toContain(">Buat dan Kelola</h2>");
      expect(html).not.toContain('href="/recruiter-dashboard"');
      expect(html).not.toContain("Lihat repost saya");
    },
  );
});

describe("the add page in English", () => {
  it("reads its title, both panels and the own reposts link in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = (await renderPage()).replace(/&#x27;/g, "'");

    expect(html).toContain("<h1>Want to add a competition?</h1>");
    expect(html).toMatch(/<h2[^>]*>Repost<\/h2>/);
    expect(html).toContain(
      "You share competition info from elsewhere. Registration stays on the organizer's site.",
    );
    expect(html).toMatch(/<h2[^>]*>Create and manage<\/h2>/);
    expect(html).toContain("Registration, teams and payment run on Lombakita.");
    const ownReposts = anchorsOf(html).find((anchor) => anchor.includes("See my reposts"));
    expect(ownReposts).toContain('href="/repost"');
  });

  it("titles its tab in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const metadata = await generateMetadata();

    expect(metadata).toStrictEqual({ title: "Add a competition · Lombakita" });
  });

  it("leads back to the competition list at its English address", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = await renderPage();

    expect(anchorsOf(html)[0]).toContain('href="/en/competitions"');
  });
});
