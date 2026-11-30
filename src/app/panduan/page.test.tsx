// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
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

import GuidePage, { metadata } from "@/app/panduan/page";
import { COMPETITION_GUIDELINES_INTRO } from "@/components/competitions/competition-guidelines-list";
import { COMPANY } from "@/config/company";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";

// The exact pin makes any added, removed, reworded or reordered block fail. The guideline lines
// come from the guidelines module, so an approved wording change edits the module only.
const EXPECTED_PAGE_BLOCKS = [
  "Panduan Lombakita",
  "Cara kerja Lombakita untuk peserta dan penyelenggara, dari membuat akun hingga kompetisi selesai.",
  "Isi panduan",
  "Langkah pertama",
  "Untuk peserta",
  "Menjadi penyelenggara",
  "Status terpercaya dan pemeriksaan staf",
  "Ruang kerja",
  "Centang ruang kerja",
  "Pedoman kompetisi",
  "Melaporkan kompetisi",
  "Saat kompetisi diperiksa staf",
  "Bantuan",
  "Langkah pertama",
  "Untuk peserta",
  "Buat akun dengan email atau akun Google, lalu lengkapi nama lengkap, nomor ponsel, status saat ini, dan tanggal lahir.",
  "Cari kompetisi di halaman Kompetisi dan simpan kompetisi yang Anda minati.",
  "Baca persyaratan dan biaya di halaman kompetisi, lalu tekan Daftar kompetisi sebagai individu atau tim.",
  "Untuk kompetisi berbayar, transfer biaya ke rekening penyelenggara, lalu unggah bukti transfer Anda.",
  "Kirim dokumen dan karya yang diminta penyelenggara, lalu pantau hasilnya di dasbor Anda.",
  "Untuk penyelenggara",
  "Gunakan akun yang sama untuk membuka ruang kerja penyelenggara.",
  "Konfirmasi Email organisasi jika Anda memilikinya. Langkah ini boleh dilewati.",
  "Buat ruang kerja.",
  "Buat draf kompetisi dalam lima langkah, lalu tekan Terbitkan.",
  "Jika akun Anda belum terpercaya, kompetisi pertama Anda akan diperiksa oleh staf Lombakita dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Untuk kompetisi berbayar, dapatkan centang ruang kerja lebih dulu.",
  "Untuk peserta",
  "Cari kompetisi di halaman Kompetisi, saring menurut topik, penyelenggara, dan tenggat, lalu simpan kompetisi yang Anda minati agar mudah ditemukan kembali.",
  "Anda dapat mendaftar sebagai individu atau sebagai tim, sesuai ketentuan penyelenggara. Untuk tim, kapten membuat tim, mengundang anggota, lalu mendaftarkan tim tersebut. Kapten dapat menyerahkan peran kapten kepada anggota tim sampai pendaftaran ditutup. Anggota itu menjadi kapten setelah menerima tawaran di Kotak masuk.",
  "Untuk kompetisi berbayar, transfer biaya langsung ke rekening penyelenggara atau bayar melalui QRIS, lalu unggah bukti transfer di halaman pendaftaran. Bukti tersebut diperiksa oleh penyelenggara, bukan oleh Lombakita. Lombakita tidak menampung uang pendaftaran.",
  "Untuk tim, biaya dibayar satu kali untuk seluruh tim. Anggota tim mana pun dapat mengirim bukti transfer, dan seluruh anggota dapat melihat siapa yang mengirimnya.",
  "Setiap pembayaran memiliki batas waktu. Batas waktu tidak berjalan selama bukti transfer Anda diperiksa. Jika batas waktu terlewati tanpa pembayaran yang diterima, pendaftaran dibatalkan secara otomatis.",
  "Baca ketentuan lengkap pembayaran di Syarat & Ketentuan bagian 5 sampai 7.",
  "Anda dapat membatalkan pendaftaran sendiri jika penyelenggara mengizinkannya, sampai batas hari sebelum acara yang ditentukan penyelenggara. Pendaftaran berbayar tidak dapat dibatalkan sendiri setelah bukti transfer terkirim.",
  "Penyelenggara dapat meminta dokumen pendukung sesuai persyaratan kompetisi. Unggahan dokumen ditutup saat acara dimulai.",
  "Unggah karya Anda di halaman pendaftaran. Anda dapat menggantinya sampai batas pengumpulan berakhir. Karya yang ada saat itu adalah karya yang dinilai, dan setiap unggahan dikonfirmasi lewat Kotak masuk dan email.",
  "Jika penyelenggara menetapkan jumlah peserta minimum, kompetisi hanya dipastikan berjalan jika jumlah itu tercapai saat pendaftaran ditutup. Setelah pendaftaran ditutup, pendaftaran tidak dapat dibatalkan sendiri.",
  "Penyelenggara dapat menghapus peserta sampai acara dimulai, dengan alasan yang ditampilkan kepada Anda. Peserta yang dihapus tidak dapat mendaftar lagi pada kompetisi tersebut.",
  "Hasil lomba yang sudah diumumkan tampil di Dasbor kandidat. Kabar tentang pendaftaran Anda dikirim ke Kotak masuk dan email Anda.",
  "Ulasan dapat diberikan oleh peserta terkonfirmasi setelah hasil diumumkan.",
  "Menjadi penyelenggara",
  "Satu akun cukup untuk mengikuti sekaligus menyelenggarakan kompetisi.",
  "Untuk mulai menyelenggarakan kompetisi, buka ruang kerja dari akun Anda. Nama dan nomor ponsel diambil dari data akun, sehingga Anda hanya diminta mengisi Email organisasi, dan langkah ini boleh dilewati.",
  "Jika Anda mengisi Email organisasi, kami mengirim kode 6 angka ke alamat tersebut. Kode berlaku 10 menit. Masukkan kode itu untuk mengonfirmasi alamat Anda.",
  "Pilih 1 sampai 5 topik untuk setiap kompetisi. Topik pertama tampil sebagai label utama.",
  "Daftar dokumen yang Anda perlukan dari peserta dapat diisi pada langkah Peserta. Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Sejak pendaftaran ditutup sampai acara dimulai, Anda tidak dapat meminta dokumen baru, tetapi peserta tetap dapat mengunggah dokumen yang diminta sebelum pendaftaran ditutup.",
  "Anda dapat menghapus peserta dengan alasan sampai acara dimulai, dan membatalkan penghapusan dalam 24 jam selama pendaftaran belum ditutup.",
  "Tanggal tutup pendaftaran kompetisi yang sudah terbit tidak dapat dimundurkan.",
  "Status terpercaya dan pemeriksaan staf",
  "Kompetisi dari penyelenggara terpercaya langsung tayang saat diterbitkan. Akun Anda langsung terpercaya jika memenuhi salah satu ketentuan berikut:",
  "Anda mengonfirmasi Email organisasi pada domain organisasi.",
  "Email akun Anda sudah terkonfirmasi dan berada pada domain organisasi.",
  "Ruang kerja Anda mendapat centang lewat media sosial atau dokumen.",
  "Jika Email organisasi atau email akun Anda memakai layanan gratis seperti Gmail, Yahoo, atau Outlook, atau email sekali pakai, kompetisi pertama Anda diperiksa secara manual oleh staf Lombakita.",
  "Satu Email organisasi hanya dapat dipakai untuk satu akun.",
  "Selama akun Anda belum terpercaya, kompetisi yang Anda terbitkan dikirim ke staf Lombakita untuk diperiksa terlebih dahulu.",
  "Staf memeriksa kompetisi pertama Anda beserta nama dan nomor ponsel Anda, dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Jika disetujui, kompetisi tersebut tayang dan akun Anda menjadi terpercaya.",
  "Jika ditolak, staf menyebutkan pedoman kompetisi yang belum dipenuhi beserta catatannya. Perbaiki draf, lalu kirim kembali.",
  "Anggota ruang kerja yang pemiliknya terpercaya dapat langsung menerbitkan kompetisi di ruang kerja tersebut. Anggota dengan peran staf juga dapat menerbitkan kompetisi berbayar.",
  "Staf Lombakita dapat mencabut status terpercaya dengan alasan yang dicatat. Kompetisi yang sudah tayang tetap tayang dan tetap dapat Anda jalankan, termasuk memeriksa bukti transfer, mengirim pengumuman, dan mengisi hasil. Judul, deskripsi, hadiah, biaya, dan jadwalnya tidak dapat diubah lagi, dan kompetisi berikutnya diperiksa staf terlebih dahulu.",
  "Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa staf sebelum kompetisinya tayang.",
  `Keberatan atas pencabutan dapat dikirim ke ${COMPANY.supportEmail}.`,
  "Ruang kerja",
  "Kompetisi diterbitkan melalui ruang kerja, dan semua ruang kerja bekerja dengan cara yang sama.",
  "Satu akun dapat memiliki paling banyak 3 ruang kerja.",
  "Nama ruang kerja terpisah dari nama pengguna Anda.",
  "Pemilik ruang kerja dapat mengundang pemilik, staf, dan anggota lain.",
  "Setiap ruang kerja yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di mesin pencari.",
  "Sebelum akun Anda dihapus, ruang kerja yang masih memiliki anggota lain perlu diserahkan terlebih dahulu kepada pemilik lain. Ruang kerja yang hanya Anda kelola dianonimkan, dan kompetisinya disimpan sebagai catatan tanpa ditampilkan kepada umum.",
  "Centang ruang kerja",
  "Centang menunjukkan bahwa ruang kerja tersebut benar milik organisasi yang namanya dipakai. Kompetisi gratis dapat tayang tanpa centang, sedangkan kompetisi berbayar membutuhkan centang. Centang diperoleh melalui salah satu jalur berikut:",
  "Email organisasi: centang langsung diberikan jika domain Email organisasi pemilik sama dengan domain situs web resmi ruang kerja.",
  "Media sosial: pasang tautan ke halaman ruang kerja Anda di Lombakita pada bio akun media sosial resmi organisasi (Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads), atau pada halaman tautan seperti Linktree atau lynk.id yang tercantum di bio tersebut. Tautan ke beranda Lombakita tidak berlaku. Staf memeriksanya dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Dokumen: unggah dokumen organisasi untuk diperiksa staf.",
  "Mengubah situs web atau nama ruang kerja yang bercentang akan menghapus centangnya sampai ruang kerja tersebut lolos pemeriksaan kembali. Anda akan diberi tahu sebelum perubahan disimpan.",
  "Untuk centang melalui Email organisasi, staf dapat memeriksa nama ruang kerja sebelum kompetisi berbayar pertamanya tayang, saat ada laporan, atau saat ada keluhan dari organisasi yang namanya dipakai.",
  "Staf kemudian dapat meminta bukti nama dalam 28 hari, dengan pengingat 7 hari sebelum batas waktunya. Jika bukti tidak dikirim, centang hilang secara otomatis pada hari ke-29.",
  "Keluhan dari pemilik sah nama tersebut memungkinkan staf bertindak lebih cepat.",
  "Pedoman kompetisi",
  COMPETITION_GUIDELINES_INTRO,
  ...COMPETITION_GUIDELINES.map((guideline) => guideline.text),
  "Melaporkan kompetisi",
  "Akun yang sudah masuk dapat menekan Laporkan di halaman kompetisi, satu kali untuk setiap kompetisi.",
  "Pilih alasan Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya. Alasan Lainnya wajib disertai catatan.",
  "Penyelenggara tidak dapat melaporkan kompetisinya sendiri.",
  "Laporan dibaca oleh staf Lombakita, dan penyelenggara tidak diberi tahu identitas pelapor.",
  "Staf menutup laporan atau membekukan kompetisi untuk diperiksa.",
  "Saat kompetisi diperiksa staf",
  "Staf dapat membekukan kompetisi yang diduga melanggar pedoman kompetisi. Selama pemeriksaan:",
  "Pengunjung tetap dapat membuka halaman kompetisi dengan pemberitahuan Sedang diperiksa. Kompetisi tidak tampil di daftar dan pencarian, dan pendaftaran baru ditutup sementara.",
  "Peserta tetap terdaftar dan diminta menunda transfer. Unggahan dokumen dan karya dijeda, tetapi berkas yang sudah dikirim tetap tersimpan. Batas hari pembatalan sebelum acara tidak berlaku selama pemeriksaan.",
  "Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer yang sudah dikirim.",
  "Setelah pemeriksaan:",
  "Staf menargetkan keputusan paling lambat 7 hari: mencabut pembekuan atau membatalkan kompetisi karena penipuan.",
  "Jika pembekuan dicabut, kompetisi langsung kembali seperti semula.",
  "Jika ada tanggal yang terlewat selama pemeriksaan, kompetisi tetap terbit tetapi tidak tampil di daftar dan belum menerima pendaftaran baru sampai penyelenggara memperbarui jadwal lalu menekan Tampilkan lagi.",
  "Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak jumlah hari pembekuan.",
  "Jika penipuan terbukti, staf membatalkan kompetisi tersebut. Semua pendaftaran dibatalkan, tim dibubarkan, ruang kerja penyelenggaranya ditangguhkan, dan kompetisi lain dari ruang kerja itu yang masih berjalan ikut dibekukan.",
  "Halaman kompetisi kemudian menyatakan bahwa kompetisi tersebut dibatalkan oleh Lombakita karena melanggar pedoman kompetisi.",
  "Uang yang sudah ditransfer berada pada penyelenggara, bukan pada Lombakita. Peserta yang sudah membayar sebaiknya menyimpan bukti transfer, melaporkan transfer tersebut ke bank masing-masing, dan menghubungi staf Lombakita melalui halaman Kontak jika membutuhkan bantuan.",
  "Bantuan",
  "Pertanyaan tentang sebuah kompetisi, seperti jadwal, biaya, penilaian, atau hasil, dijawab oleh penyelenggaranya melalui kontak di halaman kompetisi.",
  `Untuk pertanyaan kepada Lombakita, kirim email ke ${COMPANY.supportEmail} atau buka halaman Kontak.`,
  "Aturan lengkap tersedia di Syarat & Ketentuan dan Kebijakan Privasi.",
];

