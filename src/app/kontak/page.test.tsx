// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Render a real <a> so renderToStaticMarkup can assert href attributes without a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import ContactPage, { generateMetadata } from "@/app/kontak/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { COMPANY } from "@/config/company";
import { readRequestLanguage } from "@/server/language/request-language";

// The support email is the one fact this page states, and it is read from the single source of
// truth. This pins the RENDERED page, not the module — a future page rewrite that stops reading
// COMPANY would fail here even if the module itself stayed correct.
describe("ContactPage", () => {
  it("names the support email, once, as a mailto link in the opening sentence", async () => {
    const html = renderToStaticMarkup(await ContactPage());

    expect(html).toContain(
      `Gunakan email <a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a> untuk pertanyaan, keluhan, atau sengketa terkait layanan.`,
    );
    expect(html.split(COMPANY.supportEmail)).toHaveLength(3);
    expect(html).not.toContain("Kontak tim Lombakita");
    expect(html).toContain(">Kembali</span>");
  });

  // The page names no company name, address, telephone number or registration number: no row for
  // them, and no mobile-number or 13-digit shape left anywhere in the markup.
  it("renders no company identity row and no mobile number", async () => {
    const html = renderToStaticMarkup(await ContactPage());

    expect(html).not.toContain("<dt>Nama badan usaha</dt>");
    expect(html).not.toContain("<dt>Alamat terdaftar</dt>");
    expect(html).not.toContain("<dt>Telepon</dt>");
    expect(html).not.toContain("<dt>NIB</dt>");
    expect(html).not.toContain("tel:");
    expect(html).not.toMatch(/(?:\+62|\b0)8\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}/);
    expect(html).not.toMatch(/\b\d{13}\b/);
  });

  // The page shows an email row only, so the description search engines display names the email
  // and no telephone. The Open Graph description is the same string, not a second copy to drift.
  it("describes the email the page shows and no telephone", async () => {
    const metadata = await generateMetadata();

    expect(metadata.description).toBe(
      "Cara menghubungi tim Lombakita melalui email dukungan untuk pertanyaan, keluhan, atau sengketa terkait layanan.",
    );
    expect(metadata.description).not.toMatch(/telepon/i);
    expect(metadata.openGraph?.description).toBe(metadata.description);
  });

  it("names no PT prefix or Perseroan/Perorangan suffix on the entity name", async () => {
    const html = renderToStaticMarkup(await ContactPage());

    expect(html).not.toMatch(/\bPT\s+KARYA/i);
    expect(html).not.toMatch(/Perseroan|Perorangan/i);
  });

  // NPWP is deliberately omitted from COMPANY and must never surface here, by literal or by
  // shape: the legacy 15-digit format is written NN.NNN.NNN.N-NNN.NNN wherever a company's NPWP
  // is quoted, so a check on the word alone would miss a value pasted in without its label.
  it("never renders an NPWP, by name or by shape", async () => {
    const html = renderToStaticMarkup(await ContactPage());

    expect(html).not.toMatch(/npwp/i);
    expect(html).not.toMatch(/\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}/);
  });
});

describe("the contact page in English", () => {
  it("reads its heading, section, button and email link in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await ContactPage());

    expect(html).toContain("<h1>Contact</h1>");
    expect(html).toContain('<h2 class="section-title">What competition organizers handle</h2>');
    expect(html).toContain(">Back</span>");
    expect(html).toContain(`<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>`);
  });

  it("leads home at the English address", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await ContactPage());

    const backAddress = html.match(/<a\b[^>]*href="(\/[^"]*)"/)?.[1];
    expect(backAddress).toBe("/en");
  });
});

describe("the contact page's addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage, appEnv: string) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = { id: "/kontak", en: "/en/kontak", "x-default": "/kontak" };

  it("names its English address as canonical in English, with all three languages", async () => {
    const metadata = await metadataIn("en", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/en/kontak", languages });
    expect(metadata.openGraph?.url).toBe("/en/kontak");
    expect(metadata.title).toBe("Contact · Lombakita");
    expect(metadata.description).toBe(
      "How to reach the Lombakita team by support email for questions, complaints or disputes about the service.",
    );
    expect(metadata.openGraph).toMatchObject({
      title: "Contact · Lombakita",
      description:
        "How to reach the Lombakita team by support email for questions, complaints or disputes about the service.",
    });
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    const metadata = await metadataIn("id", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/kontak", languages });
    expect(metadata.openGraph?.url).toBe("/kontak");
  });

  it("names its plain address alone with English closed", async () => {
    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: "/kontak" });
    expect(metadata.openGraph?.url).toBe("/kontak");
  });
});
