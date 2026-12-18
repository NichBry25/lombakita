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
  "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar lomba, menerbitkan lomba, status tepercaya, centang institusi, dan pedoman lomba.";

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
            Cara kerja Lombakita untuk peserta dan penyelenggara, dari membuat akun hingga lomba
            selesai.
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi">
          <h2 id="isi" className="section-title">
            Isi panduan
          </h2>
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
              <a href="#ruang-kerja">Institusi</a>
            </li>
            <li>
              <a href="#centang">Centang institusi</a>
            </li>
            <li>
              <a href="#pedoman">Pedoman lomba</a>
            </li>
            <li>
              <a href="#laporan">Melaporkan lomba</a>
            </li>
            <li>
              <a href="#pemeriksaan">Saat lomba diperiksa staf</a>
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
              Buat akun dengan email atau akun Google, lalu lengkapi nama lengkap, nomor ponsel,
              status saat ini, dan tanggal lahir.
            </li>
            <li>Cari lomba di halaman Lomba dan simpan lomba yang Anda minati.</li>
            <li>
              Baca persyaratan dan biaya di halaman lomba, lalu tekan <strong>Daftar lomba</strong>{" "}
              sebagai individu atau tim.
            </li>
            <li>
              Untuk lomba berbayar, transfer biaya ke rekening penyelenggara, lalu unggah bukti
              transfer Anda.
            </li>
            <li>
              Kirim dokumen dan karya yang diminta penyelenggara, lalu pantau hasilnya di dasbor
              Anda.
            </li>
          </ol>
          <h3>Untuk penyelenggara</h3>
          <ol className="document-list prose-list">
            <li>Gunakan akun yang sama untuk membuka institusi penyelenggara.</li>
            <li>Konfirmasi email organisasi jika Anda memilikinya. Langkah ini boleh dilewati.</li>
            <li>Buat institusi.</li>
            <li>
              Buat draf lomba dalam lima langkah, lalu tekan <strong>Terbitkan</strong>.
            </li>
            <li>
              Jika akun Anda belum tepercaya, lomba pertama Anda akan diperiksa oleh staf Lombakita
              dengan perkiraan penyelesaian 1x24 jam pada hari kerja.
            </li>
            <li>
              Untuk lomba berbayar, dapatkan <a href="#centang">centang institusi</a> lebih dulu.
            </li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peserta" className="section-title">
            Untuk peserta
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Cari lomba di halaman Lomba, saring menurut topik, penyelenggara, dan tenggat, lalu
              simpan lomba yang Anda minati agar mudah ditemukan kembali.
            </li>
            <li>
              Anda dapat mendaftar sebagai individu atau sebagai tim, sesuai ketentuan
              penyelenggara. Untuk tim, kapten membuat tim, mengundang anggota, lalu mendaftarkan
              tim tersebut. Kapten dapat menyerahkan peran kapten kepada anggota tim sampai
              pendaftaran ditutup. Anggota itu menjadi kapten setelah menerima tawaran di kotak
              masuk.
            </li>
            <li>
              Untuk lomba berbayar, transfer biaya langsung ke rekening penyelenggara atau bayar
              melalui QRIS, lalu unggah bukti transfer di halaman pendaftaran. Bukti tersebut
              diperiksa oleh penyelenggara, bukan oleh Lombakita. Lombakita tidak menampung uang
              pendaftaran.
            </li>
            <li>
              Untuk tim, biaya dibayar satu kali untuk seluruh tim. Anggota tim mana pun dapat
              mengirim bukti transfer, dan seluruh anggota dapat melihat siapa yang mengirimnya.
            </li>
            <li>
              Setiap pembayaran memiliki batas waktu. Batas waktu tidak berjalan selama bukti
              transfer Anda diperiksa. Jika batas waktu terlewati tanpa pembayaran yang diterima,
              pendaftaran dibatalkan secara otomatis.
            </li>
            <li>
              Baca ketentuan lengkap pembayaran di{" "}
              <Link href="/syarat-ketentuan#biaya-pendaftaran">
                Syarat &amp; Ketentuan bagian 5 sampai 7
              </Link>
              .
            </li>
            <li>
              Anda dapat membatalkan pendaftaran sendiri jika penyelenggara mengizinkannya, sampai
              batas hari sebelum acara yang ditentukan penyelenggara. Pendaftaran berbayar tidak
              dapat dibatalkan sendiri setelah bukti transfer terkirim.
            </li>
            <li>
              Penyelenggara dapat meminta dokumen pendukung sesuai persyaratan lomba. Unggahan
              dokumen ditutup saat acara dimulai.
            </li>
            <li>
              Unggah karya Anda di halaman pendaftaran. Anda dapat menggantinya sampai batas
              pengumpulan berakhir. Karya yang ada saat itu adalah karya yang dinilai, dan setiap
              unggahan dikonfirmasi lewat kotak masuk dan email.
            </li>
            <li>
              Jika penyelenggara menetapkan jumlah peserta minimum, lomba hanya dipastikan berjalan
              jika jumlah itu tercapai saat pendaftaran ditutup. Setelah pendaftaran ditutup,
              pendaftaran tidak dapat dibatalkan sendiri.
            </li>
            <li>
              Penyelenggara dapat menghapus peserta sampai acara dimulai, dengan alasan yang
              ditampilkan kepada Anda. Peserta yang dihapus tidak dapat mendaftar lagi pada lomba
              tersebut.
            </li>
            <li>
              Hasil lomba yang sudah diumumkan tampil di Dasbor kandidat. Kabar tentang pendaftaran
              Anda dikirim ke kotak masuk dan email Anda.
            </li>
            <li>Ulasan dapat diberikan oleh peserta terkonfirmasi setelah hasil diumumkan.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penyelenggara" className="section-title">
            Menjadi penyelenggara
          </h2>
          <ul className="document-list bullet-list">
            <li>Satu akun cukup untuk mengikuti sekaligus menyelenggarakan lomba.</li>
            <li>
              Untuk mulai menyelenggarakan lomba, buka institusi dari akun Anda. Nama dan nomor
              ponsel diambil dari data akun, sehingga Anda hanya diminta mengisi Email organisasi,
              dan langkah ini boleh dilewati.
            </li>
            <li>
              Jika Anda mengisi Email organisasi, kami mengirim kode 6 angka ke alamat tersebut.
              Kode berlaku 10 menit. Masukkan kode itu untuk mengonfirmasi alamat Anda.
            </li>
            <li>
              Pilih 1 sampai 5 topik untuk setiap lomba. Topik pertama tampil sebagai label utama.
            </li>
            <li>
              Daftar dokumen yang Anda perlukan dari peserta dapat diisi pada langkah Peserta.
              Dokumen yang sudah diminta ke peserta tidak dapat diubah atau dihapus. Sejak
              pendaftaran ditutup sampai acara dimulai, Anda tidak dapat meminta dokumen baru,
              tetapi peserta tetap dapat mengunggah dokumen yang diminta sebelum pendaftaran
              ditutup.
            </li>
            <li>
              Anda dapat menghapus peserta dengan alasan sampai acara dimulai, dan membatalkan
              penghapusan dalam 24 jam selama pendaftaran belum ditutup.
            </li>
            <li>Tanggal tutup pendaftaran lomba yang sudah terbit tidak dapat dimundurkan.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="tepercaya" className="section-title">
            Status tepercaya dan pemeriksaan staf
          </h2>
          <p>
            Lomba dari penyelenggara tepercaya langsung tayang saat diterbitkan. Akun Anda langsung
            tepercaya jika memenuhi salah satu ketentuan berikut:
          </p>
          <ol className="document-list prose-list">
            <li>Anda mengonfirmasi email organisasi pada domain organisasi.</li>
            <li>Email akun Anda sudah terkonfirmasi dan berada pada domain organisasi.</li>
            <li>
              Institusi Anda mendapat <a href="#centang">centang</a> lewat media sosial atau
              dokumen.
            </li>
          </ol>
          <ul className="document-list bullet-list">
            <li>
              Jika email organisasi atau email akun Anda memakai layanan gratis seperti Gmail,
              Yahoo, atau Outlook, atau email sekali pakai, lomba pertama Anda diperiksa secara
              manual oleh staf Lombakita.
            </li>
            <li>Satu email organisasi hanya dapat dipakai untuk satu akun.</li>
            <li>
              Selama akun Anda belum tepercaya, lomba yang Anda terbitkan dikirim ke staf Lombakita
              untuk diperiksa terlebih dahulu.
            </li>
            <li>
              Staf memeriksa lomba pertama Anda beserta nama dan nomor ponsel Anda, dengan perkiraan
              penyelesaian 1x24 jam pada hari kerja.
            </li>
            <li>Jika disetujui, lomba tersebut tayang dan akun Anda menjadi tepercaya.</li>
            <li>
              Jika ditolak, staf menyebutkan pedoman lomba yang belum dipenuhi beserta catatannya.
              Perbaiki draf, lalu kirim kembali.
            </li>
            <li>
              Anggota institusi yang pemiliknya tepercaya dapat langsung menerbitkan lomba di
              institusi tersebut. Anggota dengan peran staf juga dapat menerbitkan lomba berbayar.
            </li>
            <li>
              Staf Lombakita dapat mencabut status tepercaya dengan alasan yang dicatat. Lomba yang
              sudah tayang tetap tayang dan tetap dapat Anda jalankan, termasuk memeriksa bukti
              transfer, mengirim pengumuman, dan mengisi hasil. Judul, deskripsi, hadiah, biaya, dan
              jadwalnya tidak dapat diubah lagi, dan lomba berikutnya diperiksa staf terlebih
              dahulu.
            </li>
            <li>
              Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa staf sebelum
              lombanya tayang.
            </li>
            <li>
              Keberatan atas pencabutan dapat dikirim ke{" "}
              <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja" className="section-title">
            Institusi
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Lomba diterbitkan melalui institusi, dan semua institusi bekerja dengan cara yang
              sama.
            </li>
            <li>Satu akun dapat memiliki paling banyak 3 institusi.</li>
            <li>Pemilik institusi dapat mengundang pemilik, staf, dan anggota lain.</li>
            <li>
              Setiap institusi yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di
              mesin pencari.
            </li>
            <li>
              Sebelum akun Anda dihapus, institusi yang masih memiliki anggota lain perlu diserahkan
              terlebih dahulu kepada pemilik lain. Institusi yang hanya Anda kelola dianonimkan, dan
              lombanya disimpan sebagai catatan tanpa ditampilkan kepada umum.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="centang" className="section-title">
            Centang institusi
          </h2>
          <p>
            Centang menunjukkan bahwa institusi tersebut benar milik organisasi yang namanya
            dipakai. Lomba gratis dapat tayang tanpa centang, sedangkan lomba berbayar membutuhkan
            centang. Centang diperoleh melalui salah satu jalur berikut:
          </p>
          <ol className="document-list prose-list">
            <li>
              Email organisasi: centang langsung diberikan jika domain email organisasi pemilik sama
              dengan domain situs web resmi institusi.
            </li>
            <li>
              Media sosial: pasang tautan ke halaman institusi Anda di Lombakita pada bio akun media
              sosial resmi organisasi (Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau
              Threads), atau pada halaman tautan seperti Linktree atau lynk.id yang tercantum di bio
              tersebut. Tautan ke beranda Lombakita tidak berlaku. Staf memeriksanya dengan
              perkiraan penyelesaian 1x24 jam pada hari kerja.
            </li>
            <li>Dokumen: unggah dokumen organisasi untuk diperiksa staf.</li>
          </ol>
          <ul className="document-list bullet-list">
            <li>
              Mengubah situs web atau nama institusi yang bercentang akan menghapus centangnya
              sampai institusi tersebut lolos pemeriksaan kembali. Anda akan diberi tahu sebelum
              perubahan disimpan.
            </li>
            <li>
              Untuk centang melalui email organisasi, staf dapat memeriksa nama institusi sebelum
              lomba berbayar pertamanya tayang, saat ada laporan, atau saat ada keluhan dari
              organisasi yang namanya dipakai.
            </li>
            <li>
              Staf kemudian dapat meminta bukti nama dalam 28 hari, dengan pengingat 7 hari sebelum
              batas waktunya. Jika bukti tidak dikirim, centang hilang secara otomatis pada hari
              ke-29.
            </li>
            <li>Keluhan dari pemilik sah nama tersebut memungkinkan staf bertindak lebih cepat.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pedoman" className="section-title">
            Pedoman lomba
          </h2>
          <p>{COMPETITION_GUIDELINES_INTRO}</p>
          <CompetitionGuidelinesList />
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan" className="section-title">
            Melaporkan lomba
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Akun yang sudah masuk dapat menekan <strong>Laporkan</strong> di halaman lomba, satu
              kali untuk setiap lomba.
            </li>
            <li>
              Pilih alasan Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya. Alasan
              Lainnya wajib disertai catatan.
            </li>
            <li>
              Laporan dibaca oleh staf Lombakita, dan penyelenggara tidak diberi tahu identitas
              pelapor.
            </li>
            <li>Staf menutup laporan atau membekukan lomba untuk diperiksa.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pemeriksaan" className="section-title">
            Saat lomba diperiksa staf
          </h2>
          <p>
            Staf dapat membekukan lomba yang diduga melanggar pedoman lomba. Selama pemeriksaan:
          </p>
          <ul className="document-list bullet-list">
            <li>
              Pengunjung tetap dapat membuka halaman lomba dengan pemberitahuan Sedang diperiksa.
              Lomba tidak tampil di daftar dan pencarian, dan pendaftaran baru ditutup sementara.
            </li>
            <li>
              Peserta tetap terdaftar dan diminta menunda transfer. Unggahan dokumen dan karya
              dijeda, tetapi berkas yang sudah dikirim tetap tersimpan. Batas hari pembatalan
              sebelum acara tidak berlaku selama pemeriksaan.
            </li>
            <li>
              Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer
              yang sudah dikirim.
            </li>
          </ul>
          <p>Setelah pemeriksaan:</p>
          <ul className="document-list bullet-list">
            <li>
              Staf menargetkan keputusan paling lambat 7 hari: mencabut pembekuan atau membatalkan
              lomba karena penipuan.
            </li>
            <li>Jika pembekuan dicabut, lomba langsung kembali seperti semula.</li>
            <li>
              Jika ada tanggal yang terlewat selama pemeriksaan, lomba tetap terbit tetapi tidak
              tampil di daftar dan belum menerima pendaftaran baru sampai penyelenggara memperbarui
              jadwal lalu menekan <strong>Tampilkan lagi</strong>.
            </li>
            <li>
              Batas waktu pembayaran yang sedang berjalan diperpanjang sebanyak jumlah hari
              pembekuan.
            </li>
            <li>
              Jika penipuan terbukti, staf membatalkan lomba tersebut. Semua pendaftaran dibatalkan,
              tim dibubarkan, institusi penyelenggaranya ditangguhkan, dan lomba lain dari institusi
              itu yang masih berjalan ikut dibekukan.
            </li>
            <li>
              Halaman lomba kemudian menyatakan bahwa lomba tersebut dibatalkan oleh Lombakita
              karena melanggar pedoman lomba.
            </li>
            <li>
              Uang yang sudah ditransfer berada pada penyelenggara, bukan pada Lombakita. Peserta
              yang sudah membayar sebaiknya menyimpan bukti transfer, melaporkan transfer tersebut
              ke bank masing-masing, dan menghubungi staf Lombakita melalui halaman Kontak jika
              membutuhkan bantuan.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="bantuan" className="section-title">
            Bantuan
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Pertanyaan tentang sebuah lomba, seperti jadwal, biaya, penilaian, atau hasil, dijawab
              oleh penyelenggaranya melalui kontak di halaman lomba.
            </li>
            <li>
              Untuk pertanyaan kepada Lombakita, kirim email ke{" "}
              <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> atau buka
              halaman <Link href="/kontak">Kontak</Link>.
            </li>
            <li>
              Aturan lengkap tersedia di{" "}
              <Link href="/syarat-ketentuan">Syarat &amp; Ketentuan</Link> dan{" "}
              <Link href="/kebijakan-privasi">Kebijakan Privasi</Link>.
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