const BLOCK_TAGS = "h1|h2|h3|p|li";

const SECTION_IDS = [
  "langkah-pertama",
  "peserta",
  "penyelenggara",
  "tepercaya",
  "ruang-kerja",
  "centang",
  "pedoman",
  "laporan",
  "pemeriksaan",
  "bantuan",
];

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
    /<\/?(?:h1|h2|h3|p|li|ol|ul|nav|section|div|main)\b[^>]*>/g,
    " ",
  );
  return textOfMarkup(withBlockBreaks);
}

function countOccurrences(html: string, fragment: string): number {
  return html.split(fragment).length - 1;
}

const html = renderToStaticMarkup(GuidePage());

describe("GuidePage", () => {
  it("renders exactly the expected blocks, in order", () => {
    expect(renderedBlocksOf(html)).toEqual(EXPECTED_PAGE_BLOCKS);
  });

  it("renders no visible text outside the expected blocks", () => {
    expect(visibleTextOf(html)).toBe(EXPECTED_PAGE_BLOCKS.join(" "));
  });

  it("sets every ordered list in the prose-list class so its numerals show", () => {
    const openingTags = html.match(/<ol[^>]*>/g) ?? [];

    expect(openingTags.length).toBeGreaterThan(0);
    for (const tag of openingTags) {
      expect(tag).toMatch(/class="[^"]*\bprose-list\b[^"]*"/);
    }
  });

  it("sets every bulleted list in the bullet-list class so its bullets show", () => {
    const openingTags = html.match(/<ul[^>]*>/g) ?? [];

    expect(openingTags.length).toBeGreaterThan(0);
    for (const tag of openingTags) {
      expect(tag).toMatch(/class="[^"]*\bbullet-list\b[^"]*"/);
    }
  });

  it("divides its sections", () => {
    const contentDivTag = html.match(/<div class="page-shell[^"]*"[^>]*>/)?.[0] ?? "";

    expect(contentDivTag).toMatch(/class="[^"]*\bdocument-page-divided\b[^"]*"/);
  });

  it("bolds each action name it tells the reader to press", () => {
    expect(html).toContain("<strong>Daftar kompetisi</strong>");
    expect(html).toContain("<strong>Terbitkan</strong>");
    expect(html).toContain("<strong>Laporkan</strong>");
    expect(html).toContain("<strong>Tampilkan lagi</strong>");
    expect(countOccurrences(html, "<strong>")).toBe(4);
  });

  it("gives every entry of the table of contents exactly one target on the page", () => {
    const allIds = ["isi", ...SECTION_IDS];

    for (const id of allIds) {
      expect(countOccurrences(html, ` id="${id}"`)).toBe(1);
    }
    for (const id of SECTION_IDS) {
      expect(html).toMatch(new RegExp(`<a href="#${id}">`));
    }
  });

  it("links the pages it names", () => {
    expect(html).toContain(
      '<a href="/syarat-ketentuan#biaya-pendaftaran">Syarat &amp; Ketentuan bagian 5 sampai 7</a>',
    );
    expect(html).toContain('<a href="#centang">centang ruang kerja</a>');
    expect(html).toContain('<a href="#centang">centang</a>');
    expect(html).toContain('<a href="/kontak">Kontak</a>');
    expect(html).toContain('<a href="/syarat-ketentuan">Syarat &amp; Ketentuan</a>');
    expect(html).toContain('<a href="/kebijakan-privasi">Kebijakan Privasi</a>');
  });

  it("links the support email twice as a mailto link", () => {
    expect(html).toContain(`<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>`);
    expect(html.split(COMPANY.supportEmail)).toHaveLength(5);
  });

  it("declares its metadata", () => {
    expect(metadata.title).toBe("Panduan · Lombakita");
    expect(metadata.description).toBe(
      "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar kompetisi, menerbitkan kompetisi, status terpercaya, centang ruang kerja, dan pedoman kompetisi.",
    );
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("/panduan");
    expect(metadata.openGraph).toMatchObject({ url: "/panduan", type: "website" });
  });
});
