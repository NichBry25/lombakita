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

import GuidePage, { generateMetadata } from "@/app/panduan/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { COMPETITION_GUIDELINES_INTRO } from "@/components/competitions/competition-guidelines-list";
import { COMPANY } from "@/config/company";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";
import { readRequestLanguage } from "@/server/language/request-language";

// The exact pin makes any added, removed, reworded or reordered block fail. The guideline lines
// come from the guidelines module, so an approved wording change edits the module only.
const EXPECTED_PAGE_BLOCKS = [
  "Panduan Lombakita",
  "Cara kerja Lombakita untuk peserta dan penyelenggara, dari membuat akun hingga lomba selesai.",
  "Isi panduan",
  "Langkah pertama",
  "Untuk peserta",
  "Menjadi penyelenggara",
  "Status tepercaya dan pemeriksaan staf",
  "Institusi",
  "Centang institusi",
  "Pedoman lomba",
  "Melaporkan lomba",
  "Saat lomba diperiksa staf",
  "Bantuan",
  "Langkah pertama",
  "Untuk peserta",
  "Buat akun dengan email atau akun Google, lalu lengkapi nama lengkap, nomor ponsel, status saat ini, dan tanggal lahir.",
  "Cari lomba di halaman Lomba dan simpan lomba yang Anda minati.",
  "Baca persyaratan dan biaya di halaman lomba, lalu tekan Daftar lomba sebagai individu atau tim.",
  "Untuk lomba berbayar, transfer biaya ke rekening penyelenggara, lalu unggah bukti transfer Anda.",
  "Kirim dokumen dan karya yang diminta penyelenggara, lalu pantau hasilnya di dasbor Anda.",
  "Untuk penyelenggara",
  "Gunakan akun yang sama untuk membuka institusi penyelenggara.",
  "Konfirmasi email organisasi jika Anda memilikinya. Langkah ini boleh dilewati.",
  "Buat institusi.",
  "Buat draf lomba dalam lima langkah, lalu tekan Terbitkan.",
  "Jika akun Anda belum tepercaya, lomba pertama Anda akan diperiksa oleh staf Lombakita dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Untuk lomba berbayar, dapatkan centang institusi lebih dulu.",
  "Untuk peserta",
  "Cari lomba di halaman Lomba, saring menurut topik, penyelenggara, dan tenggat, lalu simpan lomba yang Anda minati agar mudah ditemukan kembali.",
  "Anda dapat mendaftar sebagai individu atau sebagai tim, sesuai ketentuan penyelenggara. Untuk tim, kapten membuat tim, mengundang anggota, lalu mendaftarkan tim tersebut. Kapten dapat menyerahkan peran kapten kepada anggota tim sampai pendaftaran ditutup. Anggota itu menjadi kapten setelah menerima tawaran di kotak masuk.",
  "Untuk lomba berbayar, transfer biaya langsung ke rekening penyelenggara atau bayar melalui QRIS, lalu unggah bukti transfer di halaman pendaftaran. Bukti tersebut diperiksa oleh penyelenggara, bukan oleh Lombakita. Lombakita tidak menampung uang pendaftaran.",
  "Untuk tim, biaya dibayar satu kali untuk seluruh tim. Anggota tim mana pun dapat mengirim bukti transfer, dan seluruh anggota dapat melihat siapa yang mengirimnya.",
  "Setiap pembayaran memiliki batas waktu. Batas waktu tidak berjalan selama bukti transfer Anda diperiksa. Jika bukti ditolak atau dibatalkan, batas waktu lama diganti dengan 24 jam yang baru, paling lambat sampai acara dimulai. Jika batas waktu terlewati tanpa pembayaran yang diterima, pendaftaran dibatalkan secara otomatis.",
  "Baca ketentuan lengkap pembayaran di Syarat & Ketentuan bagian 5 sampai 7.",
  "Anda dapat membatalkan pendaftaran sendiri jika penyelenggara mengizinkannya, sampai batas hari sebelum acara yang ditentukan penyelenggara. Pendaftaran berbayar tidak dapat dibatalkan sendiri setelah bukti transfer terkirim.",
  "Penyelenggara dapat meminta dokumen pendukung sesuai persyaratan lomba. Unggahan dokumen ditutup saat acara dimulai.",
  "Unggah karya Anda di halaman pendaftaran. Anda dapat menggantinya sampai batas pengumpulan berakhir. Karya yang ada saat itu adalah karya yang dinilai, dan setiap unggahan dikonfirmasi lewat kotak masuk dan email.",
  "Jika penyelenggara menetapkan jumlah peserta minimum, lomba hanya dipastikan berjalan jika jumlah itu tercapai saat pendaftaran ditutup. Pendaftaran yang belum dibayar sampai batas waktu pembayarannya tidak ikut dihitung. Setelah pendaftaran ditutup, pendaftaran tidak dapat dibatalkan sendiri.",
  "Penyelenggara dapat menghapus peserta sampai acara dimulai, dengan alasan yang ditampilkan kepada Anda. Peserta yang dihapus tidak dapat mendaftar lagi pada lomba tersebut.",
  "Hasil lomba yang sudah diumumkan tampil di Dasbor kandidat. Kabar tentang pendaftaran Anda dikirim ke kotak masuk dan email Anda.",
  "Ulasan dapat diberikan oleh peserta terkonfirmasi setelah hasil diumumkan.",
  "Menjadi penyelenggara",
  "Satu akun cukup untuk mengikuti sekaligus menyelenggarakan lomba.",
  "Untuk mulai menyelenggarakan lomba, buka institusi dari akun Anda. Nama dan nomor ponsel diambil dari data akun, sehingga Anda hanya diminta mengisi Email organisasi, dan langkah ini boleh dilewati.",
  "Jika Anda mengisi Email organisasi, kami mengirim kode 6 angka ke alamat tersebut. Kode berlaku 10 menit. Masukkan kode itu untuk mengonfirmasi alamat Anda.",
  "Pilih 1 sampai 5 topik untuk setiap lomba. Topik pertama tampil sebagai label utama.",
  "Daftar dokumen yang Anda perlukan dari peserta dapat diisi pada langkah Peserta. Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Sejak pendaftaran ditutup sampai acara dimulai, Anda tidak dapat meminta dokumen baru, tetapi peserta tetap dapat mengunggah dokumen yang diminta sebelum pendaftaran ditutup.",
  "Anda dapat menghapus peserta dengan alasan sampai acara dimulai, dan membatalkan penghapusan dalam 24 jam selama pendaftaran belum ditutup.",
  "Tanggal tutup pendaftaran lomba yang sudah terbit tidak dapat dimundurkan.",
  "Status tepercaya dan pemeriksaan staf",
  "Lomba dari penyelenggara tepercaya langsung tayang saat diterbitkan. Akun Anda langsung tepercaya jika memenuhi salah satu ketentuan berikut:",
  "Anda mengonfirmasi email organisasi pada domain organisasi.",
  "Email akun Anda sudah terkonfirmasi dan berada pada domain organisasi.",
  "Institusi Anda mendapat centang lewat media sosial atau dokumen.",
  "Jika email organisasi atau email akun Anda memakai layanan gratis seperti Gmail, Yahoo, atau Outlook, atau email sekali pakai, lomba pertama Anda diperiksa secara manual oleh staf Lombakita.",
  "Satu email organisasi hanya dapat dipakai untuk satu akun.",
  "Selama akun Anda belum tepercaya, lomba yang Anda terbitkan dikirim ke staf Lombakita untuk diperiksa terlebih dahulu.",
  "Staf memeriksa lomba pertama Anda beserta nama dan nomor ponsel Anda, dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Jika disetujui, lomba tersebut tayang dan akun Anda menjadi tepercaya.",
  "Jika ditolak, staf menyebutkan pedoman lomba yang belum dipenuhi beserta catatannya. Perbaiki draf, lalu kirim kembali.",
  "Anggota institusi yang pemiliknya tepercaya dapat langsung menerbitkan lomba di institusi tersebut. Anggota dengan peran staf juga dapat menerbitkan lomba berbayar.",
  "Staf Lombakita dapat mencabut status tepercaya dengan alasan yang dicatat. Lomba yang sudah tayang tetap tayang dan tetap dapat Anda jalankan, termasuk memeriksa bukti transfer, mengirim pengumuman, dan mengisi hasil. Judul, deskripsi, hadiah, biaya, dan jadwalnya tidak dapat diubah lagi, dan lomba berikutnya diperiksa staf terlebih dahulu.",
  "Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa staf sebelum lombanya tayang.",
  `Keberatan atas pencabutan dapat dikirim ke ${COMPANY.supportEmail}.`,
  "Institusi",
  "Lomba diterbitkan melalui institusi, dan semua institusi bekerja dengan cara yang sama.",
  "Satu akun dapat memiliki paling banyak 3 institusi.",
  "Pemilik institusi dapat mengundang pemilik, staf, dan anggota lain.",
  "Setiap institusi yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di mesin pencari.",
  "Sebelum akun Anda dihapus, institusi yang masih memiliki anggota lain perlu diserahkan terlebih dahulu kepada pemilik lain. Institusi yang hanya Anda kelola dianonimkan, dan lombanya disimpan sebagai catatan tanpa ditampilkan kepada umum.",
  "Centang institusi",
  "Centang menunjukkan bahwa institusi tersebut benar milik organisasi yang namanya dipakai. Lomba gratis dapat tayang tanpa centang, sedangkan lomba berbayar membutuhkan centang. Centang diperoleh melalui salah satu jalur berikut:",
  "Email organisasi: centang langsung diberikan jika domain email organisasi pemilik sama dengan domain situs web resmi institusi.",
  "Media sosial: pasang tautan ke halaman institusi Anda di Lombakita pada bio akun media sosial resmi organisasi (Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads), atau pada halaman tautan seperti Linktree atau lynk.id yang tercantum di bio tersebut. Tautan ke beranda Lombakita tidak berlaku. Staf memeriksanya dengan perkiraan penyelesaian 1x24 jam pada hari kerja.",
  "Dokumen: unggah dokumen organisasi untuk diperiksa staf.",
  "Mengubah situs web atau nama institusi yang bercentang akan menghapus centangnya sampai institusi tersebut lolos pemeriksaan kembali. Anda akan diberi tahu sebelum perubahan disimpan.",
  "Untuk centang melalui email organisasi, staf dapat memeriksa nama institusi sebelum lomba berbayar pertamanya tayang, saat ada laporan, atau saat ada keluhan dari organisasi yang namanya dipakai.",
  "Staf kemudian dapat meminta bukti nama dalam 28 hari, dengan pengingat 7 hari sebelum batas waktunya. Jika bukti tidak dikirim, centang hilang secara otomatis pada hari ke-29.",
  "Keluhan dari pemilik sah nama tersebut memungkinkan staf bertindak lebih cepat.",
  "Pedoman lomba",
  COMPETITION_GUIDELINES_INTRO,
  ...COMPETITION_GUIDELINES.map((guideline) => guideline.text),
  "Melaporkan lomba",
  "Akun yang sudah masuk dapat menekan Laporkan di halaman lomba, satu kali untuk setiap lomba.",
  "Pilih alasan Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya. Alasan Lainnya wajib disertai catatan.",
  "Laporan dibaca oleh staf Lombakita, dan penyelenggara tidak diberi tahu identitas pelapor.",
  "Staf menutup laporan atau membekukan lomba untuk diperiksa.",
  "Saat lomba diperiksa staf",
  "Staf dapat membekukan lomba yang diduga melanggar pedoman lomba. Selama pemeriksaan:",
  "Pengunjung tetap dapat membuka halaman lomba dengan pemberitahuan Sedang diperiksa. Lomba tidak tampil di daftar dan pencarian, dan pendaftaran baru ditutup sementara.",
  "Peserta tetap terdaftar dan disarankan untuk tidak transfer terlebih dahulu. Unggahan dokumen dan karya dijeda, tetapi berkas yang sudah dikirim tetap tersimpan. Batas hari pembatalan sebelum acara tidak berlaku selama pemeriksaan.",
  "Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer yang sudah dikirim.",
  "Setelah pemeriksaan:",
  "Staf menargetkan keputusan paling lambat 7 hari: mencabut pembekuan atau membatalkan lomba karena penipuan.",
  "Jika pembekuan dicabut, lomba langsung kembali seperti semula.",
  "Jika ada tanggal yang terlewat selama pemeriksaan, lomba tetap terbit tetapi tidak tampil di daftar dan belum menerima pendaftaran baru sampai penyelenggara memperbarui jadwal lalu menekan Tampilkan lagi.",
  "Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak jumlah hari pembekuan, paling lambat sampai acara dimulai. Jika acara sudah dimulai saat pembekuan dicabut, pendaftaran berbayar tanpa pembayaran yang diverifikasi dan tanpa bukti yang menunggu pemeriksaan dibatalkan secara otomatis.",
  "Jika penipuan terbukti, staf membatalkan lomba tersebut. Semua pendaftaran dibatalkan, tim dibubarkan, institusi penyelenggaranya ditangguhkan, dan lomba lain dari institusi itu yang masih berjalan ikut dibekukan.",
  "Halaman lomba kemudian menyatakan bahwa lomba tersebut dibatalkan oleh Lombakita karena melanggar pedoman lomba.",
  "Uang yang sudah ditransfer berada pada penyelenggara, bukan pada Lombakita. Peserta yang sudah membayar sebaiknya menyimpan bukti transfer, melaporkan transfer tersebut ke bank masing-masing, dan menghubungi staf Lombakita melalui halaman Kontak jika membutuhkan bantuan.",
  "Jika sebuah institusi ditangguhkan, lombanya yang masih berjalan ikut dibekukan. Target 7 hari tidak berlaku, dan staf mencabut pembekuan tiap lomba satu per satu setelah institusi dipulihkan.",
  "Bantuan",
  "Pertanyaan tentang sebuah lomba, seperti jadwal, biaya, penilaian, atau hasil, dijawab oleh penyelenggaranya melalui kontak di halaman lomba.",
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

function openingTagsOf(markup: string): string[] {
  const openingTags = markup.match(/<[a-z][^>]*>/g) ?? [];
  return openingTags.map(tagOutlineOf);
}

function tagOutlineOf(openingTag: string): string {
  const tagName = openingTag.match(/^<[a-z0-9]+/)?.[0] ?? "";
  const keptAttributes = openingTag.match(/\s(?:class|id|href)="[^"]*"/g) ?? [];
  return tagName + keptAttributes.join("");
}

const html = renderToStaticMarkup(await GuidePage());

vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
const englishHtml = renderToStaticMarkup(await GuidePage());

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
    expect(html).toContain("<strong>Daftar lomba</strong>");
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
    expect(html).toContain('<a href="#centang">centang institusi</a>');
    expect(html).toContain('<a href="#centang">centang</a>');
    expect(html).toContain('<a href="/kontak">Kontak</a>');
    expect(html).toContain('<a href="/syarat-ketentuan">Syarat &amp; Ketentuan</a>');
    expect(html).toContain('<a href="/kebijakan-privasi">Kebijakan Privasi</a>');
  });

  it("links the support email twice as a mailto link", () => {
    expect(html).toContain(`<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>`);
    expect(html.split(COMPANY.supportEmail)).toHaveLength(5);
  });

  it("declares its metadata", async () => {
    const metadata = await generateMetadata();

    expect(metadata.title).toBe("Panduan · Lombakita");
    expect(metadata.description).toBe(
      "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar lomba, menerbitkan lomba, status tepercaya, centang institusi, dan pedoman lomba.",
    );
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("/panduan");
    expect(metadata.openGraph).toMatchObject({ url: "/panduan", type: "website" });
  });
});

