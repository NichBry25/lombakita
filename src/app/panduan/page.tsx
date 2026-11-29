import type { Metadata } from "next";
import Link from "next/link";
import {
  COMPETITION_GUIDELINES_INTRO,
  CompetitionGuidelinesList,
} from "@/components/competitions/competition-guidelines-list";
import { COMPANY } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";

const TITLE = "Panduan · Lombakita";
const DESCRIPTION =
  "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar kompetisi, menerbitkan kompetisi, status tepercaya, centang ruang kerja, dan pedoman kompetisi.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/panduan" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/panduan", type: "website" },
};

/**
 * How Lombakita works for participants and hosts, from creating an account to a finished competition.
 *
 * Static copy. The support email is read from COMPANY, and the guideline list and its intro are read
 * from the guidelines list component, so a wording change edits one file.
 */
export default function GuidePage() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Panduan Lombakita</h1>
          <p>
            Cara kerja Lombakita untuk peserta dan penyelenggara, dari membuat akun sampai kompetisi
            selesai.
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <nav className="stack-md document-clause" aria-labelledby="isi">
          <h2 id="isi">Isi panduan</h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#langkah-pertama">Langkah pertama</a>
            </li>
            <li>
              <a href="#peserta">Untuk peserta</a>
            </li>
            <li>
              <a href="#penyelenggara">Menjadi penyelenggara</a>
            </li>
            <li>
              <a href="#tepercaya">Status tepercaya dan pemeriksaan staf</a>
            </li>
            <li>
              <a href="#ruang-kerja">Ruang kerja</a>
            </li>
            <li>
              <a href="#centang">Centang ruang kerja</a>
            </li>
            <li>
              <a href="#pedoman">Pedoman kompetisi</a>
            </li>
            <li>
              <a href="#laporan">Melaporkan kompetisi</a>
            </li>
            <li>
              <a href="#pemeriksaan">Saat kompetisi diperiksa staf</a>
            </li>
            <li>
              <a href="#bantuan">Bantuan</a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="langkah-pertama" className="section-title">
            Langkah pertama
          </h2>
          <h3>Untuk peserta</h3>
          <ol className="document-list prose-list">
            <li>
              Buat akun dengan email atau akun Google, lalu isi nama lengkap, nomor ponsel, status
              saat ini, dan tanggal lahir.
            </li>
            <li>Cari kompetisi di halaman Kompetisi dan simpan yang menarik.</li>
            <li>
              Baca persyaratan dan biaya di halaman kompetisi, lalu tekan Daftar kompetisi sebagai
              individu atau tim.
            </li>
            <li>
              Jika kompetisinya berbayar, transfer ke rekening penyelenggara lalu unggah bukti
              transfermu.
            </li>
            <li>Kirim dokumen dan karya yang diminta, lalu lihat hasilnya di dasbormu.</li>
          </ol>
          <h3>Untuk penyelenggara</h3>
          <ol className="document-list prose-list">
            <li>Dengan akun yang sama, tekan Buka ruang kerja atau buka Dasbor penyelenggara.</li>
            <li>
              Di langkah Mulai menyelenggarakan kompetisi, konfirmasi Email organisasi jika Anda
              punya. Langkah ini boleh dilewati.
            </li>
            <li>Buat ruang kerja.</li>
            <li>Buat draf kompetisi dalam lima langkah, lalu tekan Terbitkan.</li>
            <li>
              Jika akun Anda belum tepercaya, kompetisi pertama diperiksa staf dulu. Perkiraan 1x24
              jam pada hari kerja.
            </li>
            <li>Untuk kompetisi berbayar, dapatkan centang ruang kerja lebih dulu.</li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peserta" className="section-title">
            Untuk peserta
          </h2>
          <p>
            Cari kompetisi di halaman Kompetisi, saring menurut kategori, penyelenggara, dan
            tenggat, lalu simpan kompetisi yang menarik agar mudah ditemukan lagi.
          </p>
          <p>
            Kamu bisa mendaftar sebagai individu atau sebagai tim, sesuai yang dibuka penyelenggara.
            Untuk tim, kapten membuat tim, mengundang anggota, lalu mendaftarkan tim itu.
          </p>
          <p>
            Jika kompetisinya berbayar, transfer langsung ke rekening penyelenggara atau bayar lewat
            QRIS, lalu unggah bukti transfermu di halaman pendaftaran. Penyelenggara yang memeriksa
            bukti itu, bukan Lombakita. Lombakita tidak menampung uang pendaftaran.
          </p>
          <p>
            Setiap pembayaran punya batas waktu. Batas itu tidak berjalan selama bukti transfermu
            diperiksa. Jika batas waktu lewat tanpa pembayaran yang diterima, pendaftaran dibatalkan
            otomatis. Rinciannya ada di{" "}
            <Link href="/syarat-ketentuan#biaya-pendaftaran">
              Syarat &amp; Ketentuan bagian 5 sampai 7
            </Link>
            .
          </p>
          <p>
            Kamu bisa membatalkan pendaftaranmu sendiri jika penyelenggara mengizinkannya, sampai
            batas hari sebelum acara yang ditentukan penyelenggara. Setelah bukti transfer terkirim,
            pendaftaran berbayar tidak bisa kamu batalkan sendiri.
          </p>
          <p>
            Penyelenggara bisa meminta dokumen, misalnya kartu pelajar. Unggah dokumen dan karyamu
            di halaman pendaftaran, lalu tekan Finalisasi submission saat karyamu siap dinilai.
            Karya yang sudah difinalisasi tidak dapat diubah.
          </p>
          <p>
            Hasil lomba yang sudah diumumkan tampil di Dasbor kandidat. Kabar tentang pendaftaranmu
            masuk ke Kotak masuk dan emailmu.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penyelenggara" className="section-title">
            Menjadi penyelenggara
          </h2>
          <p>
            Satu akun cukup untuk mengikuti dan menyelenggarakan kompetisi. Anda tidak perlu membuat
            akun kedua.
          </p>
          <p>
            Buka langkah Mulai menyelenggarakan kompetisi lewat tombol Buka ruang kerja di beranda
            atau lewat Dasbor penyelenggara. Nama dan nomor ponsel Anda diambil dari data
            pendaftaran akun, jadi langkah ini hanya menanyakan Email organisasi, dan Email
            organisasi boleh dilewati.
          </p>
          <p>
            Jika Anda mengisi Email organisasi, kami mengirim kode 6 angka ke alamat itu. Kode
            berlaku 10 menit. Masukkan kode itu untuk mengonfirmasi alamatnya.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="tepercaya" className="section-title">
            Status tepercaya dan pemeriksaan staf
          </h2>
          <p>
            Kompetisi dari penyelenggara tepercaya langsung tayang saat diterbitkan. Akun Anda
            langsung tepercaya dalam salah satu keadaan berikut:
          </p>
          <ul className="document-list">
            <li>Anda mengonfirmasi Email organisasi pada domain organisasi.</li>
            <li>Email akun Anda sudah terkonfirmasi dan berada pada domain organisasi.</li>
            <li>Ruang kerja Anda mendapat centang lewat Instagram atau dokumen.</li>
          </ul>
          <p>
            Email dari layanan gratis seperti Gmail, Yahoo, dan Outlook, serta email sekali pakai,
            tidak dihitung. Satu Email organisasi hanya dapat dipakai untuk satu akun.
          </p>
          <p>
            Selama akun Anda belum tepercaya, tombol terbit bertuliskan Kirim untuk diperiksa. Staf
            memeriksa kompetisi pertama Anda beserta nama dan nomor ponsel Anda, dengan perkiraan
            1x24 jam pada hari kerja. Jika disetujui, kompetisi itu tayang dan akun Anda menjadi
            tepercaya. Jika ditolak, staf menyebut pedoman kompetisi yang belum dipenuhi beserta
            catatan. Perbaiki draf lalu kirim lagi, tanpa batas jumlah pengiriman.
          </p>
          <p>
            Anggota ruang kerja yang pemiliknya tepercaya langsung dapat menerbitkan kompetisi di
            ruang kerja itu. Anggota dengan peran staf juga dapat menerbitkan kompetisi berbayar.
          </p>
          <p>
            Staf Lombakita dapat mencabut status tepercaya dengan alasan yang dicatat. Kompetisi
            yang sudah tayang tetap tayang dan tetap dapat Anda jalankan, termasuk memeriksa bukti
            transfer, mengirim pengumuman, dan mengisi hasil. Judul, deskripsi, hadiah, biaya, dan
            jadwalnya tidak dapat Anda ubah lagi, dan kompetisi berikutnya diperiksa staf dulu.
          </p>
          <p>
            Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa staf sebelum
            kompetisinya tayang. Keberatan atas pencabutan dapat dikirim ke{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja" className="section-title">
            Ruang kerja
          </h2>
          <p>
            Kompetisi diterbitkan lewat ruang kerja, dan semua ruang kerja bekerja dengan cara yang
            sama. Jenisnya, yaitu Pribadi, Perusahaan, Yayasan, Universitas, atau Organisasi kampus,
            hanya label. Bedanya satu: ruang kerja Pribadi mendapat centang lewat Email organisasi
            atau Instagram, tidak lewat dokumen.
          </p>
          <p>
            Satu akun dapat memiliki paling banyak 3 ruang kerja. Nama ruang kerja terpisah dari
            nama pengguna Anda. Pemilik ruang kerja dapat mengundang pemilik, staf, dan anggota
            lain.
          </p>
          <p>
            Setiap ruang kerja yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di
            mesin pencari.
          </p>
          <p>
            Sebelum akun Anda dihapus, ruang kerja yang masih memiliki anggota lain perlu diserahkan
            dulu kepada pemilik lain. Ruang kerja yang hanya Anda kelola dianonimkan, dan
            kompetisinya disimpan sebagai catatan tanpa tampil untuk umum.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="centang" className="section-title">
            Centang ruang kerja
          </h2>
          <p>
            Centang menunjukkan bahwa ruang kerja itu benar milik organisasi yang namanya dipakai.
            Kompetisi gratis dapat tayang tanpa centang. Kompetisi berbayar membutuhkan centang.
            Centang didapat lewat salah satu jalur berikut:
          </p>
          <ul className="document-list">
            <li>
              Email organisasi: langsung, jika domain Email organisasi pemilik sama dengan domain
              situs web resmi ruang kerja.
            </li>
            <li>
              Instagram: pasang tautan ke halaman ruang kerja di Lombakita pada bio Instagram resmi
              organisasi, atau di halaman tautan seperti Linktree atau lynk.id yang ada di bio itu.
              Tautan ke beranda Lombakita tidak dihitung. Staf memeriksanya dengan perkiraan 1x24
              jam pada hari kerja.
            </li>
            <li>Dokumen: unggah dokumen organisasi untuk diperiksa staf.</li>
          </ul>
          <p>
            Mengubah situs web atau nama ruang kerja yang bercentang menghapus centangnya sampai
            ruang kerja itu lolos lagi. Halaman pengaturan memberi tahu hal ini sebelum perubahan
            disimpan.
          </p>
          <p>
            Untuk centang lewat Email organisasi, staf dapat memeriksa nama ruang kerja sebelum
            kompetisi berbayar pertamanya tayang, saat ada laporan, atau saat ada keluhan dari
            organisasi yang namanya dipakai. Staf lalu dapat meminta bukti nama dalam 28 hari,
            dengan pengingat 7 hari sebelum batasnya. Jika bukti tidak dikirim, centang hilang
            dengan sendirinya pada hari ke-29. Keluhan dari pemilik sah nama itu memungkinkan staf
            bertindak lebih cepat.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pedoman" className="section-title">
            Pedoman kompetisi
          </h2>
          <p>{COMPETITION_GUIDELINES_INTRO}</p>
          <CompetitionGuidelinesList />
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan" className="section-title">
            Melaporkan kompetisi
          </h2>
          <p>
            Akun yang sudah masuk dapat menekan Laporkan di halaman kompetisi, satu kali untuk
            setiap kompetisi. Pilih alasan Penipuan, Informasi palsu, Konten tidak pantas, atau
            Lainnya. Alasan Lainnya wajib disertai catatan.
          </p>
          <p>
            Penyelenggara tidak dapat melaporkan kompetisinya sendiri. Laporan dibaca staf
            Lombakita, dan penyelenggara tidak diberi tahu siapa yang melapor. Staf menutup laporan
            itu atau membekukan kompetisinya untuk diperiksa.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pemeriksaan" className="section-title">
            Saat kompetisi diperiksa staf
          </h2>
          <p>
            Staf dapat membekukan kompetisi yang diduga melanggar pedoman kompetisi. Selama
            pemeriksaan:
          </p>
          <ul className="document-list">
            <li>
              Pengunjung tetap dapat membuka halaman kompetisi dengan pemberitahuan Sedang
              diperiksa. Kompetisi itu tidak tampil di daftar dan pencarian, dan pendaftaran baru
              ditutup sementara.
            </li>
            <li>
              Peserta tetap terdaftar dan diminta tidak mentransfer dulu. Unggahan dokumen dan karya
              dijeda, tetapi berkas yang sudah dikirim tetap tersimpan. Batas hari pembatalan
              sebelum acara tidak berlaku selama pemeriksaan.
            </li>
            <li>
              Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer
              yang sudah dikirim.
            </li>
          </ul>
          <p>
            Staf menargetkan keputusan paling lambat 7 hari: mencabut pembekuan, atau membatalkan
            kompetisi karena penipuan.
          </p>
          <p>
            Jika pembekuan dicabut, kompetisi langsung kembali seperti semula. Jika ada tanggal yang
            terlewat selama pemeriksaan, kompetisi tetap terbit tetapi tidak tampil di daftar dan
            belum menerima pendaftaran baru sampai penyelenggara memperbarui jadwal lalu menekan
            Tampilkan lagi. Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak hari
            pembekuan.
          </p>
          <p>
            Jika penipuan terbukti, staf membatalkan kompetisi itu. Semua pendaftaran dibatalkan,
            tim dibubarkan, ruang kerja penyelenggaranya ditangguhkan, dan kompetisi lain dari ruang
            kerja itu yang masih berjalan ikut dibekukan. Halaman kompetisi lalu menyebut bahwa
            kompetisi itu dibatalkan oleh Lombakita karena melanggar pedoman kompetisi.
          </p>
          <p>
            Uang yang sudah ditransfer ada pada penyelenggara, bukan pada Lombakita. Peserta yang
            sudah membayar sebaiknya menyimpan bukti transfer, melaporkan transfer itu ke banknya,
            dan menghubungi staf Lombakita lewat halaman Kontak jika butuh bantuan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="bantuan" className="section-title">
            Bantuan
          </h2>
          <p>
            Pertanyaan tentang sebuah kompetisi, seperti jadwal, biaya, penilaian, atau hasil,
            dijawab oleh penyelenggaranya lewat kontak di halaman kompetisi.
          </p>
          <p>
            Untuk pertanyaan kepada Lombakita, kirim email ke{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> atau buka halaman{" "}
            <Link href="/kontak">Kontak</Link>.
          </p>
          <p>
            Aturan lengkap ada di <Link href="/syarat-ketentuan">Syarat &amp; Ketentuan</Link> dan{" "}
            <Link href="/kebijakan-privasi">Kebijakan Privasi</Link>.
          </p>
        </section>
      </div>
    </main>
  );
}
