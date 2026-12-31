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

const pageMarkup = renderToStaticMarkup(await TermsPage());

describe("TermsPage", () => {
  it("says the team operates the service and names the support email, with no company name", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Layanan ini dioperasikan oleh tim Lombakita, yang dapat dihubungi melalui",
    );
    expect(html).not.toContain("dioperasikan oleh PT");
  });

  it("renders the support email and document version this page reads", () => {
    const html = pageMarkup;

    expect(html).toContain(COMPANY.supportEmail);
    expect(html).toContain(`mailto:${COMPANY.supportEmail}`);
    expect(html).toContain(LEGAL_DOCUMENT.version);
    expect(html).toContain(LEGAL_DOCUMENT.effectiveDateLabel);
  });

  it("sets every ordered list in the prose-list class so its numerals show", () => {
    const html = pageMarkup;
    const openingTags = html.match(/<ol[^>]*>/g) ?? [];

    expect(openingTags.length).toBeGreaterThan(0);
    for (const tag of openingTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });

  it("never renders an NPWP, by name or by shape", () => {
    const html = pageMarkup;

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
      const html = pageMarkup;

      expect(html).toContain("Pembayaran tidak dapat ditarik kembali atas permintaan Anda");
      // The unqualified form is the defect. It must not appear as a heading anywhere on the page —
      // matched against a following "<", which is how a <h2> in this markup always ends.
      expect(html).not.toMatch(/Pembayaran tidak dapat ditarik kembali</);
    });

    it("carries clause 7's carve-out: clause 6 does not govern an organizer pulling the competition", () => {
      const html = pageMarkup;

      expect(html).toContain("Keadaan ini berbeda dari bagian 6 dan tidak diatur olehnya");
      expect(html).toContain("bagian 6 tidak dapat dipakai untuk");
    });
  });

  it("states that the contact persons a host lists are public and agreed to, and go on a removal request", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Saat menerbitkan lomba, penyelenggara mencantumkan satu sampai sepuluh kontak " +
        "panitia, masing-masing dengan nama, nomor WhatsApp atau telepon, dan peran. " +
        "Penyelenggara hanya boleh mencantumkan orang yang sudah setuju kontaknya tampil, dan " +
        "dengan menerbitkan, penyelenggara menyatakan persetujuan itu ada serta menyetujui " +
        "kontak tersebut tampil untuk umum di halaman lomba dan dapat muncul di mesin " +
        "pencari. Kontak dihapus dari lomba jika akun yang pendaftaran penyelenggaranya " +
        "dengan nomor tersebut sudah disetujui dihapus, jika penyelenggara terverifikasi yang " +
        "mencantumkan nomor tersebut dalam pendaftaran penyelenggaranya dihapus, atau jika " +
        "orang yang tercantum meminta tim Lombakita menghapusnya.",
    );
    expect(html).not.toContain("pemilik atau staf");
  });

  it("states version 2.20 and the effective date as published", () => {
    const html = pageMarkup;

    expect(html).toContain("<span>Versi 2.20</span>");
    expect(html).toContain("<span>Berlaku sejak 16 Desember 2026</span>");
  });

  it("says that what a connected app does counts as done from the account", () => {
    expect(pageMarkup).toContain(
      "<p>Jika Anda menghubungkan aplikasi seperti Claude ke akun Anda, yang dilakukan " +
        "aplikasi itu dengan izin Anda dianggap dilakukan dari akun Anda. Anda dapat memutuskan " +
        "hubungannya kapan saja di menu akun, Aplikasi terhubung.</p></section>",
    );
  });

  it("§16 says that the Indonesian and the English text are equally binding", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Versi dan tanggal berlaku tercantum di bagian atas halaman ini. Dokumen ini tersedia " +
        "dalam bahasa Indonesia dan bahasa Inggris. Kedua teks sama-sama mengikat.</p>",
    );
  });

  it("§4 says a host can mark winners who are named publicly after the results are announced", () => {
    const html = pageMarkup;
    const sentence =
      "Penyelenggara dapat menandai pemenang yang namanya tampil untuk umum di halaman " +
      "lomba setelah hasil diumumkan.";
    const sectionStart = html.indexOf('id="peran-penyelenggara-kompetisi"');
    const sectionEnd = html.indexOf('id="biaya-pendaftaran"');
    const section = html.slice(sectionStart, sectionEnd);

    expect(html).toContain(sentence);
    expect(section).toContain(sentence);
  });

  it("§4 lets a host remove a participant or a team until the start, with a reason, an undo and a staff log", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Penyelenggara dapat menghapus seorang peserta atau seluruh tim dari lombanya sampai " +
        "acara dimulai, dengan alasan yang ditampilkan kepada peserta tersebut. Peserta yang " +
        "dihapus tidak dapat mendaftar lagi pada lomba itu dan tidak dapat memberi ulasan. " +
        "Penyelenggara dapat membatalkan penghapusan dalam 24 jam selama pendaftaran belum " +
        "ditutup. Setelah acara dimulai, penyelenggara tidak dapat menghapus peserta. Setiap " +
        "penghapusan dan pembatalannya dicatat dan dapat diperiksa oleh tim Lombakita.",
    );
  });

  it("§5 says a team pays once, any member sends the proof and the record keeps the sender", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Untuk pendaftaran tim, biaya dibayar satu kali untuk seluruh tim. Anggota tim mana pun " +
        "dapat mengirim bukti transfer, dan catatan pembayaran menyimpan nama anggota yang " +
        "mengirimnya. Pastikan hanya satu anggota yang mentransfer.",
    );
  });

  it("§6 says the money stays with the host after a host removal and promises no refund", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Jika penyelenggara menghapus Anda dari lomba setelah Anda membayar, uangnya tetap " +
        "ada pada penyelenggara. Hubungi penyelenggara tentang pengembalian dana. Lombakita " +
        "tidak menjanjikan pengembalian dana.",
    );
  });

  it("§7 says the minimum is confirmed at the close and the host cannot pull the competition after it", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Jika penyelenggara menetapkan jumlah peserta minimum, lomba hanya dipastikan " +
        "berjalan jika jumlah itu tercapai saat pendaftaran ditutup. Pendaftaran yang belum " +
        "dibayar sampai batas waktu pembayarannya tidak ikut dihitung. Setelah pendaftaran " +
        "ditutup, Anda tidak dapat membatalkan pendaftaran sendiri dan penyelenggara tidak dapat " +
        "lagi menarik lomba dari penayangan.",
    );
  });

  it("§8 says the host can set a document list, any team member acts on a team document, and uploads close at the start", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Penyelenggara dapat menetapkan daftar dokumen yang diminta saat Anda mendaftar. Pada " +
        "pendaftaran tim, sebuah dokumen dapat diminta dari setiap anggota atau satu kali untuk " +
        "seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau menghapus dokumen " +
        "tim. Unggahan dokumen ditutup saat acara dimulai.",
    );
  });

  it("§10 says the work present at the deadline is the judged work, locked and kept, and that uploads notify", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Karya yang ada saat batas pengumpulan berakhir adalah karya yang dinilai. Karya itu " +
        "terkunci dan disimpan sebagai bagian dari hasil lomba. Setiap kali Anda mengunggah atau " +
        "mengganti karya, Anda menerima pemberitahuan, dan pada tim seluruh anggota menerimanya.",
    );
  });

  it("§12 and §13 name social media as a trusted-status and tick path across seven networks", () => {
    const html = pageMarkup;

    expect(html).toContain("institusinya mendapat centang lewat media sosial atau dokumen.");
    expect(html).toContain(
      "dipasang di bio akun media sosial resmi organisasi (Instagram, TikTok, X, Facebook, " +
        "LinkedIn, YouTube, atau Threads) atau di halaman tautan yang ditautkan dari bio itu lalu " +
        "diperiksa staf",
    );
    expect(html).not.toContain("centang lewat Instagram");
    expect(html).not.toContain("bio Instagram resmi");
  });

  it("opens the host role to every account through the host step", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Setiap akun dapat menjadi penyelenggara lewat langkah Mulai menyelenggarakan lomba, " +
        "tanpa membuat akun baru. Penyelenggara menerbitkan lomba lewat institusi, atas " +
        "nama sendiri dengan institusi Pribadi atau atas nama organisasi.",
    );
  });

  it("forbids a new account to dodge the staff check and gives the appeal address", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Jika status tepercaya Anda dicabut, jangan membuat akun baru untuk menghindari " +
        "pemeriksaan staf. Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa " +
        "staf sebelum lombanya tayang. Keberatan atas pencabutan dapat dikirim ke " +
        `<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>.`,
    );
  });

  it("requires the guideline list of the guide page and links to it", () => {
    const html = pageMarkup;

    expect(html).toContain(
      'wajib memenuhi <a href="/panduan#pedoman">Pedoman lomba</a> yang tercantum di ' +
        "halaman Panduan.",
    );
  });

  it("says where a payer's money is after a fraud cancellation and that section 6 does not apply", () => {
    const html = pageMarkup;

    expect(html).toContain(
      "Uang pendaftaran yang sudah ditransfer ada pada penyelenggara, bukan pada Lombakita. " +
        "Peserta yang sudah membayar kami minta menyimpan bukti transfer, melaporkan transfer " +
        "itu ke banknya, dan menghubungi kami melalui jalur pada bagian 16 jika butuh bantuan. " +
        "Bagian 6 tidak berlaku pada pembatalan ini, karena bukan peserta yang membatalkan.",
    );
  });

  it("numbers the closing clause 16 and points to it", () => {
    const html = pageMarkup;

    expect(html).toContain(">16. Perubahan ketentuan");
    expect(html).not.toContain(">15. Perubahan ketentuan");
    expect(html).not.toContain("bagian 15");
  });

  it("states what Lombakita does with competition info from other organisers", () => {
    const html = pageMarkup;

    expect(html).toContain(">15. Info lomba dari pihak lain<");
    expect(html).toContain(
      "Lombakita menampilkan info lomba yang diselenggarakan dan dikelola pihak lain.",
    );
    expect(html).toContain(
      "Penyelenggara dapat meminta penurunan lewat formulir di halaman lomba, dan dapat mengklaim listing tersebut untuk dikelola secara pribadi.",
    );
    expect(html).not.toContain("mengklaim listing tersebut.</p>");
    expect(html).toContain(
      "Pengguna yang membagikan info lomba wajib menyalin info dari unggahan asli apa adanya.",
    );
  });

  it("lists every section in the contents, in order, linked to its id", () => {
    const html = pageMarkup;
    const contents = html.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    const contentsHrefs = [...contents.matchAll(/<a href="#([^"]+)"/g)].map((match) => match[1]);
    const sectionIds = [...html.matchAll(/<h2 id="([^"]+)" class="section-title">/g)]
      .map((match) => match[1])
      .filter((id) => id !== "isi-ketentuan");
    const sectionCount = (html.match(/<section class="stack-md document-clause">/g) ?? []).length;

    expect(contentsHrefs).toEqual(sectionIds);
    expect(contentsHrefs).toHaveLength(sectionCount);
  });

  it("shows bullets on every unordered list and numbers on every ordered list", () => {
    const html = pageMarkup;
    const unorderedTags = html.match(/<ul[^>]*>/g) ?? [];
    const orderedTags = html.match(/<ol[^>]*>/g) ?? [];

    for (const tag of unorderedTags) {
      expect(tag).toMatch(/class="[^"]*\bbullet-list\b[^"]*"/);
    }
    expect(orderedTags.length).toBeGreaterThan(0);
    for (const tag of orderedTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });

  it("keeps the anchors other pages link to", () => {
    const html = pageMarkup;

    expect(html).toContain('id="biaya-pendaftaran"');
    expect(html).toContain('id="pembatalan-kompetisi"');
  });
});
