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

import PrivacyPage from "@/app/kebijakan-privasi/page";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";
import {
  PAYMENT_PROOF_PURGE_START,
  UNSENT_PAYMENT_PROOF_PURGE_AGE_MS,
} from "@/server/finance/payment-proof-age";
import {
  CLAIM_DOCUMENT_PURGE_START,
  UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS,
} from "@/server/reposts/claim-document-age";

const startDayOf = (start: Date): string =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" }).format(start);

const pageMarkup = renderToStaticMarkup(await PrivacyPage());

function renderPage(): string {
  return pageMarkup;
}

/**
 * The `<li>` texts of the first list in the document at or after `lead`.
 *
 * Returns the items rather than the markup so an assertion can say what the list must contain
 * instead of what substring must appear: an item that reappears anywhere in the list fails the
 * comparison, where a `toContain` on the whole list would still pass with a third item inserted.
 */
function listItemsAfter(html: string, lead: string): string[] {
  const leadAt = html.indexOf(lead);
  expect(leadAt, `the document does not contain ${lead}`).toBeGreaterThanOrEqual(0);

  const listStart = html.indexOf('<ul class="document-list bullet-list">', leadAt);
  const listEnd = html.indexOf("</ul>", listStart);
  const list = html.slice(listStart, listEnd);

  // A capture that did not participate degrades to an empty item, which `toEqual` then rejects
  // loudly, rather than to a silently shifted list.
  return [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => match[1] ?? "");
}

