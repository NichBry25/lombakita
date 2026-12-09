import type { Metadata } from "next";
import Link from "next/link";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";

const TITLE = "Syarat & Ketentuan · Lombakita";
const DESCRIPTION =
  "Ketentuan penggunaan Lombakita: siapa yang dapat mendaftar, bagaimana biaya pendaftaran bekerja, dan apa yang menjadi tanggung jawab penyelenggara kompetisi.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/syarat-ketentuan" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/syarat-ketentuan", type: "website" },
};

/**
 * The terms of service.
 *
 * Every clause here describes behaviour that exists in this codebase today. The mapping from each
 * heading to the behaviour and the decision that backs it is kept in
 * `docs/legal/clause-provenance.md`, so the document can be fact-checked against the product
 * rather than read for plausibility. A clause with nothing behind it does not belong on this page.
 */
export default function TermsPage() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Syarat & Ketentuan</h1>
          <p>
            Ketentuan ini mengatur penggunaan Lombakita oleh kandidat dan oleh penyelenggara
            kompetisi.
          </p>
          <p className="document-meta">
            <span>Versi {LEGAL_DOCUMENT.version}</span>
            <span>Berlaku sejak {LEGAL_DOCUMENT.effectiveDateLabel}</span>
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi-ketentuan">
          <h2 id="isi-ketentuan" className="section-title">
            Isi ketentuan
          </h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#tentang-layanan">Tentang layanan ini</a>
            </li>
            <li>
              <a href="#siapa-dapat-mendaftar">Siapa yang dapat mendaftar</a>
            </li>
            <li>
              <a href="#akun-nama-pengguna">Akun dan nama pengguna</a>
            </li>
            <li>
              <a href="#peran-penyelenggara-kompetisi">Peran penyelenggara kompetisi</a>
            </li>
            <li>
              <a href="#biaya-pendaftaran">Biaya pendaftaran dan cara pembayaran</a>
            </li>
            <li>
              <a href="#pembayaran-tidak-dapat-ditarik">
                Pembayaran tidak dapat ditarik kembali atas permintaan Anda
              </a>
            </li>
            <li>
              <a href="#pembatalan-kompetisi">Pembatalan kompetisi oleh penyelenggara</a>
            </li>
            <li>
              <a href="#dokumen-peserta">Dokumen peserta</a>
            </li>
            <li>
              <a href="#penangguhan-akun">Penangguhan akun</a>
            </li>
            <li>
              <a href="#berkas-diunggah">Berkas yang Anda unggah</a>
            </li>
            <li>
              <a href="#batas-tanggung-jawab">Batas tanggung jawab</a>
            </li>
            <li>
              <a href="#status-tepercaya-pedoman">Status tepercaya dan pedoman kompetisi</a>
            </li>
            <li>
              <a href="#ruang-kerja-centang">Ruang kerja dan centang</a>
            </li>
            <li>
              <a href="#laporan-pemeriksaan-pembatalan-penipuan">
                Laporan, pemeriksaan, dan pembatalan karena penipuan
              </a>
            </li>
            <li>
              <a href="#info-lomba-pihak-lain">Info lomba dari pihak lain</a>
            </li>
            <li>
              <a href="#perubahan-ketentuan-kontak">
                Perubahan ketentuan dan cara menghubungi kami
              </a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="tentang-layanan" className="section-title">
            1. Tentang layanan ini
          </h2>
          <p>
            Lombakita adalah platform yang mempertemukan kandidat dengan kompetisi yang
            diselenggarakan oleh institusi. Layanan ini dioperasikan oleh tim Lombakita, yang dapat
            dihubungi melalui <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
          <p>
            Lombakita menyediakan tempat kompetisi diumumkan, didaftari, dan dikelola. Kompetisi itu
            sendiri dijalankan oleh penyelenggaranya, termasuk penilaian dan penentuan pemenang.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="siapa-dapat-mendaftar" className="section-title">
            2. Siapa yang dapat mendaftar
          </h2>
          <p>
            Pendaftaran akun terbuka untuk siapa saja. Tidak ada batasan usia, tidak ada syarat
            status pelajar atau mahasiswa, dan tidak ada keharusan berafiliasi dengan kampus mana
            pun. Pelajar, mahasiswa, lulusan baru, dan profesional sama-sama dapat menjadi kandidat.
          </p>
          <p>
            Saat mendaftar, Anda melengkapi profil berisi nama lengkap, nomor telepon, status saat
            ini, dan tanggal lahir. Data ini dicatat sebagai keterangan diri Anda dan tidak
            digunakan untuk membatasi kompetisi yang boleh Anda ikuti.
          </p>
          <p>
            Penyelenggara kompetisi dapat menetapkan persyaratannya sendiri di halaman kompetisi.
            Persyaratan itu milik penyelenggara dan dinilai oleh penyelenggara.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="akun-nama-pengguna" className="section-title">
            3. Akun dan nama pengguna
          </h2>
          <p>
            Anda dapat membuat akun dengan email dan password, atau dengan akun Google. Satu alamat
            email hanya dapat dipakai untuk satu akun. Anda bertanggung jawab menjaga kerahasiaan
            password Anda.
          </p>
          <p>
            Sebagian nama pengguna dicadangkan karena akan bertabrakan dengan alamat halaman di
            situs ini, misalnya nama yang sama dengan alamat halaman sistem. Nama pengguna yang
            dicadangkan tidak dapat dipakai.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peran-penyelenggara-kompetisi" className="section-title">
            4. Peran penyelenggara kompetisi
          </h2>
          <p>
            Setiap akun dapat menjadi penyelenggara lewat langkah Mulai menyelenggarakan kompetisi,
            tanpa membuat akun baru. Penyelenggara menerbitkan kompetisi lewat ruang kerja, atas
            nama sendiri dengan ruang kerja Pribadi atau atas nama organisasi.
          </p>
          <p>
            Penyelenggara yang menentukan isi kompetisi: jadwal, tahapan, hadiah, persyaratan, biaya
            pendaftaran, dan siapa yang menang. Lombakita tidak menilai peserta dan tidak ikut
            menentukan hasil.
          </p>
          <p>
            Pertanyaan dan keberatan tentang jalannya sebuah kompetisi ditujukan kepada
            penyelenggara kompetisi tersebut.
          </p>
          <p>
            Saat menerbitkan kompetisi, penyelenggara mencantumkan satu sampai sepuluh kontak
            panitia, masing-masing dengan nama, nomor WhatsApp atau telepon, dan peran.
            Penyelenggara hanya boleh mencantumkan orang yang sudah setuju kontaknya tampil, dan
            dengan menerbitkan, penyelenggara menyatakan persetujuan itu ada serta menyetujui kontak
            tersebut tampil untuk umum di halaman kompetisi dan dapat muncul di mesin pencari.
            Kontak dihapus dari kompetisi jika akun yang pendaftaran penyelenggaranya dengan nomor
            tersebut sudah disetujui dihapus, jika penyelenggara terverifikasi yang mencantumkan
            nomor tersebut dalam pendaftaran penyelenggaranya dihapus, atau jika orang yang
            tercantum meminta tim Lombakita menghapusnya.
          </p>
          <p>
            Penyelenggara dapat menandai pemenang yang namanya tampil untuk umum di halaman
            kompetisi setelah hasil diumumkan.
          </p>
          <p>
            Penyelenggara dapat menghapus seorang peserta atau seluruh tim dari kompetisinya sampai
            acara dimulai, dengan alasan yang ditampilkan kepada peserta tersebut. Peserta yang
            dihapus tidak dapat mendaftar lagi pada kompetisi itu dan tidak dapat memberi ulasan.
            Penyelenggara dapat membatalkan penghapusan dalam 24 jam selama pendaftaran belum
            ditutup. Setelah acara dimulai, penyelenggara tidak dapat menghapus peserta. Setiap
            penghapusan dan pembatalannya dicatat dan dapat diperiksa oleh tim Lombakita.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="biaya-pendaftaran" className="section-title">
            5. Biaya pendaftaran dan cara pembayaran
          </h2>
          <p>
            Sebagian kompetisi memungut biaya pendaftaran. Besaran biaya ditetapkan oleh institusi
            penyelenggara dan dibayarkan langsung kepada institusi tersebut. Lombakita tidak
            menampung, menyimpan, atau meneruskan uang pendaftaran Anda.
          </p>
          <p>Saat ini pembayaran dilakukan melalui transfer manual. Alurnya sebagai berikut:</p>
          <ol className="document-list prose-list">
            <li>
              Anda mendaftar, lalu halaman pendaftaran menampilkan rekening tujuan milik
              penyelenggara beserta jumlah yang harus dibayar.
            </li>
            <li>Anda melakukan transfer langsung ke rekening tersebut.</li>
            <li>Anda mengunggah bukti transfer pada halaman pendaftaran Anda.</li>
            <li>
              Institusi penyelenggara yang memeriksa dan memutuskan bukti transfer Anda diterima
              atau ditolak. Keputusan itu bukan keputusan Lombakita.
            </li>
          </ol>
          <p>
            Jika bukti transfer ditolak, alasan penolakan ditampilkan pada halaman pendaftaran Anda.
            Penyelenggara dapat mengizinkan Anda mengirim ulang bukti yang baru.
          </p>
          <p>
            Setiap pembayaran memiliki batas waktu. Selama bukti transfer Anda sedang ditinjau,
            batas waktu itu tidak berjalan. Jika batas waktu terlewat tanpa pembayaran yang
            diterima, pendaftaran dibatalkan secara otomatis.
          </p>
          <p>
            Untuk pendaftaran tim, biaya dibayar satu kali untuk seluruh tim. Anggota tim mana pun
            dapat mengirim bukti transfer, dan catatan pembayaran menyimpan nama anggota yang
            mengirimnya. Pastikan hanya satu anggota yang mentransfer.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pembayaran-tidak-dapat-ditarik" className="section-title">
            6. Pembayaran tidak dapat ditarik kembali atas permintaan Anda
          </h2>
          <p>
            Setelah Anda mengirim bukti transfer, pendaftaran berbayar tidak dapat Anda batalkan
            sendiri dan biaya yang sudah dibayarkan tidak dikembalikan atas permintaan Anda. Tombol
            pembatalan tidak ditampilkan pada keadaan ini, karena keputusannya memang sudah tidak
            ada pada Anda.
          </p>
          <p>
            Uangnya ada pada penyelenggara, bukan pada Lombakita. Jika Anda merasa ada kekeliruan,
            hubungi penyelenggara kompetisi. Bila penyelenggara tidak dapat dihubungi, hubungi kami
            melalui jalur pada bagian 16.
          </p>
          <p>
            Jika penyelenggara menghapus Anda dari kompetisi setelah Anda membayar, uangnya tetap
            ada pada penyelenggara. Hubungi penyelenggara tentang pengembalian dana. Lombakita tidak
            menjanjikan pengembalian dana.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pembatalan-kompetisi" className="section-title">
            7. Pembatalan kompetisi oleh penyelenggara
          </h2>
          <p>
            Penyelenggara tidak dapat menarik atau membatalkan sendiri sebuah kompetisi yang sudah
            memiliki pendaftaran berbayar. Sistem menolak tindakan itu.
          </p>
          <p>
            Kompetisi semacam itu hanya dapat dihentikan melalui tim operasional Lombakita, supaya
            ada pihak yang mencatat dan menangani peserta yang sudah membayar.
          </p>
          <p>
            Keadaan ini berbeda dari bagian 6 dan tidak diatur olehnya. Bagian 6 berlaku ketika Anda
            sendiri yang membatalkan; di sini Anda tidak membatalkan apa pun, melainkan kompetisi
            yang Anda bayar tidak jadi berjalan. Karena itu bagian 6 tidak dapat dipakai untuk
            menolak pengembalian biaya Anda dalam keadaan ini.
          </p>
          <p>
            Uang pendaftaran ada pada penyelenggara, bukan pada Lombakita, sehingga penyelesaiannya
            ditangani bersama penyelenggara melalui tim operasional kami. Kami menyampaikan apa
            adanya: saat ini belum ada proses pengembalian dana otomatis di dalam aplikasi, jadi
            penyelesaian dilakukan per kasus. Hubungi kami melalui jalur pada bagian 16.
          </p>
          <p>
            Jika penyelenggara menetapkan jumlah peserta minimum, kompetisi hanya dipastikan
            berjalan jika jumlah itu tercapai saat pendaftaran ditutup. Setelah pendaftaran ditutup,
            Anda tidak dapat membatalkan pendaftaran sendiri dan penyelenggara tidak dapat lagi
            menarik kompetisi dari penayangan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="dokumen-peserta" className="section-title">
            8. Dokumen peserta
          </h2>
          <p>
            Penyelenggara dapat meminta dokumen kepada peserta pada sebuah kompetisi, misalnya untuk
            memeriksa identitas atau memenuhi persyaratan lomba. Permintaan itu berlaku per
            kompetisi dan hanya muncul jika penyelenggara memintanya.
          </p>
          <p>
            Penyelenggara dapat menetapkan daftar dokumen yang diminta saat Anda mendaftar. Pada
            pendaftaran tim, sebuah dokumen dapat diminta dari setiap anggota atau satu kali untuk
            seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau menghapus dokumen tim.
            Unggahan dokumen ditutup saat acara dimulai.
          </p>
          <p>
            Status pemeriksaan dokumen tidak membuka atau menutup akses Anda ke bagian mana pun di
            Lombakita. Dokumen yang diminta adalah urusan antara Anda dan penyelenggara kompetisi
            tersebut.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penangguhan-akun" className="section-title">
            9. Penangguhan akun
          </h2>
          <p>
            Tim Lombakita dapat menangguhkan akun setelah peninjauan internal, misalnya karena
            penyalahgunaan layanan, identitas yang dipalsukan, atau tindakan yang merugikan peserta
            lain maupun penyelenggara.
          </p>
          <p>
            Akun yang ditangguhkan tidak dapat masuk ke Lombakita. Anda akan diarahkan ke halaman
            pemberitahuan yang memuat alamat untuk mengajukan banding. Alasan penangguhan dicatat
            pada sistem kami.
          </p>
          <p>
            Tim Lombakita juga dapat menangguhkan sebuah ruang kerja, dengan alasan yang dicatat.
            Halaman ruang kerja yang ditangguhkan dan kompetisinya tidak tampil untuk umum,
            kompetisinya tidak dapat diterbitkan, dan data pesertanya tidak dapat diekspor.
            Penyelenggara tetap dapat melihat nama dan status peserta.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="berkas-diunggah" className="section-title">
            10. Berkas yang Anda unggah
          </h2>
          <p>
            Anda dapat mengunggah berkas ke Lombakita, misalnya foto profil, sampul profil, CV,
            sertifikat, dokumen yang diminta penyelenggara, dan bukti transfer. Anda menyatakan
            berhak atas berkas yang Anda unggah.
          </p>
          <p>
            Berkas Anda hanya dipakai untuk menjalankan layanan ini. Rincian tentang penyimpanan dan
            siapa yang dapat melihatnya ada pada{" "}
            <Link href="/kebijakan-privasi">Kebijakan Privasi</Link>.
          </p>
          <p>
            Karya yang ada saat batas pengumpulan berakhir adalah karya yang dinilai. Karya itu
            terkunci dan disimpan sebagai bagian dari hasil lomba. Setiap kali Anda mengunggah atau
            mengganti karya, Anda menerima pemberitahuan, dan pada tim seluruh anggota menerimanya.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="batas-tanggung-jawab" className="section-title">
            11. Batas tanggung jawab
          </h2>
          <p>
            Lombakita menyediakan tempat kompetisi diumumkan dan dikelola. Kami tidak menampung uang
            pendaftaran, tidak menjalankan penilaian, dan tidak menjamin sebuah kompetisi akan
            berjalan sesuai rencana penyelenggaranya.
          </p>
          <p>
            Kami berusaha menjaga layanan tetap dapat diakses, tetapi tidak menjanjikan layanan
            bebas gangguan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="status-tepercaya-pedoman" className="section-title">
            12. Status tepercaya dan pedoman kompetisi
          </h2>
          <p>
            Kompetisi dari penyelenggara tepercaya langsung tayang saat diterbitkan. Penyelenggara
            menjadi tepercaya jika mengonfirmasi Email organisasi pada domain organisasi dengan kode
            yang kami kirim ke alamat itu, jika email akunnya sudah terkonfirmasi dan berada pada
            domain organisasi, jika staf Lombakita menyetujui kompetisi pertamanya, atau jika ruang
            kerjanya mendapat centang lewat media sosial atau dokumen. Email dari layanan email
            gratis atau sekali pakai tidak membuat penyelenggara tepercaya. Satu Email organisasi
            hanya dapat dipakai untuk satu akun.
          </p>
          <p>
            Anggota ruang kerja yang pemiliknya tepercaya dapat langsung menerbitkan kompetisi di
            ruang kerja itu.
          </p>
          <p>
            Kompetisi pertama dari penyelenggara yang belum tepercaya diperiksa staf sebelum tayang.
            Jika staf menolaknya, staf menyebut pedoman kompetisi yang belum dipenuhi beserta
            catatan. Penyelenggara dapat memperbaiki draf lalu mengirimnya lagi tanpa batas.
          </p>
          <p>
            Setiap kompetisi yang tayang di Lombakita wajib memenuhi{" "}
            <Link href="/panduan#pedoman">Pedoman kompetisi</Link> yang tercantum di halaman
            Panduan. Staf memakai pedoman itu saat memeriksa kompetisi pertama penyelenggara, saat
            menindaklanjuti laporan, dan saat membekukan atau membatalkan kompetisi.
          </p>
          <p>
            Staf Lombakita dapat mencabut status tepercaya penyelenggara dengan alasan yang dicatat.
            Kompetisi yang sudah tayang tetap tayang dan tetap dapat dijalankan, termasuk memeriksa
            bukti transfer, mengirim pengumuman, dan mengisi hasil, tetapi judul, deskripsi, hadiah,
            biaya, dan jadwalnya tidak dapat diubah oleh penyelenggara itu. Kompetisi berikutnya
            diperiksa staf sebelum tayang.
          </p>
          <p>
            Jika status tepercaya Anda dicabut, jangan membuat akun baru untuk menghindari
            pemeriksaan staf. Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa
            staf sebelum kompetisinya tayang. Keberatan atas pencabutan dapat dikirim ke{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja-centang" className="section-title">
            13. Ruang kerja dan centang
          </h2>
          <p>
            Semua ruang kerja memiliki aturan yang sama. Jenis yang dipilih saat membuat ruang
            kerja, seperti Pribadi atau Perusahaan, hanya label, kecuali ruang kerja Pribadi tidak
            dapat meminta centang lewat dokumen. Satu akun dapat memiliki paling banyak 3 ruang
            kerja. Setiap ruang kerja yang tidak ditangguhkan memiliki halaman publik yang dapat
            muncul di mesin pencari.
          </p>
          <p>
            Centang menunjukkan bahwa ruang kerja itu benar milik organisasi yang namanya dipakai.
            Kompetisi gratis dapat tayang tanpa centang. Kompetisi berbayar hanya dapat diterbitkan
            oleh ruang kerja yang bercentang.
          </p>
          <p>
            Centang didapat lewat salah satu jalur berikut: domain Email organisasi pemilik sama
            dengan domain situs web resmi ruang kerja, tautan ke halaman ruang kerja di Lombakita
            dipasang di bio akun media sosial resmi organisasi (Instagram, TikTok, X, Facebook,
            LinkedIn, YouTube, atau Threads) atau di halaman tautan yang ditautkan dari bio itu lalu
            diperiksa staf, atau dokumen yang diperiksa staf.
          </p>
          <p>
            Mengubah situs web atau nama ruang kerja yang bercentang menghapus centangnya sampai
            ruang kerja itu lolos lagi. Staf dapat memeriksa nama ruang kerja yang bercentang lewat
            domain, yaitu sebelum kompetisi berbayar pertamanya tayang, saat ada laporan, atau saat
            ada keluhan dari organisasi yang namanya dipakai, lalu dapat meminta bukti nama. Jika
            bukti tidak dikirim dalam 28 hari, centang hilang dengan sendirinya. Keluhan dari
            pemilik sah nama itu memungkinkan staf bertindak sebelum 28 hari berakhir. Staf juga
            dapat mencabut centang, serta mengubah nama atau alamat ruang kerja, dengan alasan yang
            dicatat.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan-pemeriksaan-pembatalan-penipuan" className="section-title">
            14. Laporan, pemeriksaan, dan pembatalan karena penipuan
          </h2>
          <p>
            Akun yang sudah masuk dapat melaporkan sebuah kompetisi satu kali, dengan memilih alasan
            Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya dengan catatan.
            Penyelenggara tidak dapat melaporkan kompetisinya sendiri. Laporan dibaca staf
            Lombakita, dan penyelenggara tidak diberi tahu siapa yang melapor.
          </p>
          <p>
            Jika staf menduga sebuah kompetisi melanggar pedoman kompetisi, staf dapat membekukannya
            dengan menyebut pedoman yang dilanggar dan catatan untuk penyelenggara. Selama
            dibekukan, halaman kompetisi tetap dapat dibuka dengan pemberitahuan bahwa kompetisi
            sedang diperiksa, kompetisi tidak tampil di daftar dan pencarian, pendaftaran baru,
            pembentukan tim, bergabung ke tim, dan pengiriman bukti transfer ditutup, serta unggahan
            dokumen dan karya dijeda. Pendaftaran yang sudah ada dan berkas yang sudah dikirim tetap
            tersimpan. Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti
            transfer yang sudah dikirim, dan tidak dapat menarik kompetisi itu.
          </p>
          <p>
            Selama dibekukan, batas hari pembatalan sebelum acara tidak berlaku, sehingga
            pendaftaran dapat dibatalkan sampai acara dimulai. Aturan pembatalan lain tetap berlaku,
            termasuk bagian 6.
          </p>
          <p>
            Staf menargetkan keputusan paling lambat 7 hari setelah pembekuan: mencabut pembekuan,
            atau membatalkan kompetisi karena penipuan. Jika pembekuan dicabut, kompetisi kembali
            seperti semula. Jika ada tanggal yang terlewat selama pembekuan, kompetisi tetap terbit
            tetapi tidak tampil di daftar dan tidak menerima pendaftaran baru sampai penyelenggara
            memperbarui jadwal lalu menekan Tampilkan lagi. Batas waktu pembayaran yang sedang
            berjalan diperpanjang sebanyak hari pembekuan.
          </p>
          <p>
            Jika penipuan terbukti, staf dapat membatalkan kompetisi itu, juga jika sudah ada bukti
            transfer yang menunggu pemeriksaan atau sudah diverifikasi. Semua pendaftaran
            dibatalkan, tim dibubarkan, ruang kerja penyelenggaranya ditangguhkan, dan kompetisi
            lain dari ruang kerja itu yang masih berjalan ikut dibekukan sampai staf memutuskan.
            Halaman kompetisi menyebut bahwa kompetisi dibatalkan oleh Lombakita karena melanggar
            pedoman kompetisi.
          </p>
          <p>
            Uang pendaftaran yang sudah ditransfer ada pada penyelenggara, bukan pada Lombakita.
            Peserta yang sudah membayar kami minta menyimpan bukti transfer, melaporkan transfer itu
            ke banknya, dan menghubungi kami melalui jalur pada bagian 16 jika butuh bantuan. Bagian
            6 tidak berlaku pada pembatalan ini, karena bukan peserta yang membatalkan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="info-lomba-pihak-lain" className="section-title">
            15. Info lomba dari pihak lain
          </h2>
          <p>
            Lombakita menampilkan info lomba yang diselenggarakan dan dikelola pihak lain. Info ini
            disalin dari unggahan publik penyelenggara, dengan nama penyelenggara dan sumbernya,
            tanpa menambah atau mengurangi klaim penyelenggara.
          </p>
          <p>
            Lombakita tidak mengelola pendaftaran, pembayaran, penjurian atau hasil lomba tersebut,
            dan tidak memungut biaya dari penyelenggara.
          </p>
          <p>
            Info bisa tidak akurat atau berubah sewaktu-waktu di pihak penyelenggara. Lombakita
            tidak bertanggung jawab atas perubahan yang dibuat penyelenggara di pihaknya. Pengguna
            wajib memeriksa tautan resmi penyelenggara.
          </p>
          <p>
            Penyelenggara dapat meminta penurunan lewat formulir di halaman lomba, dan dapat
            mengklaim listing tersebut untuk dikelola secara pribadi.
          </p>
          <p>
            Pengguna yang membagikan info lomba wajib menyalin info dari unggahan asli apa adanya.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="perubahan-ketentuan-kontak" className="section-title">
            16. Perubahan ketentuan dan cara menghubungi kami
          </h2>
          <p>
            Ketentuan ini dapat berubah seiring perubahan produk. Versi dan tanggal berlaku
            tercantum di bagian atas halaman ini.
          </p>
          <p>
            Untuk pertanyaan, keluhan, atau sengketa yang berkaitan dengan ketentuan ini, hubungi{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> atau lihat
            keterangan lengkap pada halaman <Link href="/kontak">Kontak</Link>.
          </p>
        </section>
      </div>
    </main>
  );
}
