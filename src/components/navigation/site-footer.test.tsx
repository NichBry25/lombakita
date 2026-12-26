// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const linkStatus = vi.hoisted(() => ({ pending: false }));

// Render a real <a> so renderToStaticMarkup can assert href attributes without a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => linkStatus,
  };
});

import { SiteFooter } from "@/components/navigation/site-footer";
import { COMPANY } from "@/config/company";

// The footer is on every page. This pins the RENDERED footer against COMPANY: a rewrite that stops
// reading the module fails here even if the module itself stays correct.
describe("SiteFooter", () => {
  it("renders the support email as a mailto link, once", () => {
    const html = renderToStaticMarkup(<SiteFooter language="id" />);

    expect(html).toContain(`href="mailto:${COMPANY.supportEmail}"`);
    expect(html).toContain(`>${COMPANY.supportEmail}</a>`);
    expect(html.split(COMPANY.supportEmail)).toHaveLength(3);
  });

  it("shows no company name, address, telephone number or registration number", () => {
    const html = renderToStaticMarkup(<SiteFooter language="id" />);

    expect(html).not.toContain("tel:");
    expect(html).not.toMatch(/(?:\+62|\b0)8\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}/);
    expect(html).not.toMatch(/\b\d{13}\b/);
    expect(html).not.toMatch(/Jl\./);
    expect(html).not.toContain("footer-legal-entity");
  });

  it("names its links in a heading and reads the grid down the first column, then the second", () => {
    const html = renderToStaticMarkup(<SiteFooter language="id" />);
    const linkOrder = [
      'href="/tentang"',
      'href="/panduan"',
      'href="/kontak"',
      'href="/syarat-ketentuan"',
      'href="/kebijakan-privasi"',
    ].map((marker) => html.indexOf(marker));

    expect(html).toContain('<h2 id="footer-info-heading">Informasi</h2>');
    expect(html).toContain('aria-labelledby="footer-info-heading"');
    expect(html).toMatch(/<a href="\/tentang"[^>]*>Tentang/);
    expect(linkOrder).toEqual([...linkOrder].sort((first, second) => first - second));
    expect(linkOrder.every((position) => position > -1)).toBe(true);
  });

  it("writes the browser note as one sentence without a dash", () => {
    const html = renderToStaticMarkup(<SiteFooter language="id" />);
    const finePrint = html.match(/<p class="footer-fine-print">(.*?)<\/p>/)?.[1];

    expect(finePrint).toBe(
      "Tampilan terbaik di Chrome 117+, Edge 117+, Firefox 121+, dan Safari 17.5+. Versi yang lebih lama tetap bisa dipakai, hanya sebagian detail tampilan yang berbeda.",
    );
    expect(finePrint).not.toContain("—");
  });
});

describe("the footer in English", () => {
  it("names its heading, its five links and the browsers in English", () => {
    const html = renderToStaticMarkup(<SiteFooter language="en" />);
    const linkTextOf = (path: string) =>
      html.match(new RegExp(`<a href="${path}"[^>]*>([^<]*)`))?.[1];
    const finePrint = html.match(/<p class="footer-fine-print">([^<]*)<\/p>/)?.[1];

    expect(html).toContain('<h2 id="footer-info-heading">Information</h2>');
    expect(linkTextOf("/en/tentang")).toBe("About");
    expect(linkTextOf("/en/panduan")).toBe("Guide");
    expect(linkTextOf("/en/kontak")).toBe("Contact");
    expect(linkTextOf("/syarat-ketentuan")).toBe("Terms &amp; Conditions");
    expect(linkTextOf("/kebijakan-privasi")).toBe("Privacy Policy");
    expect(finePrint).toMatch(/^Best viewed in Chrome.*only some visual details differ\.$/);
  });

  it("links the pages that have English at their English addresses and the legal pages at their plain ones", () => {
    const html = renderToStaticMarkup(<SiteFooter language="en" />);

    const pagePaths = [...html.matchAll(/<a href="(\/[^"]*)"/g)].map(([, path]) => path);

    expect(pagePaths).toEqual([
      "/en/tentang",
      "/en/panduan",
      "/en/kontak",
      "/syarat-ketentuan",
      "/kebijakan-privasi",
    ]);
  });
});

describe("SiteFooter waiting signal", () => {
  const informationPaths = [
    "/tentang",
    "/panduan",
    "/kontak",
    "/syarat-ketentuan",
    "/kebijakan-privasi",
  ];
  const insideOfLink = (html: string, path: string) =>
    html.match(new RegExp(`<a href="${path}"[^>]*>(.*?)</a>`))?.[1];

  afterEach(() => {
    linkStatus.pending = false;
  });

  it("shows a spinner in an information link while its page loads", () => {
    linkStatus.pending = true;

    const html = renderToStaticMarkup(<SiteFooter language="id" />);

    for (const path of informationPaths) {
      expect(insideOfLink(html, path), path).toContain('class="spinner"');
    }
  });

  it("shows no spinner in a link that is not loading", () => {
    const html = renderToStaticMarkup(<SiteFooter language="id" />);

    expect(html).not.toContain("spinner");
  });
});
