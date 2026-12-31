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

import TermsPage, { generateMetadata } from "@/app/syarat-ketentuan/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { toPlainAddress } from "@/lib/language/english-address";
import { readRequestLanguage } from "@/server/language/request-language";

const renderIn = async (language: AppLanguage): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  return renderToStaticMarkup(await TermsPage());
};

const anchorsOf = (markup: string): string[] =>
  [...markup.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id ?? "");

const hrefsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a [^>]*?href="([^"]*)"/g)].map(([, href]) => href ?? "");

const countOf = (markup: string, pattern: RegExp): number => (markup.match(pattern) ?? []).length;

// The hero, the contents and then each numbered section.
const partsOf = (markup: string): string[] => markup.split(/(?=<section |<nav )/).slice(1);

const shapeOf = (part: string) => ({
  paragraphs: countOf(part, /<p[ >]/g),
  listItems: countOf(part, /<li[ >]/g),
  linkTargets: hrefsOf(part).map(toPlainAddress),
});

const numbersOf = (part: string): string[] => {
  // A character reference such as &#x27; holds digits that the reader does not see.
  const text = part.replace(/<[^>]+>|&#?\w+;/g, " ");
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).sort();
};

const headingsOf = (markup: string): string[] =>
  [...markup.matchAll(/class="section-title">([^<]*)<\/h2>/g)]
    .map(([, heading]) => heading ?? "")
    .slice(1)
    .map((heading) => heading.replace(/^\d+\. /, ""));

const contentsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a href="#[^"]+">([^<]*)<\/a>/g)].map(([, entry]) => entry ?? "");

const indonesian = await renderIn("id");
const english = await renderIn("en");