describe("PrivacyPage", () => {
  it("names the team and the support email as who manages the data, with no company name", () => {
    const html = renderPage();

    expect(html).toContain("Data pada layanan ini dikelola oleh tim Lombakita. Untuk pertanyaan");
    expect(html).not.toContain("alamat Jl.");
  });

  it("renders the support email and document version this page reads", () => {
    const html = renderPage();

    expect(html).toContain(COMPANY.supportEmail);
    expect(html).toContain(`mailto:${COMPANY.supportEmail}`);
    expect(html).toContain(LEGAL_DOCUMENT.version);
    expect(html).toContain(LEGAL_DOCUMENT.effectiveDateLabel);
    expect(html).toContain(`Diperbarui ${LEGAL_DOCUMENT.updatedDateLabel}`);
  });

  // Pinned to the literals rather than to `LEGAL_DOCUMENT`, because these are the facts the
  // reader is asked to rely on: the version and the two dates printed above the text. Reading the
  // constant back would let a bump ship with no test noticing the page changed underneath a
  // standing version number.
  it("states the version and both dates as published", () => {
    const html = renderPage();

    expect(html).toContain("<span>Versi 2.22</span>");
    expect(html).toContain("<span>Berlaku sejak 16 Desember 2026</span>");
    expect(html).toContain("<span>Diperbarui 2 Januari 2027</span>");
  });

  it("says that the Indonesian and the English text are equally binding", () => {
    const html = renderPage();

    expect(html).toContain(
      "Versi dan tanggal berlaku tercantum di bagian atas halaman ini. Dokumen ini tersedia " +
        "dalam bahasa Indonesia dan bahasa Inggris. Kedua teks sama-sama mengikat.",
    );
  });

  it("says how long the language cookie stays, when it is set and what else the browser keeps", () => {
    const html = renderPage();

    expect(html).toContain(
      "Selain cookie sesi yang dijelaskan pada bagian 7, kami memakai cookie yang mengamankan " +
        "proses masuk dan cookie yang mengingat bahasa Anda paling lama satu tahun sejak " +
        "kunjungan terakhir Anda. Cookie bahasa itu dipasang saat Anda memilih bahasa, saat " +
        "Anda masuk atau saat Anda pertama kali membuka halaman berbahasa Inggris. Bila Anda " +
        "memilih bahasa saat sudah masuk, peramban Anda juga menyimpan pilihan itu bersama " +
        "pengenal akun Anda sampai pilihan tersebut tercatat di akun atau Anda keluar dari " +
        "akun. Saat Anda mengubah tampilan terang atau gelap, peramban Anda menyimpan pilihan " +
        "itu sampai Anda menghapus data peramban. Selama sebuah tab terbuka, peramban Anda juga " +
        "mengingat alamat daftar lomba terakhir beserta filternya dan halaman asal Anda saat " +
        "mendaftar dengan Google. Catatan ini hanya dipakai untuk tampilan dan perpindahan " +
        "halaman.</p>",
    );
  });

  it("says after the recipients what a connected app may write", () => {
    const html = renderPage();

    expect(html).toContain(
      "</ul><p>Jika Anda memberi izin untuk itu, Claude juga dapat membuat dan mengubah draf " +
        "lomba di institusi yang Anda kelola. Claude tidak dapat menerbitkan lomba. Isi yang " +
        "ditulis Claude disimpan di draf itu.</p>",
    );
  });

  it("says after the drafts what Claude reads for a candidate", () => {
    const html = renderPage();

    expect(html).toContain(
      "ditulis Claude disimpan di draf itu.</p><p>Jika Anda mengizinkan Claude melihat lomba " +
        "tersimpan dan pendaftaran Anda, Claude dapat membaca lomba yang Anda simpan dan kapan " +
        "Anda menyimpannya, lomba dan cabang yang Anda ikuti, nama tim Anda dan apakah Anda " +
        "kaptennya, undangan tim dan tawaran menjadi kapten yang belum Anda jawab, waktu dan " +
        "status pendaftaran, sebab pendaftaran berakhir, sampai kapan pendaftaran dapat " +
        "dibatalkan, nama dokumen yang diminta penyelenggara, serta status dan batas waktu karya, " +
        "dokumen, dan pembayaran Anda. Data itu dikirim ke Anthropic. Claude tidak menerima isi " +
        "berkas, jumlah pembayaran, nomor rekening, alasan yang ditulis saat berkas atau " +
        "pembayaran ditolak, atau daftar anggota tim Anda. Ini berlaku untuk setiap akun, termasuk " +
        "akun orang yang belum berusia 18 tahun.</p>",
    );
  });

  it("says after what Claude reads for a candidate what Claude saves", () => {
    const html = renderPage();

    expect(html).toContain(
      "akun orang yang belum berusia 18 tahun.</p><p>Jika Anda memberi izin untuk itu, Claude " +
        "juga dapat menyimpan lomba ke daftar lomba tersimpan Anda dan menghapusnya dari daftar " +
        "itu. Claude lalu mengetahui apakah lomba itu sudah ada di daftar Anda. Untuk lomba yang " +
        "disimpan Claude, Anda mendapat pengingat yang sama seperti saat Anda menyimpannya " +
        "sendiri.</p><p>Pada pendaftaran tim,",
    );
  });

  it("names Anthropic as a recipient and says what the Isian AI button of the repost form sends and keeps", () => {
    const html = renderPage();

    expect(html).toContain(
      "Anthropic, yang membaca keterangan, gambar poster, dokumen, dan halaman situs info lomba " +
        "ketika Anda memakai tombol Isian AI;",
    );
    expect(html).toContain(
      "Saat Anda memakai tombol Isian AI di formulir repost, keterangan, gambar poster, teks " +
        "dari berkas buku panduan beserta nama buku panduannya, dan teks halaman situs yang " +
        "Anda tautkan dikirim ke Anthropic untuk dibaca. Lombakita tidak menyimpan keterangan dan " +
        "teks situs tersebut.</li>",
    );
  });

  it("says in its own section what a connected app stores, sends, keeps apart and ends", () => {
    const html = renderPage();
    const sectionOf = (id: string): string => {
      const start = html.indexOf(`id="${id}"`);
      return html.slice(start, html.indexOf("</section>", start));
    };

    expect(sectionOf("data-akun")).toContain(
      "<p>Jika Anda menghubungkan sebuah aplikasi, kami menyimpan nama aplikasinya, izinnya, " +
        "waktu Anda masuk, waktu terhubung, dan waktu terakhir dipakai. Kode dan token aplikasi " +
        "disimpan dalam bentuk hash.</p>",
    );
    expect(sectionOf("penerima-data")).toContain(
      "ketika Anda memakai tombol Isian AI;</li><li>Anthropic, jika Anda menghubungkan Claude " +
        "ke akun Anda. Yang dibaca Claude dengan izin Anda dikirim ke Anthropic, yaitu " +
        "keterangan, cara mendaftar, link pendaftaran, kontak panitia, dan poster info lomba, serta, " +
        "jika Anda penyelenggara, lomba yang Anda kelola serta nama peserta dan tim, jumlah " +
        "anggota tim, waktu dan status pendaftaran, dan status karya dan berkas di lomba " +
        "itu. Jika Anda mengizinkannya, data lomba tersimpan dan pendaftaran Anda juga " +
        "dikirim, seperti dijelaskan di bawah daftar ini.</li>",
    );
    expect(sectionOf("penerima-data")).toContain(
      "<p>Jika penyelenggara lomba yang Anda ikuti menghubungkan Claude, nama Anda atau nama " +
        "dan jumlah anggota tim Anda, waktu dan status pendaftaran, serta status karya dan " +
        "berkas Anda pada lomba itu dapat dibaca Claude dan dikirim ke Anthropic.</p>" +
        "<p>Jika Anda mengelola institusi dan mengizinkan Claude melihat lomba yang Anda kelola, " +
        "pemilik setiap institusi yang Anda kelola, sekarang atau nanti, melihat di halaman tim " +
        "bahwa Claude terhubung ke akun Anda. Pemilik tidak melihat apa yang dibaca Claude. " +
        "Tanda itu hilang saat hubungan berakhir, misalnya setelah 30 hari tidak dipakai.</p>",
    );
    expect(sectionOf("lama-penyimpanan-data")).toContain(
      "<p><strong>Hitungan daftar kontak.</strong> Kami menghitung berapa kali daftar kontak " +
        "panitia diminta lewat Claude untuk akun Anda, karena batasnya 50 sehari. Hitungan itu " +
        "tidak menyebut info lombanya dan berlaku 24 jam.</p><p><strong>Hitungan poster.</strong> " +
        "Kami juga menghitung berapa kali poster info lomba diminta lewat Claude untuk akun " +
        "Anda, karena batasnya 50 sehari. Hitungan itu tidak menyebut info lombanya dan " +
        "berlaku 24 jam.</p><p><strong>Cadangan.</strong>",
    );
    expect(sectionOf("sesi-masuk")).toContain(
      "<p>Aplikasi yang Anda hubungkan memakai izin tersendiri, bukan sesi peramban Anda. Izin " +
        "itu berakhir ketika Anda memutuskannya, setelah 30 hari tidak dipakai, atau ketika Anda " +
        "mengganti password. Catatan pemakaian memuat fitur yang dipakai, lomba yang dibuat, " +
        "diubah, disimpan, atau dihapus dari daftar tersimpan lewat aplikasi itu, hasilnya, dan " +
        "waktunya, bukan isi pertanyaan Anda.</p>",
    );
  });

  it("lists the guidebook of a repost as a stored file and says who reads it and when it goes", () => {
    const html = renderPage();

    expect(listItemsAfter(html, "Jenis berkas yang kami simpan:").at(-2)).toBe(
      "buku panduan pada info lomba yang Anda bagikan;",
    );
    expect(html).toContain(
      "<li>Berkas buku panduan yang Anda unggah disimpan bersama info lomba itu. Selama info " +
        "lomba itu tayang, setiap pengguna yang sudah masuk dapat membukanya. Berkas dihapus " +
        "saat Anda menghapus atau menggantinya lalu menyimpan, atau saat drafnya dihapus. Jika " +
        "Anda sendiri yang menurunkan info lomba itu, berkas langsung dihapus. Jika info lomba " +
        "itu diturunkan atas permintaan penyelenggara, berkas langsung disembunyikan dan " +
        "dihapus paling lambat 31 hari kemudian. Cara mendaftar dan tautan yang menuju orang, " +
        "misalnya chat WhatsApp, ikut dihapus pada saat yang sama, juga saat Anda sendiri yang " +
        "menurunkannya atau saat drafnya dihapus. Jika tim Lombakita yang menurunkannya karena " +
        "alasan lain, berkas, cara mendaftar, dan tautan itu disembunyikan tetapi tetap " +
        "disimpan. Berkas yang diunggah tetapi tidak disimpan pada info lomba dihapus paling " +
        "lambat 3 hari setelah diunggah.</li>",
    );
  });

  it("says a CV shows on the public profile unless hidden and is read by a program on the Lombakita server", () => {
    const html = renderPage();

    expect(html).toContain(
      "CV yang Anda unggah tampil di profil publik Anda, kecuali Anda menyembunyikannya. Saat " +
        "Anda mengunggah CV, program di server Lombakita membaca teksnya untuk mengisi profil " +
        "Anda.",
    );
    expect(html).not.toContain("tidak dibaca oleh model AI");
    expect(html).not.toContain("CV Anda bersifat tertutup");
  });

  it("says teammates act on team files and the host sees the uploader", () => {
    const html = renderPage();

    expect(html).toContain(
      "Berkas dokumen tim dapat dilihat, diganti, dan dihapus oleh setiap anggota tim. Nama " +
        "anggota yang mengunggah dokumen ditampilkan kepada penyelenggara.",
    );
  });

  it("never renders an NPWP, by name or by shape", () => {
    const html = renderPage();

    expect(html).not.toMatch(/npwp/i);
    expect(html).not.toMatch(/\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}/);
  });

  describe("§5, what no scheduled job deletes", () => {
    // The list the de-identification service's behaviour forces. Institution files left this list
    // because they are not the account's to delete, and recruiter verification documents stayed
    // as the one institution-owned exception, so the reader is not told a file survives forever
    // when the institution that owns it can be erased with the account.
    it("lists exactly the files that survive an account deletion", () => {
      const html = renderPage();

      expect(listItemsAfter(html, "<strong>Tidak dihapus otomatis.</strong>")).toEqual([
        "karya peserta yang ada saat batas pengumpulan berakhir, karena karya itulah dasar penilaian dan hasil lomba;",
        "foto profil, sampul profil, CV, dan berkas sertifikasi;",
        "dokumen verifikasi penyelenggara.",
      ]);
    });

    it("names what is deleted automatically, the documents a host asked for and the takedown request email", () => {
      const html = renderPage();

      expect(html).not.toContain("Bagian ini menyebutkan apa adanya");
      expect(html).not.toContain("Ada data yang dihapus otomatis");
      expect(html).not.toContain("Ada satu jenis berkas");
      expect(html).not.toContain("Ada dua jenis berkas");
      expect(listItemsAfter(html, "<strong>Dihapus otomatis.</strong>")).toEqual([
        "dokumen yang diminta penyelenggara pada sebuah lomba, 90 hari setelah lomba berakhir.",
        "email dalam permintaan penurunan info lomba, 30 hari setelah permintaan diputuskan.",
        "bukti transfer yang diunggah tetapi tidak dikirim, 7 hari setelah diunggah. Yang " +
          "diunggah sebelum 18 Januari 2027 tetap disimpan.",
        "dokumen klaim listing yang diunggah tetapi tidak dilampirkan, 7 hari setelah diunggah. " +
          "Yang diunggah sebelum 4 Januari 2027 disimpan sampai akun pengunggah dihapus.",
        "izin aplikasi terhubung, paling lambat 121 hari setelah aplikasi itu terakhir dipakai, " +
          "atau setelah terhubung jika belum pernah dipakai, dan catatan pemakaiannya, 90 hari " +
          "setelah dipakai.",
      ]);
    });

    it("keeps the removal log without a time limit and says what happens to the name when the account is deleted", () => {
      const html = renderPage();

      expect(html).toContain(
        "<strong>Catatan penghapusan peserta.</strong> Jika penyelenggara menghapus Anda dari " +
          "sebuah lomba, kami menyimpan catatan penghapusan itu: nama Anda saat itu, " +
          "penyelenggara yang menghapus, alasan, dan waktunya. Catatan ini disimpan tanpa batas " +
          "waktu dan dapat dibaca oleh tim Lombakita. Jika akun Anda dihapus, nama Anda pada " +
          "catatan itu diganti dengan keterangan bahwa akun telah dihapus.",
      );
    });

    it("no longer claims institution logo, cover and QRIS sit in the account's undying files", () => {
      const html = renderPage();

      expect(html).not.toContain("logo dan sampul institusi serta gambar QRIS;");
    });

    it("no longer lists institution verification documents alongside the account's own", () => {
      const html = renderPage();

      // Anchored on the closing tag: §4 legitimately keeps the same words as its own bullet, and
      // only the retired §5 item ended in a period.
      expect(html).not.toContain(
        "dokumen verifikasi institusi dan dokumen verifikasi penyelenggara.<",
      );
    });

    it("says workspace files belong to the workspace and are erased with a workspace only one account runs", () => {
      const html = renderPage();

      expect(html).toContain(
        "<strong>Berkas institusi.</strong> Logo, sampul, gambar QRIS bank, dan dokumen verifikasi " +
          "sebuah institusi adalah milik institusi itu, bukan milik satu akun. Berkas ini " +
          "tersimpan selama institusinya ada. Jika institusi hanya dikelola satu akun dan " +
          "akun itu dihapus, berkas ini dihapus bersama data akun tersebut. Dalam hal itu, gambar " +
          "QRIS bank tetap disimpan hanya jika ada catatan pembayaran yang merujuknya tanpa nama " +
          "bank, nomor rekening, dan nama pemilik rekening yang lengkap.</p>",
      );
    });

    it("discloses the change history that can outlive a deletion", () => {
      const html = renderPage();

      expect(html).toContain(
        "<strong>Cadangan.</strong> Basis data kami menyimpan riwayat perubahan selama 6 jam " +
          "untuk memulihkan layanan dari kesalahan atau gangguan. Data yang sudah dihapus dapat " +
          "tetap ada dalam riwayat itu sampai jangka waktu tersebut berlalu. Kami tidak memakai " +
          "riwayat ini untuk tujuan lain.",
      );
    });
  });

  describe("§9, what asking us to delete your account does", () => {
    it("names what must be resolved or waited for before an account can be erased", () => {
      const html = renderPage();

      expect(html).toContain(
        "Jika Anda pemilik terakhir sebuah institusi yang masih memiliki anggota lain, " +
          "kepemilikannya perlu dipindahkan terlebih dahulu. Institusi yang hanya Anda kelola " +
          "dianonimkan dan ditangguhkan: namanya diganti, halamannya tidak tampil lagi, dan " +
          "lombanya beserta posternya tetap disimpan sebagai catatan tetapi tidak tampil untuk " +
          "umum. " +
          "Permintaan Anda perlu menunggu jika institusi itu masih memiliki bukti transfer " +
          "yang menunggu pemeriksaan, pembayaran yang masih berjalan, atau undangan yang masih " +
          "terbuka. Jika institusi lain yang Anda ikuti masih memakai nama bawaannya atau " +
          "alamat yang sama dengan nama pengguna Anda, nama atau alamat institusi itu perlu " +
          "diganti terlebih dahulu. Jika Anda kapten sebuah tim yang masih dibentuk, tim itu " +
          "perlu didaftarkan atau dibubarkan terlebih dahulu.",
      );
    });

    it("frees the Email organisasi of a deleted account", () => {
      const html = renderPage();

      expect(html).toContain(
        "Email organisasi Anda dilepas, sehingga dapat dipakai akun lain. Catatan pencabutan " +
          "status tepercaya pada bagian 11 tetap disimpan sampai masa simpannya berakhir.",
      );
    });

    it("says what is erased and what is kept without identifying data", () => {
      const html = renderPage();

      expect(html).toContain(
        "Jika kami menghapus akun Anda, nama, email, profil, dan berkas Anda dihapus, kecuali " +
          "berkas yang disebut di bawah ini, dan akun tidak dapat digunakan untuk masuk lagi. " +
          "Catatan yang juga menyangkut orang lain " +
          "tetap disimpan, tetapi tanpa data yang mengidentifikasi Anda: pendaftaran dan hasil " +
          "lomba, keanggotaan tim, karya yang diunggah anggota tim lain, info lomba yang Anda " +
          "bagikan beserta poster dan buku panduannya, laporan yang Anda kirim, dan catatan " +
          "audit keamanan. Catatan keuangan, termasuk bukti transfer, tetap disimpan apa adanya " +
          "sebagai catatan pembayaran. Catatan pembayaran memuat nama bank, nomor rekening, nama " +
          "pemilik rekening, dan catatan untuk peserta dari institusi penerima, seperti yang " +
          "ditampilkan saat pembayaran dibuat. Jika institusi penerima hanya dikelola akun Anda, " +
          "gambar QRIS banknya dihapus, kecuali jika ada catatan pembayaran yang merujuknya tanpa " +
          "nama bank, nomor rekening, dan nama pemilik rekening yang lengkap.</p>",
      );
    });

    it("keeps the email link and the channel it is asked from", () => {
      const html = renderPage();

      expect(html).toContain(
        "meminta penghapusan akun, hubungi " +
          `<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a> dari alamat ` +
          "email akun Anda, agar kami dapat memastikan permintaan itu datang dari pemilik akun.",
      );
    });

    it("states the absence of a self-service delete without promising a deadline", () => {
      const html = renderPage();

      expect(html).toContain(
        "Kami menyampaikan apa adanya: belum ada tombol di halaman akun untuk menghapus akun " +
          "sendiri. Permintaan diproses oleh tim kami satu per satu, dan kami akan memberitahu " +
          "Anda apa yang kami lakukan.",
      );
      // The retired sentence. It promised nothing the platform enforces, so it must not come back
      // in this or any other clause.
      expect(html).not.toContain("tidak menjanjikan batas waktu");
    });
  });

  it("§6 names everything that is received from Google", () => {
    expect(renderPage()).toContain(
      "Dalam hal itu kami menerima nama, alamat email, status verifikasi email, foto, dan " +
        "pengenal akun Anda dari Google, serta token, yang tidak kami simpan.",
    );
  });

  it("§2 names the stored codes, the Google identifier and the second factor of staff, and no token from Google", () => {
    const items = listItemsAfter(renderPage(), "Untuk setiap akun kami menyimpan:");

    expect(items).toEqual(
      expect.arrayContaining([
        "bahasa akun, Indonesia atau Inggris;",
        "pengenal akun Google yang ditautkan, jika Anda masuk dengan Google;",
        "kode untuk mengonfirmasi alamat email, membuat password baru, dan menerima undangan, dalam bentuk teracak;",
        "untuk akun staf, data verifikasi dua faktor dalam bentuk terenkripsi dan kode pemulihan dalam bentuk teracak;",
      ]),
    );
    expect(items).not.toContainEqual(expect.stringMatching(/token.*google|google.*token/i));
  });

  it("§4 names the work of participants among the stored files", () => {
    expect(listItemsAfter(renderPage(), "Jenis berkas yang kami simpan:")).toContain(
      "karya yang dikumpulkan peserta pada sebuah lomba;",
    );
  });

  it("§14 names the other kinds of data that are stored", () => {
    expect(listItemsAfter(renderPage(), "Selain data di atas, kami juga menyimpan:")).toEqual([
      "catatan, alasan, dan nama tim yang ditulis pengguna, semisal catatan penyelenggara tentang pendaftaran, alasan penolakan dokumen, catatan hasil lomba, alasan penghapusan peserta, dan catatan peserta pada karyanya;",
      "catatan staf Lombakita tentang sebuah akun atau institusi;",
      "nama institusi dan kontaknya, yaitu nama, email, dan nomor telepon;",
      "nama bank, nomor rekening, nama pemilik rekening, dan gambar QRIS bank sebuah institusi, juga salinannya pada catatan pembayaran;",
      "alasan keputusan atas bukti transfer;",
      "persetujuan atas biaya layanan Lombakita saat Anda menerbitkan lomba berbayar, mengirimnya untuk diperiksa, atau menyetujui biaya layanan yang berubah, yaitu akun yang menyetujui, perannya di institusi, rincian biaya, waktunya, dan bahasa halaman saat itu;",
      "versi ketentuan yang berlaku saat Anda mendaftar lomba atau bergabung dengan tim;",
      "alamat email orang yang diundang ke institusi atau tim, termasuk yang belum punya akun;",
      "judul dan isi pemberitahuan di kotak masuk;",
      "catatan tindakan pada akun, institusi, dan lomba, beserta alasannya jika ada;",
      "nama berkas yang diunggah;",
      "ulasan lomba, nilainya, dan suara pada ulasan;",
      "daftar lomba yang Anda simpan.",
    ]);
  });

  it("calls hosts penyelenggara and never rekruter", () => {
    expect(renderPage()).not.toMatch(/rekruter/i);
  });

  it("§6 says who sees the name of the team member who sent a transfer proof", () => {
    expect(renderPage()).toContain(
      "Pada pendaftaran tim, nama anggota yang mengirim bukti transfer ditampilkan kepada " +
        "anggota tim lainnya dan kepada penyelenggara.",
    );
  });

  describe("§10, the contact persons a host lists for a competition", () => {
    it("says the contacts are public on the competition page and can appear in search engines", () => {
      expect(renderPage()).toContain(
        "Saat menerbitkan lomba, penyelenggara mencantumkan satu sampai sepuluh kontak " +
          "panitia, masing-masing dengan nama, nomor WhatsApp atau telepon, dan peran. Kontak itu " +
          "tampil untuk semua orang di halaman lomba tersebut, termasuk pengunjung yang belum " +
          "masuk, dan dapat muncul di mesin pencari. Penyelenggara hanya boleh mencantumkan orang " +
          "yang sudah setuju kontaknya tampil.",
      );
    });

    it("says the contact form fills the first row from the host's own sign-up number", () => {
      expect(renderPage()).toContain(
        "Formulir kontak mengisi baris pertama lebih dulu dengan nomor ponsel dari data " +
          "pendaftaran akun Anda, atau, jika tidak ada, dengan nomor ponsel dari pendaftaran " +
          "penyelenggara Anda yang sudah disetujui. Anda dapat mengubahnya sebelum menyimpan.",
      );
    });

    it("says a listed person can ask for removal and the contacts go with a deleted account", () => {
      const html = renderPage();

      expect(html).toContain(
        "Orang yang tercantum sebagai kontak panitia dapat meminta tim Lombakita menghapus " +
          "kontaknya lewat laporan pada halaman lomba. Jika sebuah akun dihapus, kontak " +
          "panitia yang memakai nomor ponsel dari pendaftaran penyelenggara akun itu yang sudah " +
          "disetujui, atau, untuk penyelenggara terverifikasi, dari pendaftaran penyelenggara " +
          "mana pun milik akun itu, dihapus dari setiap lomba yang memakainya.",
      );
      expect(html).not.toContain("pemilik atau staf");
    });

    it("says what the Isian AI button of the lomba form sends to Anthropic and keeps", () => {
      expect(renderPage()).toContain(
        "Saat penyelenggara memakai tombol Isian AI di formulir lomba, gambar poster " +
          "lombanya, dokumen yang diunggahnya, dan teks halaman situs yang ditautkannya " +
          "dikirim ke Anthropic untuk dibaca. Lombakita tidak menyimpan teks situs tersebut. " +
          "Dokumen dihapus setelah dibaca, atau paling lambat 2 hari setelah diunggah. Setiap " +
          "pembacaan dihitung dalam batas pemakaian yang sama dengan pembacaan di formulir repost.",
      );
    });

    it("says the winners of a published cabang are public with their rank and team members, and leave with a deleted account", () => {
      const html = renderPage();
      const paragraph =
        "Setelah hasil sebuah cabang diumumkan, nama peserta atau nama tim beserta nama anggota " +
        "tim yang ditandai penyelenggara sebagai pemenang, beserta peringkatnya, tampil di " +
        "halaman lomba untuk umum. Peringkat lain tidak ditampilkan. Jika akun pemenang " +
        "dihapus, namanya tidak lagi ditampilkan.";
      const sectionStart = html.indexOf('id="kontak-penyelenggara"');
      const sectionEnd = html.indexOf('id="data-penyelenggara-pemeriksaan-centang"');
      const section = html.slice(sectionStart, sectionEnd);

      expect(html).toContain(paragraph);
      expect(section).toContain(paragraph);
      expect(html).not.toContain("nama tim yang ditandai penyelenggara");
    });

    it("numbers the policy change clause 15", () => {
      const html = renderPage();

      expect(html).toContain(">15. Perubahan kebijakan<");
      expect(html).not.toContain(">14. Perubahan kebijakan<");
    });

    it("lists what is kept about competition info from other organisers", () => {
      const html = renderPage();

      expect(html).toContain(">13. Info lomba dari pihak lain<");
      expect(html).toContain(
        "Nama dan nomor kontak narahubung yang tercantum di unggahan publik penyelenggara dapat ditampilkan ulang. " +
          "Claude yang dihubungkan pengguna ke akunnya dapat membaca kontak itu dan poster yang " +
          "memuatnya, dan isinya dikirim ke Anthropic.",
      );
      expect(html).toContain(
        "Email dan alasan dalam permintaan penurunan disimpan untuk menindaklanjuti permintaan tersebut. Email dihapus otomatis setelah lewat 30 hari sejak permintaan diputuskan, sedangkan alasan dan keputusannya tetap disimpan.",
      );
      expect(html).toContain(
        "Dokumen yang dilampirkan pada klaim listing disimpan sampai akun pengunggah dihapus. " +
          "Dokumen yang diunggah tetapi tidak dilampirkan dihapus setelah 7 hari. Yang diunggah " +
          "sebelum 4 Januari 2027 disimpan sampai akun pengunggah dihapus.",
      );
      expect(html).toContain(
        "Akun yang membagikan info lomba tidak ditampilkan ke publik, tetapi tercatat untuk tim Lombakita.",
      );
    });

    it("names the day the daily deletion of claim documents starts from", () => {
      const sentence = `Yang diunggah sebelum ${startDayOf(CLAIM_DOCUMENT_PURGE_START)} disimpan sampai akun pengunggah dihapus.`;
      const automatic = listItemsAfter(renderPage(), "<strong>Dihapus otomatis.</strong>");

      expect(automatic.filter((item) => item.endsWith(sentence))).toHaveLength(1);
      expect(renderPage()).toContain(sentence);
    });

    it("names the day the daily deletion of unsent transfer proofs starts from", () => {
      const sentence = `Yang diunggah sebelum ${startDayOf(PAYMENT_PROOF_PURGE_START)} tetap disimpan.`;
      const automatic = listItemsAfter(renderPage(), "<strong>Dihapus otomatis.</strong>");

      expect(automatic.filter((item) => item.endsWith(sentence))).toHaveLength(1);
    });

    it("names the age at which an unsent transfer proof is deleted", () => {
      const days = UNSENT_PAYMENT_PROOF_PURGE_AGE_MS / (24 * 60 * 60 * 1000);
      const sentence = `bukti transfer yang diunggah tetapi tidak dikirim, ${days} hari setelah diunggah.`;
      const automatic = listItemsAfter(renderPage(), "<strong>Dihapus otomatis.</strong>");

      expect(automatic.filter((item) => item.startsWith(sentence))).toHaveLength(1);
    });

    it("names the age at which an unattached claim document is deleted", () => {
      const days = UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS / (24 * 60 * 60 * 1000);
      const sentence = `dokumen klaim listing yang diunggah tetapi tidak dilampirkan, ${days} hari setelah diunggah.`;
      const automatic = listItemsAfter(renderPage(), "<strong>Dihapus otomatis.</strong>");

      expect(automatic.filter((item) => item.startsWith(sentence))).toHaveLength(1);
    });

    it("says the transfer proofs that are kept are the ones that were sent", () => {
      expect(renderPage()).toContain(
        "termasuk bukti transfer dari percobaan sebelumnya. Yang dimaksud di sini adalah bukti " +
          "transfer yang sudah dikirim.",
      );
    });

    it("names the session cookie, the sign-in cookies and the language cookie", () => {
      expect(renderPage()).toContain(
        "Selain cookie sesi yang dijelaskan pada bagian 7, kami memakai cookie yang mengamankan " +
          "proses masuk dan cookie yang mengingat bahasa Anda paling lama satu tahun sejak " +
          "kunjungan terakhir Anda.",
      );
    });

    it("does not mention poster images sent to an AI service", () => {
      const html = renderPage();

      expect(html).not.toContain("penyedia layanan AI");
      expect(html).not.toContain("Gambar poster");
    });
  });

  describe("§11 and §12, what is kept of a host and of a report", () => {
    it("keeps a keyed record of a removed host for 2 years and shows staff the domain watch for 90 days", () => {
      const html = renderPage();

      expect(html).toContain(
        "Jika staf mencabut status tepercaya seorang penyelenggara, kami menyimpan sidik " +
          "berkunci dari email dan nomor ponsel akun itu, serta domain organisasinya, selama 2 " +
          "tahun sejak pencabutan, juga setelah akun itu dihapus. Email dan nomor aslinya tidak " +
          "ditulis di catatan ini, tetapi siapa pun yang memegang kuncinya dapat mencocokkan atau " +
          "menebaknya kembali. Catatan ini dipakai agar akun baru dengan email atau nomor yang " +
          "sama diperiksa staf sebelum lombanya tayang, dan dihapus lebih awal jika staf " +
          "memulihkan status tepercaya akun itu.",
      );
      expect(html).toContain(
        "Selama 90 hari setelah pencabutan itu, penyelenggara baru yang menjadi tepercaya lewat " +
          "email di domain organisasi yang sama ditampilkan kepada staf untuk diperiksa, dengan " +
          "nama, email akun dan email organisasinya. Lomba mereka tetap langsung tayang.",
      );
    });

    it("says what is kept for a tick through a social media profile link", () => {
      const html = renderPage();

      expect(html).toContain(
        "Untuk centang lewat media sosial, kami menyimpan tautan profil media sosial yang Anda " +
          "kirim agar dapat diperiksa staf.",
      );
      expect(html).not.toContain("Untuk centang lewat Instagram");
    });

    it("says what is kept of a confirmed Email organisasi and who sees it", () => {
      const html = renderPage();

      expect(html).toContain(
        "Jika Anda mengonfirmasi Email organisasi, kami menyimpan alamat itu, domainnya, dan " +
          "waktu konfirmasinya. Setiap kode yang kami kirim dicatat dalam bentuk teracak " +
          "bersama alamat tujuan, waktu pengiriman, dan jumlah percobaan yang salah, dan catatan " +
          "ini dihapus setelah lewat 24 jam, atau saat akun Anda dihapus. Email organisasi hanya " +
          "dipakai untuk menentukan status tepercaya dan centang institusi, dan hanya dilihat " +
          "staf Lombakita.",
      );
    });

    it("replaces a deleted reporter's note and keeps the report without identifying data", () => {
      const html = renderPage();

      expect(html).toContain(
        "Jika akun pelapor dihapus, catatan yang ditulisnya diganti dengan [dihapus], dan " +
          "laporannya tetap disimpan tanpa data yang mengidentifikasi pelapor.",
      );
    });
  });

  it("lists every section in the contents, in order, linked to its id", () => {
    const html = renderPage();
    const contents = html.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    const contentsHrefs = [...contents.matchAll(/<a href="#([^"]+)"/g)].map((match) => match[1]);
    const sectionIds = [...html.matchAll(/<h2 id="([^"]+)" class="section-title">/g)]
      .map((match) => match[1])
      .filter((id) => id !== "isi-kebijakan");
    const sectionCount = (html.match(/<section class="stack-md document-clause">/g) ?? []).length;

    expect(contentsHrefs).toEqual(sectionIds);
    expect(contentsHrefs).toHaveLength(sectionCount);
  });

  it("shows bullets on every unordered list and numbers on every ordered list", () => {
    const html = renderPage();
    const unorderedTags = html.match(/<ul[^>]*>/g) ?? [];
    const orderedTags = html.match(/<ol[^>]*>/g) ?? [];

    expect(unorderedTags.length).toBeGreaterThan(0);
    for (const tag of unorderedTags) {
      expect(tag).toMatch(/class="[^"]*\bbullet-list\b[^"]*"/);
    }
    expect(orderedTags.length).toBeGreaterThan(0);
    for (const tag of orderedTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });
});