describe("the guide in English", () => {
  const englishBlocksOf = (pattern: RegExp): string[] => {
    const part = englishHtml.match(pattern)?.[0] ?? "";
    return renderedBlocksOf(part).map((block) => block.replace(/&#x27;/g, "'"));
  };

  it("heads the page", () => {
    expect(englishHtml).toContain("<h1>Lombakita Guide</h1>");
  });

  it("lists the ten entries of the contents in order", () => {
    expect(englishBlocksOf(/<nav[\s\S]*?<\/nav>/)).toEqual([
      "In this guide",
      "First steps",
      "For participants",
      "Becoming an organizer",
      "Trusted status and the staff check",
      "Institutions",
      "The institution checkmark",
      "Competition guidelines",
      "Reporting a competition",
      "While staff check a competition",
      "Help",
    ]);
  });

  it("says which registrations count towards the minimum", () => {
    expect(englishBlocksOf(/<h2 id="peserta"[\s\S]*?<\/ul>/)).toContain(
      "If the organizer sets a minimum number of participants, the competition is only confirmed to run if that number is reached when registration closes. Registrations that are not paid by their payment deadline do not count. After registration closes, you cannot cancel a registration yourself.",
    );
  });

  it("bolds four action names", () => {
    const boldNames = [...englishHtml.matchAll(/<strong>(.*?)<\/strong>/g)].map(([, name]) => name);

    expect(boldNames).toEqual(["Register", "Publish", "Report", "Show again"]);
  });

  it("lists the ten guidelines", () => {
    expect(englishBlocksOf(/<h2 id="pedoman"[\s\S]*?<\/ol>/).slice(2)).toEqual([
      "The organizer lists contact details that participants can really reach.",
      "Prizes, certificates and benefits are described exactly as they will be given.",
      "The registration fee, if there is one, is written clearly from the start. No new fee is added after a participant has registered.",
      "Winners are chosen for their submissions or ability, not by a paid draw.",
      "The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.",
      "Only the documents and personal data that the competition needs are asked for.",
      "There is no chain recruitment scheme, no arisan and no requirement to recruit other participants for a prize.",
      "There is no betting or gambling in any form.",
      "There is no content with hatred, harassment, violence or pornography.",
      "The organizer does not pose as an institution or another party without permission.",
    ]);
  });

  it("says what a suspension does to running competitions", () => {
    expect(englishBlocksOf(/<h2 id="pemeriksaan"[\s\S]*?<h2 id="bantuan"/)).toContain(
      "If an institution is suspended, its running competitions are frozen too. The 7-day target does not apply, and staff lift the freeze of each competition one by one after the institution is restored.",
    );
  });

  it("says how far a freeze extends a running payment time limit", () => {
    expect(englishBlocksOf(/<h2 id="pemeriksaan"[\s\S]*?<h2 id="bantuan"/)).toContain(
      "A payment time limit that is running is extended by the number of days of the freeze, but never past the start of the event. If the event has already started when the freeze is lifted, a paid registration without a verified payment and without a proof waiting for a check is canceled automatically.",
    );
  });

  it("says that a rejected or voided proof replaces the payment time limit", () => {
    expect(englishBlocksOf(/<h2 id="peserta"[\s\S]*?<\/ul>/)).toContain(
      "Every payment has a time limit. The time limit does not run while your proof of transfer is being checked. If your proof is rejected or voided, the earlier time limit is replaced by a new one of 24 hours, but never past the start of the event. If the time limit passes without an accepted payment, the registration is canceled automatically.",
    );
  });

  it("links the contact page at its English address", () => {
    expect(englishHtml).toContain('<a href="/en/kontak">Contact</a>');
  });

  it("links the terms and the privacy policy at their English addresses", () => {
    expect(englishHtml).toContain(
      '<a href="/en/syarat-ketentuan#biaya-pendaftaran">Terms &amp; Conditions, sections 5 to 7</a>',
    );
    expect(englishHtml).toContain('<a href="/en/syarat-ketentuan">Terms &amp; Conditions</a>');
    expect(englishHtml).toContain('<a href="/en/kebijakan-privasi">Privacy Policy</a>');
  });

  it("links the support email as often as the Indonesian page does", () => {
    const mailtoLink = `<a href="mailto:${COMPANY.supportEmail}">${COMPANY.supportEmail}</a>`;

    expect(countOccurrences(englishHtml, mailtoLink)).toBe(countOccurrences(html, mailtoLink));
  });

  it("has the elements, classes, ids and link targets of the Indonesian page", () => {
    const withEnglishPages = html.replace(
      /href="(\/(?:kontak|syarat-ketentuan|kebijakan-privasi)[^"]*)"/g,
      'href="/en$1"',
    );

    expect(openingTagsOf(englishHtml)).toEqual(openingTagsOf(withEnglishPages));
  });
});