describe("the terms in both languages", () => {
  it("have the same anchors in the same order", () => {
    expect(anchorsOf(english)).toEqual(anchorsOf(indonesian));
    expect(anchorsOf(english)).toHaveLength(17);
  });

  it("have the same sections, each with the same paragraphs, list items and links", () => {
    expect(partsOf(english).map(shapeOf)).toEqual(partsOf(indonesian).map(shapeOf));
    expect(partsOf(english)).toHaveLength(18);
  });

  it("state the same numbers in the same section", () => {
    expect(partsOf(english).map(numbersOf)).toEqual(partsOf(indonesian).map(numbersOf));
  });

  it.each([
    ["id", indonesian],
    ["en", english],
  ])("copy each heading into the contents in %s", (_, markup) => {
    expect(contentsOf(markup)).toEqual(headingsOf(markup));
  });

  it.each([
    ["id", indonesian, ["/kebijakan-privasi", "/panduan#pedoman", "/kontak"]],
    ["en", english, ["/en/kebijakan-privasi", "/en/panduan#pedoman", "/en/kontak"]],
  ])("link the other pages in %s", (_, markup, pageAddresses) => {
    const linkedPages = hrefsOf(markup).filter((href) => href.startsWith("/"));

    expect(linkedPages).toEqual(pageAddresses);
  });

  const sectionBetween = (markup: string, id: string, nextId: string): string =>
    markup.slice(markup.indexOf(`id="${id}"`), markup.indexOf(`id="${nextId}"`));

  it.each([
    [
      "id",
      indonesian,
      "Lomba institusi yang masih berjalan ikut dibekukan dan tetap beku sampai staf mencabut pembekuannya satu per satu, juga setelah institusi dipulihkan.",
      "Jika lomba dibekukan karena staf menangguhkan institusinya, target 7 hari ini tidak berlaku.",
    ],
    [
      "en",
      english,
      "Competitions of that institution that are still running are frozen too and stay frozen until staff lift each freeze, also after the institution is restored.",
      "If a competition is frozen because staff suspended its institution, this 7-day target does not apply.",
    ],
  ])("say what a suspension does in %s", (_, markup, frozenSentence, targetSentence) => {
    expect(markup).toContain(frozenSentence);
    expect(markup).toContain(targetSentence);
  });

  it.each([
    [
      "id",
      indonesian,
      "Penyelenggara tidak dapat menarik atau membatalkan sendiri sebuah lomba yang sudah memiliki pendaftaran berbayar. Sistem menolak tindakan itu. Terdapat suatu pengecualian, yaitu jika jumlah peserta berada di bawah minimum setelah pendaftaran ditutup, penyelenggara dapat membatalkan lomba atau cabang itu sebelum acara dimulai.",
      "Di luar pengecualian itu, lomba semacam itu hanya dapat dihentikan melalui tim operasional Lombakita, supaya ada pihak yang mencatat dan menangani peserta yang sudah membayar.",
    ],
    [
      "en",
      english,
      "An organizer cannot by themselves unpublish or cancel a competition that already has paid registrations. The system refuses that action. There is one exception, which is that the organizer can cancel the competition or the branch before the event starts if the number of participants is below the minimum after registration closes.",
      "Apart from that exception, such a competition can only be stopped through the Lombakita operations team, so that someone records and deals with the participants who have paid.",
    ],
  ])(
    "name the one cancellation an organizer can make of a paid competition in %s",
    (_, markup, refusal, operationsTeam) => {
      const section = sectionBetween(markup, "pembatalan-kompetisi", "dokumen-peserta");

      expect(section).toContain(`<p>${refusal}</p><p>${operationsTeam}</p>`);
    },
  );

  it.each([
    [
      "id",
      indonesian,
      "Jika penyelenggara menetapkan jumlah peserta minimum, lomba hanya dipastikan berjalan jika jumlah itu tercapai saat pendaftaran ditutup. Pendaftaran yang belum dibayar sampai batas waktu pembayarannya tidak ikut dihitung. Setelah pendaftaran ditutup, Anda tidak dapat membatalkan pendaftaran sendiri dan penyelenggara tidak dapat lagi menarik lomba dari penayangan.",
    ],
    [
      "en",
      english,
      "If the organizer sets a minimum number of participants, the competition is only certain to go ahead if that number is reached when registration closes. Registrations that are not paid by their payment deadline do not count. After registration closes, you cannot cancel your registration yourself and the organizer can no longer unpublish the competition.",
    ],
  ])("say which registrations count towards the minimum in %s", (_, markup, rule) => {
    const section = sectionBetween(markup, "pembatalan-kompetisi", "dokumen-peserta");

    expect(section).toContain(`<p>${rule}</p>`);
  });

  it.each([
    [
      "id",
      indonesian,
      "Selama dibekukan, batas hari pembatalan sebelum acara tidak berlaku, sehingga pendaftaran dapat dibatalkan sampai pendaftaran lomba ditutup. Aturan pembatalan lain tetap berlaku, termasuk bagian 6 dan bagian 7.",
    ],
    [
      "en",
      english,
      "While a competition is frozen, the rule that canceling closes a set number of days before the event does not apply, so a registration can be canceled until registration closes. The other cancellation rules still apply, including sections 6 and 7.",
    ],
  ])("say until when a registration can be canceled during a freeze in %s", (_, markup, rule) => {
    const section = sectionBetween(
      markup,
      "laporan-pemeriksaan-pembatalan-penipuan",
      "info-lomba-pihak-lain",
    );

    expect(section).toContain(`<p>${rule}</p>`);
  });

  it.each([
    [
      "id",
      indonesian,
      "Jika bukti transfer ditolak, alasan penolakan ditampilkan pada halaman pendaftaran Anda. Anda mendapat waktu 24 jam sejak penolakan untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Waktu itu menggantikan batas waktu pembayaran sebelumnya. Jika tidak ada bukti baru yang dikirim sampai waktu itu habis, pendaftaran dibatalkan secara otomatis. Sejak penolakan kedua, penyelenggara dapat memutuskan bahwa bukti baru tidak dapat dikirim lagi. Jika demikian, hanya tim Lombakita yang dapat memberi Anda kesempatan lagi. Hubungi tim Lombakita lewat halaman Kontak sebelum waktu 24 jam itu habis dan sebelum acara dimulai. Jika tim Lombakita membatalkan bukti transfer Anda, Anda mendapat waktu 24 jam sejak pembatalan itu untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai.",
    ],
    [
      "en",
      english,
      "If the proof of transfer is rejected, the reason is shown on your registration page. You have 24 hours from the rejection to send a new proof at the same fee, but never past the start of the event. This time replaces the earlier payment deadline. If no new proof is sent by then, the registration is canceled automatically. From the second rejection on, the organizer can decide that no new proof can be sent. In that case, only Lombakita staff can give you another chance. Contact Lombakita staff through the Contact page before these 24 hours end and before the event starts. If Lombakita staff void your proof of transfer, you have 24 hours from that moment to send a new proof at the same fee, but never past the start of the event.",
    ],
  ])("say what the payer gets after a rejected proof in %s", (_, markup, rule) => {
    const section = sectionBetween(markup, "biaya-pendaftaran", "pembayaran-tidak-dapat-ditarik");

    expect(section).toContain(`<p>${rule}</p>`);
  });

  it.each([
    [
      "id",
      indonesian,
      "Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak hari pembekuan, paling lambat sampai acara dimulai. Jika acara sudah dimulai saat pembekuan dicabut, pendaftaran berbayar tanpa pembayaran yang diverifikasi dan tanpa bukti yang menunggu pemeriksaan dibatalkan secara otomatis.",
    ],
    [
      "en",
      english,
      "Payment deadlines that were running are extended by the number of days of the freeze, but never past the start of the event. If the event has already started when the freeze is lifted, a paid registration without a verified payment and without a proof waiting for a check is canceled automatically.",
    ],
  ])("say how far a freeze extends a running payment deadline in %s", (_, markup, sentence) => {
    const section = sectionBetween(
      markup,
      "laporan-pemeriksaan-pembatalan-penipuan",
      "info-lomba-pihak-lain",
    );

    expect(section).toContain(sentence);
  });

  it("state the version and the effective date in English", () => {
    expect(english).toContain("<span>Version 2.19</span>");
    expect(english).toContain("<span>In effect since 16 December 2026</span>");
  });

  it("say in English that what a connected app does counts as done from the account", () => {
    expect(english).toContain(
      "<p>If you connect an app such as Claude to your account, what that app does with your " +
        "permission counts as done from your account. You can disconnect it at any time in the " +
        "account menu, under Connected apps.</p></section>",
    );
  });

  it("say in English that both texts are equally binding", () => {
    expect(english).toContain(
      "The version and the date they took effect are at the top of this page. This document is " +
        "available in Indonesian and in English. Both texts are equally binding.</p>",
    );
  });
});

describe("the terms' addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = {
    id: "/syarat-ketentuan",
    en: "/en/syarat-ketentuan",
    "x-default": "/syarat-ketentuan",
  };

  it.each([
    [
      "id",
      "/syarat-ketentuan",
      "Syarat & Ketentuan · Lombakita",
      "Ketentuan penggunaan Lombakita: siapa yang dapat mendaftar, bagaimana biaya pendaftaran bekerja, dan apa yang menjadi tanggung jawab penyelenggara lomba.",
    ],
    [
      "en",
      "/en/syarat-ketentuan",
      "Terms & Conditions · Lombakita",
      "The terms for using Lombakita: who can sign up, how registration fees work and what competition organizers are responsible for.",
    ],
  ] as const)("names the page in %s", async (language, canonical, title, description) => {
    const metadata = await metadataIn(language);

    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates).toStrictEqual({ canonical, languages });
    expect(metadata.openGraph).toMatchObject({ title, description, url: canonical });
  });

  it("names both addresses in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    const metadata = await metadataIn("id");

    expect(metadata.alternates).toStrictEqual({ canonical: "/syarat-ketentuan", languages });
    expect(metadata.openGraph?.url).toBe("/syarat-ketentuan");
  });
});
