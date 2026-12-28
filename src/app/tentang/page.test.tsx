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

import AboutPage, { generateMetadata } from "@/app/tentang/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { COMPANY } from "@/config/company";
import { readRequestLanguage } from "@/server/language/request-language";

// The page may state only what stays true under any platform fee rule, so a first fee rule cannot
// make it false. The guard is an exact pin of every block the page renders: a blocklist of
// phrasings lets any rewording through, so any added, removed, reworded or reordered block fails.
// The support email comes from COMPANY, as it does on the page.
const EXPECTED_PAGE_BLOCKS = [
  "Tentang Lombakita",
  "Lombakita adalah platform untuk menemukan dan mendaftar lomba di Indonesia. Penyelenggara menerbitkan lombanya di sini, dan kandidat mendaftar tanpa pindah situs.",
  "Layanan kami",
  "Untuk kandidat: jelajahi lomba menurut kategori, penyelenggara, dan tenggat, simpan yang menarik, lalu daftar langsung dari halaman lomba, sebagai individu atau tim.",
  "Untuk penyelenggara: buat institusi, terbitkan lomba, dan kelola pendaftar serta hasilnya. Lombakita tidak menilai peserta dan tidak ikut menentukan pemenang.",
  "Cara mendaftar lomba",
  "Buka halaman lomba dan baca persyaratannya.",
  "Masuk, atau buat akun.",
  'Tekan "Daftar lomba", lalu daftar sebagai individu atau buat tim.',
  "Konfirmasi pendaftaran dikirim ke email Anda.",
  "Cara menerbitkan lomba",
  "Dengan akun yang sama, tekan Buka institusi atau buka Dasbor penyelenggara, lalu buat institusi.",
  "Buat draf lomba, lengkapi detailnya, lalu tekan Terbitkan.",
  "Lomba pertama dari akun yang belum tepercaya diperiksa staf sebelum tayang. Konfirmasi email organisasi agar langsung tayang.",
  "Panduan lengkap ada di halaman Panduan.",
  "Biaya dan pembayaran",
  "Lomba bisa gratis atau memungut biaya pendaftaran. Bila memungut biaya, biaya itu ditetapkan oleh penyelenggara dan tertera di halaman lomba sebelum Anda mendaftar.",
  "Anda membayar langsung kepada penyelenggara, bukan kepada Lombakita. Saat ini pembayaran lewat transfer manual atau QRIS, dengan bukti pembayaran yang diperiksa penyelenggara. Lombakita tidak menampung, menyimpan, atau meneruskan uang pendaftaran, dan tidak memungut biaya dari peserta. Pembayaran online melalui penyedia pembayaran berlisensi sedang direncanakan.",
  "Untuk penyelenggara: saat mengaktifkan pendaftaran berbayar, penyelenggara melihat rincian biaya layanan Lombakita yang berlaku dan harus menyetujuinya.",
  "Pembatalan dan pengembalian dana",
  "Biaya pendaftaran yang sudah dibayarkan tidak dikembalikan atas permintaan peserta sendiri. Ketentuan lengkap tentang pembatalan lomba oleh penyelenggara dan pengembalian dana ada di Syarat & Ketentuan, bagian 5 sampai 7.",
  "Bantuan",
  "Pertanyaan tentang jumlah biaya, bukti pembayaran, jadwal, penilaian, dan hasil lomba dijawab oleh penyelenggara lomba yang bersangkutan.",
  `Ada pertanyaan? Hubungi kami di ${COMPANY.supportEmail}.`,
];

const BLOCK_TAGS = "h1|h2|h3|p|li";

