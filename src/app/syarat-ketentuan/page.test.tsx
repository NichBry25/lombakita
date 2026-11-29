// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import TermsPage from "@/app/syarat-ketentuan/page";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";

describe("TermsPage", () => {
  it("says the team operates the service and names the support email, with no company name", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      "Layanan ini dioperasikan oleh tim Lombakita, yang dapat dihubungi melalui",
    );
    expect(html).not.toContain("dioperasikan oleh PT");
  });

  it("renders the support email and document version this page reads", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(COMPANY.supportEmail);
    expect(html).toContain(`mailto:${COMPANY.supportEmail}`);
    expect(html).toContain(LEGAL_DOCUMENT.version);
    expect(html).toContain(LEGAL_DOCUMENT.effectiveDateLabel);
  });

  it("sets every ordered list in the prose-list class so its numerals show", () => {
    const html = renderToStaticMarkup(TermsPage());
    const openingTags = html.match(/<ol[^>]*>/g) ?? [];

    expect(openingTags.length).toBeGreaterThan(0);
    for (const tag of openingTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });

  it("never renders an NPWP, by name or by shape", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).not.toMatch(/npwp/i);
    expect(html).not.toMatch(/\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}/);
  });

  // THE REFUND-BOUNDS PIN. This exact defect shipped once inside this step: clause 6's heading
  // read "Pembayaran tidak dapat ditarik kembali" with no qualifier, and clause 7 said nothing
  // about the candidate's money when an organizer pulls a competition. Read top to bottom that
  // composed into "no refund either way" — the extension DEC-0132 explicitly rejects, and in
  // Indonesia UU No. 8/1999 Pasal 18(1)(c) voids a clause stating a business may refuse to return
  // money paid. The heading now carries its own bound and clause 7 carries the carve-out sentence;
  // both are pinned here so neither can be silently reverted.
  describe("refund bounds (DEC-0131 vs DEC-0132)", () => {
    it("bounds clause 6's heading to the candidate's own initiative", () => {
      const html = renderToStaticMarkup(TermsPage());

      expect(html).toContain("Pembayaran tidak dapat ditarik kembali atas permintaan Anda");
      // The unqualified form is the defect. It must not appear as a heading anywhere on the page —
      // matched against a following "<", which is how a <h2> in this markup always ends.
      expect(html).not.toMatch(/Pembayaran tidak dapat ditarik kembali</);
    });

    it("carries clause 7's carve-out: clause 6 does not govern an organizer pulling the competition", () => {
      const html = renderToStaticMarkup(TermsPage());

      expect(html).toContain("Keadaan ini berbeda dari bagian 6 dan tidak diatur olehnya");
      expect(html).toContain("bagian 6 tidak dapat dipakai untuk");
    });
  });

  it("states that the contact a host chooses is public and goes with the account it belongs to", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      "Saat menerbitkan kompetisi, penyelenggara memilih satu kontak untuk peserta, berupa nomor " +
        "WhatsApp, nomor telepon, atau alamat email. Dengan menerbitkan, penyelenggara menyetujui " +
        "kontak itu tampil untuk umum di halaman kompetisi dan dapat muncul di mesin pencari. " +
        "Kontak itu dihapus dari kompetisi jika akun yang memakai email tersebut dihapus, jika " +
        "akun yang pendaftaran penyelenggaranya dengan nomor tersebut sudah disetujui dihapus, " +
        "atau jika penyelenggara terverifikasi yang mencantumkan nomor tersebut dalam " +
        "pendaftaran penyelenggaranya dihapus.",
    );
    expect(html).not.toContain("pemilik atau staf");
  });

  it("states version 1.4 and the effective date as published", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain("<span>Versi 1.4</span>");
    expect(html).toContain("<span>Berlaku sejak 29 November 2026</span>");
  });

  it("opens the host role to every account through the host step", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      "Setiap akun dapat menjadi penyelenggara lewat langkah Mulai menyelenggarakan kompetisi, " +
        "tanpa membuat akun baru. Penyelenggara menerbitkan kompetisi lewat ruang kerja, atas " +
        "nama sendiri dengan ruang kerja Pribadi atau atas nama organisasi.",
    );
  });

  it("forbids a new account to dodge the staff check and gives the appeal address", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      "Jika status tepercaya Anda dicabut, jangan membuat akun baru untuk menghindari " +
        "pemeriksaan staf. Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa " +
        "staf sebelum kompetisinya tayang. Keberatan atas pencabutan dapat dikirim ke " +
        `<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>.`,
    );
  });

  it("requires the guideline list of the guide page and links to it", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      'wajib memenuhi <a href="/panduan#pedoman">Pedoman kompetisi</a> yang tercantum di ' +
        "halaman Panduan.",
    );
  });

  it("says where a payer's money is after a fraud cancellation and that section 6 does not apply", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(
      "Uang pendaftaran yang sudah ditransfer ada pada penyelenggara, bukan pada Lombakita. " +
        "Peserta yang sudah membayar kami minta menyimpan bukti transfer, melaporkan transfer " +
        "itu ke banknya, dan menghubungi kami melalui jalur pada bagian 15 jika butuh bantuan. " +
        "Bagian 6 tidak berlaku pada pembatalan ini, karena bukan peserta yang membatalkan.",
    );
  });

  it("numbers the closing clause 15 and points to it", () => {
    const html = renderToStaticMarkup(TermsPage());

    expect(html).toContain(">15. Perubahan ketentuan");
    expect(html).not.toContain(">12. Perubahan ketentuan");
    expect(html).not.toContain("bagian 12");
  });
});
