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
  "Cara kerja Lombakita untuk peserta dan penyelenggara, dari membuat akun sampai kompetisi selesai.",
  "Isi panduan",
  "Langkah pertama",
  "Untuk peserta",
  "Menjadi penyelenggara",
  "Status tepercaya dan pemeriksaan staf",
  "Ruang kerja",
  "Centang ruang kerja",
  "Pedoman kompetisi",
  "Melaporkan kompetisi",
  "Saat kompetisi diperiksa staf",
  "Bantuan",
  "Langkah pertama",
  "Untuk peserta",
  "Buat akun dengan email atau akun Google, lalu isi nama lengkap, nomor ponsel, status saat ini, dan tanggal lahir.",
  "Cari kompetisi di halaman Kompetisi dan simpan yang menarik.",
  "Baca persyaratan dan biaya di halaman kompetisi, lalu tekan Daftar kompetisi sebagai individu atau tim.",
  "Jika kompetisinya berbayar, transfer ke rekening penyelenggara lalu unggah bukti transfermu.",
  "Kirim dokumen dan karya yang diminta, lalu lihat hasilnya di dasbormu.",
  "Untuk penyelenggara",
  "Dengan akun yang sama, tekan Buka ruang kerja atau buka Dasbor penyelenggara.",
  "Di langkah Mulai menyelenggarakan kompetisi, konfirmasi Email organisasi jika Anda punya. Langkah ini boleh dilewati.",
  "Buat ruang kerja.",
  "Buat draf kompetisi dalam lima langkah, lalu tekan Terbitkan.",
  "Jika akun Anda belum tepercaya, kompetisi pertama diperiksa staf dulu. Perkiraan 1x24 jam pada hari kerja.",
  "Untuk kompetisi berbayar, dapatkan centang ruang kerja lebih dulu.",
  "Untuk peserta",
  "Cari kompetisi di halaman Kompetisi, saring menurut kategori, penyelenggara, dan tenggat, lalu simpan kompetisi yang menarik agar mudah ditemukan lagi.",
  "Kamu bisa mendaftar sebagai individu atau sebagai tim, sesuai yang dibuka penyelenggara. Untuk tim, kapten membuat tim, mengundang anggota, lalu mendaftarkan tim itu.",
  "Jika kompetisinya berbayar, transfer langsung ke rekening penyelenggara atau bayar lewat QRIS, lalu unggah bukti transfermu di halaman pendaftaran. Penyelenggara yang memeriksa bukti itu, bukan Lombakita. Lombakita tidak menampung uang pendaftaran.",
  "Setiap pembayaran punya batas waktu. Batas itu tidak berjalan selama bukti transfermu diperiksa. Jika batas waktu lewat tanpa pembayaran yang diterima, pendaftaran dibatalkan otomatis. Rinciannya ada di Syarat & Ketentuan bagian 5 sampai 7.",
  "Kamu bisa membatalkan pendaftaranmu sendiri jika penyelenggara mengizinkannya, sampai batas hari sebelum acara yang ditentukan penyelenggara. Setelah bukti transfer terkirim, pendaftaran berbayar tidak bisa kamu batalkan sendiri.",
  "Penyelenggara bisa meminta dokumen, misalnya kartu pelajar. Unggah dokumen dan karyamu di halaman pendaftaran, lalu tekan Finalisasi submission saat karyamu siap dinilai. Karya yang sudah difinalisasi tidak dapat diubah.",
  "Hasil lomba yang sudah diumumkan tampil di Dasbor kandidat. Kabar tentang pendaftaranmu masuk ke Kotak masuk dan emailmu.",
  "Menjadi penyelenggara",
  "Satu akun cukup untuk mengikuti dan menyelenggarakan kompetisi. Anda tidak perlu membuat akun kedua.",
  "Buka langkah Mulai menyelenggarakan kompetisi lewat tombol Buka ruang kerja di beranda atau lewat Dasbor penyelenggara. Nama dan nomor ponsel Anda diambil dari data pendaftaran akun, jadi langkah ini hanya menanyakan Email organisasi, dan Email organisasi boleh dilewati.",
  "Jika Anda mengisi Email organisasi, kami mengirim kode 6 angka ke alamat itu. Kode berlaku 10 menit. Masukkan kode itu untuk mengonfirmasi alamatnya.",
  "Status tepercaya dan pemeriksaan staf",
  "Kompetisi dari penyelenggara tepercaya langsung tayang saat diterbitkan. Akun Anda langsung tepercaya dalam salah satu keadaan berikut:",
  "Anda mengonfirmasi Email organisasi pada domain organisasi.",
  "Email akun Anda sudah terkonfirmasi dan berada pada domain organisasi.",
  "Ruang kerja Anda mendapat centang lewat Instagram atau dokumen.",
  "Email dari layanan gratis seperti Gmail, Yahoo, dan Outlook, serta email sekali pakai, tidak dihitung. Satu Email organisasi hanya dapat dipakai untuk satu akun.",
  "Selama akun Anda belum tepercaya, tombol terbit bertuliskan Kirim untuk diperiksa. Staf memeriksa kompetisi pertama Anda beserta nama dan nomor ponsel Anda, dengan perkiraan 1x24 jam pada hari kerja. Jika disetujui, kompetisi itu tayang dan akun Anda menjadi tepercaya. Jika ditolak, staf menyebut pedoman kompetisi yang belum dipenuhi beserta catatan. Perbaiki draf lalu kirim lagi, tanpa batas jumlah pengiriman.",
  "Anggota ruang kerja yang pemiliknya tepercaya langsung dapat menerbitkan kompetisi di ruang kerja itu. Anggota dengan peran staf juga dapat menerbitkan kompetisi berbayar.",
  "Staf Lombakita dapat mencabut status tepercaya dengan alasan yang dicatat. Kompetisi yang sudah tayang tetap tayang dan tetap dapat Anda jalankan, termasuk memeriksa bukti transfer, mengirim pengumuman, dan mengisi hasil. Judul, deskripsi, hadiah, biaya, dan jadwalnya tidak dapat Anda ubah lagi, dan kompetisi berikutnya diperiksa staf dulu.",
  `Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa staf sebelum kompetisinya tayang. Keberatan atas pencabutan dapat dikirim ke ${COMPANY.supportEmail}.`,
  "Ruang kerja",
  "Kompetisi diterbitkan lewat ruang kerja, dan semua ruang kerja bekerja dengan cara yang sama. Jenisnya, yaitu Pribadi, Perusahaan, Yayasan, Universitas, atau Organisasi kampus, hanya label. Bedanya satu: ruang kerja Pribadi mendapat centang lewat Email organisasi atau Instagram, tidak lewat dokumen.",
  "Satu akun dapat memiliki paling banyak 3 ruang kerja. Nama ruang kerja terpisah dari nama pengguna Anda. Pemilik ruang kerja dapat mengundang pemilik, staf, dan anggota lain.",
  "Setiap ruang kerja yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di mesin pencari.",
  "Sebelum akun Anda dihapus, ruang kerja yang masih memiliki anggota lain perlu diserahkan dulu kepada pemilik lain. Ruang kerja yang hanya Anda kelola dianonimkan, dan kompetisinya disimpan sebagai catatan tanpa tampil untuk umum.",
  "Centang ruang kerja",
  "Centang menunjukkan bahwa ruang kerja itu benar milik organisasi yang namanya dipakai. Kompetisi gratis dapat tayang tanpa centang. Kompetisi berbayar membutuhkan centang. Centang didapat lewat salah satu jalur berikut:",
  "Email organisasi: langsung, jika domain Email organisasi pemilik sama dengan domain situs web resmi ruang kerja.",
  "Instagram: pasang tautan ke halaman ruang kerja di Lombakita pada bio Instagram resmi organisasi, atau di halaman tautan seperti Linktree atau lynk.id yang ada di bio itu. Tautan ke beranda Lombakita tidak dihitung. Staf memeriksanya dengan perkiraan 1x24 jam pada hari kerja.",
  "Dokumen: unggah dokumen organisasi untuk diperiksa staf.",
  "Mengubah situs web atau nama ruang kerja yang bercentang menghapus centangnya sampai ruang kerja itu lolos lagi. Halaman pengaturan memberi tahu hal ini sebelum perubahan disimpan.",
  "Untuk centang lewat Email organisasi, staf dapat memeriksa nama ruang kerja sebelum kompetisi berbayar pertamanya tayang, saat ada laporan, atau saat ada keluhan dari organisasi yang namanya dipakai. Staf lalu dapat meminta bukti nama dalam 28 hari, dengan pengingat 7 hari sebelum batasnya. Jika bukti tidak dikirim, centang hilang dengan sendirinya pada hari ke-29. Keluhan dari pemilik sah nama itu memungkinkan staf bertindak lebih cepat.",
  "Pedoman kompetisi",
  COMPETITION_GUIDELINES_INTRO,
  ...COMPETITION_GUIDELINES.map((guideline) => guideline.text),
  "Melaporkan kompetisi",
  "Akun yang sudah masuk dapat menekan Laporkan di halaman kompetisi, satu kali untuk setiap kompetisi. Pilih alasan Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya. Alasan Lainnya wajib disertai catatan.",
  "Penyelenggara tidak dapat melaporkan kompetisinya sendiri. Laporan dibaca staf Lombakita, dan penyelenggara tidak diberi tahu siapa yang melapor. Staf menutup laporan itu atau membekukan kompetisinya untuk diperiksa.",
  "Saat kompetisi diperiksa staf",
  "Staf dapat membekukan kompetisi yang diduga melanggar pedoman kompetisi. Selama pemeriksaan:",
  "Pengunjung tetap dapat membuka halaman kompetisi dengan pemberitahuan Sedang diperiksa. Kompetisi itu tidak tampil di daftar dan pencarian, dan pendaftaran baru ditutup sementara.",
  "Peserta tetap terdaftar dan diminta tidak mentransfer dulu. Unggahan dokumen dan karya dijeda, tetapi berkas yang sudah dikirim tetap tersimpan. Batas hari pembatalan sebelum acara tidak berlaku selama pemeriksaan.",
  "Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer yang sudah dikirim.",
  "Staf menargetkan keputusan paling lambat 7 hari: mencabut pembekuan, atau membatalkan kompetisi karena penipuan.",
  "Jika pembekuan dicabut, kompetisi langsung kembali seperti semula. Jika ada tanggal yang terlewat selama pemeriksaan, kompetisi tetap terbit tetapi tidak tampil di daftar dan belum menerima pendaftaran baru sampai penyelenggara memperbarui jadwal lalu menekan Tampilkan lagi. Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak hari pembekuan.",
  "Jika penipuan terbukti, staf membatalkan kompetisi itu. Semua pendaftaran dibatalkan, tim dibubarkan, ruang kerja penyelenggaranya ditangguhkan, dan kompetisi lain dari ruang kerja itu yang masih berjalan ikut dibekukan. Halaman kompetisi lalu menyebut bahwa kompetisi itu dibatalkan oleh Lombakita karena melanggar pedoman kompetisi.",
  "Uang yang sudah ditransfer ada pada penyelenggara, bukan pada Lombakita. Peserta yang sudah membayar sebaiknya menyimpan bukti transfer, melaporkan transfer itu ke banknya, dan menghubungi staf Lombakita lewat halaman Kontak jika butuh bantuan.",
  "Bantuan",
  "Pertanyaan tentang sebuah kompetisi, seperti jadwal, biaya, penilaian, atau hasil, dijawab oleh penyelenggaranya lewat kontak di halaman kompetisi.",
  `Untuk pertanyaan kepada Lombakita, kirim email ke ${COMPANY.supportEmail} atau buka halaman Kontak.`,
  "Aturan lengkap ada di Syarat & Ketentuan dan Kebijakan Privasi.",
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
      "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar kompetisi, menerbitkan kompetisi, status tepercaya, centang ruang kerja, dan pedoman kompetisi.",
    );
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("/panduan");
    expect(metadata.openGraph).toMatchObject({ url: "/panduan", type: "website" });
  });
});