function textOfMarkup(markup: string): string {
  return decodeQuotesAndAmpersands(markup.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function decodeQuotesAndAmpersands(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

function renderedBlocksOf(html: string): string[] {
  const blockPattern = new RegExp(`<(${BLOCK_TAGS})\\b[^>]*>(.*?)</\\1>`, "gs");
  return [...html.matchAll(blockPattern)].map(([, , inner]) => textOfMarkup(inner ?? ""));
}

// Block and container tags become spaces so adjacent blocks do not run together. Inline tags such
// as <a> are removed without a space, so a link stays inside its sentence.
function visibleTextOf(html: string): string {
  const withBlockBreaks = html.replace(
    /<\/?(?:h1|h2|h3|p|li|ol|ul|section|div|main)\b[^>]*>/g,
    " ",
  );
  return textOfMarkup(withBlockBreaks);
}

function assertPageBlocksMatchExpected(html: string): void {
  const actual = renderedBlocksOf(html);
  const unexpected = actual.filter((block) => !EXPECTED_PAGE_BLOCKS.includes(block));
  const missing = EXPECTED_PAGE_BLOCKS.filter((block) => !actual.includes(block));
  const problems = [
    ...unexpected.map((block) => `Unexpected block: "${block}"`),
    ...missing.map((block) => `Missing block: "${block}"`),
  ];
  const sameBlocksInSameOrder =
    actual.length === EXPECTED_PAGE_BLOCKS.length &&
    actual.every((block, index) => block === EXPECTED_PAGE_BLOCKS[index]);
  if (problems.length === 0 && !sameBlocksInSameOrder) {
    problems.push("Blocks differ in count or order from EXPECTED_PAGE_BLOCKS");
  }
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
}

function assertVisibleTextMatchesExpected(html: string): void {
  const actual = visibleTextOf(html);
  const expected = EXPECTED_PAGE_BLOCKS.join(" ");
  if (actual !== expected) {
    throw new Error(`Visible text differs from EXPECTED_PAGE_BLOCKS.\nActual: ${actual}`);
  }
}

function insertBefore(html: string, marker: string, insertion: string): string {
  const position = html.lastIndexOf(marker);
  expect(position).toBeGreaterThanOrEqual(0);
  return html.slice(0, position) + insertion + html.slice(position);
}

function openingTagsOf(markup: string): string[] {
  const openingTags = markup.match(/<[a-z][^>]*>/g) ?? [];
  return openingTags.map(tagOutlineOf);
}

function tagOutlineOf(openingTag: string): string {
  const tagName = openingTag.match(/^<[a-z0-9]+/)?.[0] ?? "";
  const keptAttributes = openingTag.match(/\s(?:class|id|href)="[^"]*"/g) ?? [];
  return tagName + keptAttributes.join("");
}

const html = renderToStaticMarkup(await AboutPage());

vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
const englishHtml = renderToStaticMarkup(await AboutPage());

describe("AboutPage", () => {
  it("renders exactly the expected blocks, in order", () => {
    expect(() => assertPageBlocksMatchExpected(html)).not.toThrow();
  });

  it("renders no visible text outside the expected blocks", () => {
    expect(() => assertVisibleTextMatchesExpected(html)).not.toThrow();
  });

  it("names an extra paragraph appended inside the last section", () => {
    const extraSentence = "Lombakita tidak mengenakan tarif kepada penyelenggara.";
    const withExtraParagraph = insertBefore(html, "</section>", `<p>${extraSentence}</p>`);

    expect(withExtraParagraph).not.toBe(html);
    expect(() => assertPageBlocksMatchExpected(withExtraParagraph)).toThrow(
      `Unexpected block: "${extraSentence}"`,
    );
  });

  it("fails when a block is missing", () => {
    const withoutBlock = html.replace(
      "<li>Buat draf lomba, lengkapi detailnya, lalu tekan Terbitkan.</li>",
      "",
    );

    expect(withoutBlock).not.toBe(html);
    expect(() => assertPageBlocksMatchExpected(withoutBlock)).toThrow(
      'Missing block: "Buat draf lomba, lengkapi detailnya, lalu tekan Terbitkan."',
    );
  });

  it("fails when two blocks swap places", () => {
    const first = "<li>Masuk, atau buat akun.</li>";
    const second = "<li>Konfirmasi pendaftaran dikirim ke email Anda.</li>";
    const swapped = html.replace(first, "@@").replace(second, first).replace("@@", second);

    expect(swapped).not.toBe(html);
    expect(() => assertPageBlocksMatchExpected(swapped)).toThrow("Blocks differ in count or order");
  });

  it("fails on visible text placed outside the blocks", () => {
    const extraText = "Semua lomba bebas dari pungutan.";
    const withStrayText = insertBefore(html, "</div>", extraText);

    expect(withStrayText).not.toBe(html);
    expect(() => assertPageBlocksMatchExpected(withStrayText)).not.toThrow();
    expect(() => assertVisibleTextMatchesExpected(withStrayText)).toThrow(extraText);
  });

  it("sets every ordered list in the prose-list class so its numerals show", () => {
    const openingTags = html.match(/<ol[^>]*>/g) ?? [];

    expect(openingTags.length).toBeGreaterThan(0);
    for (const tag of openingTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });

  it("links the terms from the refund paragraph", () => {
    expect(html).toContain('<a href="/syarat-ketentuan">Syarat &amp; Ketentuan</a>');
  });

  it("links the guide from the publishing steps", () => {
    expect(html).toContain('<a href="/panduan">Panduan</a>');
  });

  it("links the support email once as a mailto link and once as its text", () => {
    expect(html).toContain(`<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>`);
    expect(html.split(COMPANY.supportEmail)).toHaveLength(3);
  });

  it("lists no company identity and no mobile number", () => {
    expect(html).not.toContain("<dt>");
    expect(html).not.toContain("tel:");
    expect(html).not.toMatch(/(?:\+62|\b0)8\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}/);
    expect(html).not.toMatch(/\b\d{13}\b/);
  });

  it("declares its metadata", async () => {
    const metadata = await generateMetadata();

    expect(metadata.title).toBe("Tentang · Lombakita");
    expect(metadata.description).toBe("Apa itu Lombakita, cara mendaftar lomba, dan biayanya.");
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("/tentang");
  });
});

describe("the about page in English", () => {
  it("heads the page", () => {
    expect(englishHtml).toContain("<h1>About Lombakita</h1>");
  });

  it("heads its six sections in order", () => {
    const sectionHeadings = [...englishHtml.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(
      ([, heading]) => heading,
    );

    expect(sectionHeadings).toEqual([
      "Our service",
      "How to register for a competition",
      "How to publish a competition",
      "Fees and payment",
      "Cancellation and refunds",
      "Help",
    ]);
  });

  it("links the guide by its English name", () => {
    expect(englishHtml).toContain('<a href="/en/panduan">Guide</a>');
  });

  it("links the terms at their English address", () => {
    expect(englishHtml).toContain('<a href="/en/syarat-ketentuan">Terms &amp; Conditions</a>');
  });

  it("has the elements, classes, ids and link targets of the Indonesian page", () => {
    const withEnglishPages = html.replace(
      /href="(\/(?:panduan|syarat-ketentuan)[^"]*)"/g,
      'href="/en$1"',
    );

    expect(openingTagsOf(englishHtml)).toEqual(openingTagsOf(withEnglishPages));
  });
});

describe("the about page's addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage, appEnv: string) => {
    vi.stubEnv("APP_ENV", appEnv);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = { id: "/tentang", en: "/en/tentang", "x-default": "/tentang" };

  it("names its English address as canonical in English, with all three languages", async () => {
    const metadata = await metadataIn("en", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/en/tentang", languages });
    expect(metadata.openGraph?.url).toBe("/en/tentang");
    expect(metadata.title).toBe("About · Lombakita");
    expect(metadata.description).toBe(
      "What Lombakita is, how to register for a competition and what it costs.",
    );
    expect(metadata.openGraph).toMatchObject({
      title: "About · Lombakita",
      description: "What Lombakita is, how to register for a competition and what it costs.",
    });
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    const metadata = await metadataIn("id", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: "/tentang", languages });
    expect(metadata.openGraph?.url).toBe("/tentang");
  });

  it("names its plain address alone with English closed", async () => {
    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: "/tentang" });
    expect(metadata.openGraph?.url).toBe("/tentang");
  });
});