describe("the guide's addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = { id: "/panduan", en: "/en/panduan", "x-default": "/panduan" };

  it("names its English address as canonical in English, with all three languages", async () => {
    const metadata = await metadataIn("en");

    expect(metadata.alternates).toStrictEqual({ canonical: "/en/panduan", languages });
    expect(metadata.openGraph?.url).toBe("/en/panduan");
    expect(metadata.title).toBe("Guide · Lombakita");
    expect(metadata.description).toBe(
      "How Lombakita works for participants and organizers: registering for a competition, publishing a competition, trusted status, the institution checkmark and the competition guidelines.",
    );
    expect(metadata.openGraph).toMatchObject({
      title: "Guide · Lombakita",
      description:
        "How Lombakita works for participants and organizers: registering for a competition, publishing a competition, trusted status, the institution checkmark and the competition guidelines.",
    });
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    const metadata = await metadataIn("id");

    expect(metadata.alternates).toStrictEqual({ canonical: "/panduan", languages });
    expect(metadata.openGraph?.url).toBe("/panduan");
  });

  it("names both addresses in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    const metadata = await metadataIn("id");

    expect(metadata.alternates).toStrictEqual({ canonical: "/panduan", languages });
    expect(metadata.openGraph?.url).toBe("/panduan");
  });
});
