import Link from "next/link";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";

/**
 * Every clause here describes behaviour that exists in this codebase today. The mapping from each
 * heading to the behaviour and the decision that backs it is kept in
 * `docs/legal/clause-provenance.md`, so the document can be fact-checked against the product
 * rather than read for plausibility. A clause with nothing behind it does not belong on this page.
 */
export function TermsInIndonesian() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Syarat & Ketentuan</h1>
          <p>
            Ketentuan ini mengatur penggunaan Lombakita oleh kandidat dan oleh penyelenggara lomba.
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
              <a href="#peran-penyelenggara-kompetisi">Peran penyelenggara lomba</a>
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
              <a href="#pembatalan-kompetisi">Pembatalan lomba oleh penyelenggara</a>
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
              <a href="#status-tepercaya-pedoman">Status tepercaya dan pedoman lomba</a>
            </li>
            <li>
              <a href="#ruang-kerja-centang">Institusi dan centang</a>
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
            Lombakita adalah platform yang mempertemukan kandidat dengan lomba yang diselenggarakan
            oleh institusi. Layanan ini dioperasikan oleh tim Lombakita, yang dapat dihubungi
            melalui <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
          <p>
            Lombakita menyediakan tempat lomba diumumkan, didaftari, dan dikelola. Lomba itu sendiri
            dijalankan oleh penyelenggaranya, termasuk penilaian dan penentuan pemenang.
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
            digunakan untuk membatasi lomba yang boleh Anda ikuti.
          </p>
          <p>
            Penyelenggara lomba dapat menetapkan persyaratannya sendiri di halaman lomba.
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
          <p>
            Jika Anda menghubungkan aplikasi seperti Claude ke akun Anda, yang dilakukan aplikasi
            itu dengan izin Anda dianggap dilakukan dari akun Anda. Anda dapat memutuskan
            hubungannya kapan saja di menu akun, Aplikasi terhubung.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peran-penyelenggara-kompetisi" className="section-title">
            4. Peran penyelenggara lomba
          </h2>
          <p>
            Setiap akun dapat menjadi penyelenggara lewat langkah Mulai menyelenggarakan lomba,
            tanpa membuat akun baru. Penyelenggara menerbitkan lomba lewat institusi, atas nama
            sendiri dengan institusi Pribadi atau atas nama organisasi.
          </p>
          <p>
            Penyelenggara yang menentukan isi lomba: jadwal, tahapan, hadiah, persyaratan, biaya
            pendaftaran, dan siapa yang menang. Lombakita tidak menilai peserta dan tidak ikut
            menentukan hasil.
          </p>
          <p>
            Pertanyaan dan keberatan tentang jalannya sebuah lomba ditujukan kepada penyelenggara
            lomba tersebut.
          </p>
          <p>
            Saat menerbitkan lomba, penyelenggara mencantumkan satu sampai sepuluh kontak panitia,
            masing-masing dengan nama, nomor WhatsApp atau telepon, dan peran. Penyelenggara hanya
            boleh mencantumkan orang yang sudah setuju kontaknya tampil, dan dengan menerbitkan,
            penyelenggara menyatakan persetujuan itu ada serta menyetujui kontak tersebut tampil
            untuk umum di halaman lomba dan dapat muncul di mesin pencari. Kontak dihapus dari lomba
            jika akun yang pendaftaran penyelenggaranya dengan nomor tersebut sudah disetujui
            dihapus, jika penyelenggara terverifikasi yang mencantumkan nomor tersebut dalam
            pendaftaran penyelenggaranya dihapus, atau jika orang yang tercantum meminta tim
            Lombakita menghapusnya.
          </p>
          <p>
            Penyelenggara dapat menandai pemenang yang namanya tampil untuk umum di halaman lomba
            setelah hasil diumumkan.
          </p>
          <p>
            Penyelenggara dapat menghapus seorang peserta atau seluruh tim dari lombanya sampai
            acara dimulai, dengan alasan yang ditampilkan kepada peserta tersebut. Peserta yang
            dihapus tidak dapat mendaftar lagi pada lomba itu dan tidak dapat memberi ulasan.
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
            Sebagian lomba memungut biaya pendaftaran. Besaran biaya ditetapkan oleh institusi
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
            Anda mendapat waktu 24 jam sejak penolakan untuk mengirim bukti baru dengan biaya yang
            sama, paling lambat sampai acara dimulai. Waktu itu menggantikan batas waktu pembayaran
            sebelumnya. Jika tidak ada bukti baru yang dikirim sampai waktu itu habis, pendaftaran
            dibatalkan secara otomatis. Sejak penolakan kedua, penyelenggara dapat memutuskan bahwa
            bukti baru tidak dapat dikirim lagi. Jika demikian, hanya tim Lombakita yang dapat
            memberi Anda kesempatan lagi. Hubungi tim Lombakita lewat halaman Kontak sebelum waktu
            24 jam itu habis dan sebelum acara dimulai. Jika tim Lombakita membatalkan bukti
            transfer Anda, Anda mendapat waktu 24 jam sejak pembatalan itu untuk mengirim bukti baru
            dengan biaya yang sama, paling lambat sampai acara dimulai.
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
            hubungi penyelenggara lomba. Bila penyelenggara tidak dapat dihubungi, hubungi kami
            melalui jalur pada bagian 16.
          </p>
          <p>
            Jika penyelenggara menghapus Anda dari lomba setelah Anda membayar, uangnya tetap ada
            pada penyelenggara. Hubungi penyelenggara tentang pengembalian dana. Lombakita tidak
            menjanjikan pengembalian dana.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pembatalan-kompetisi" className="section-title">
            7. Pembatalan lomba oleh penyelenggara
          </h2>
          <p>
            Penyelenggara tidak dapat menarik atau membatalkan sendiri sebuah lomba yang sudah
            memiliki pendaftaran berbayar. Sistem menolak tindakan itu. Terdapat suatu pengecualian,
            yaitu jika jumlah peserta berada di bawah minimum setelah pendaftaran ditutup,
            penyelenggara dapat membatalkan lomba atau cabang itu sebelum acara dimulai.
          </p>
          <p>
            Di luar pengecualian itu, lomba semacam itu hanya dapat dihentikan melalui tim
            operasional Lombakita, supaya ada pihak yang mencatat dan menangani peserta yang sudah
            membayar.
          </p>
          <p>
            Keadaan ini berbeda dari bagian 6 dan tidak diatur olehnya. Bagian 6 berlaku ketika Anda
            sendiri yang membatalkan; di sini Anda tidak membatalkan apa pun, melainkan lomba yang
            Anda bayar tidak jadi berjalan. Karena itu bagian 6 tidak dapat dipakai untuk menolak
            pengembalian biaya Anda dalam keadaan ini.
          </p>
          <p>
            Uang pendaftaran ada pada penyelenggara, bukan pada Lombakita, sehingga penyelesaiannya
            ditangani bersama penyelenggara melalui tim operasional kami. Kami menyampaikan apa
            adanya: saat ini belum ada proses pengembalian dana otomatis di dalam aplikasi, jadi
            penyelesaian dilakukan per kasus. Hubungi kami melalui jalur pada bagian 16.
          </p>
          <p>
            Jika penyelenggara menetapkan jumlah peserta minimum, lomba hanya dipastikan berjalan
            jika jumlah itu tercapai saat pendaftaran ditutup. Pendaftaran yang belum dibayar sampai
            batas waktu pembayarannya tidak ikut dihitung. Setelah pendaftaran ditutup, Anda tidak
            dapat membatalkan pendaftaran sendiri dan penyelenggara tidak dapat lagi menarik lomba
            dari penayangan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="dokumen-peserta" className="section-title">
            8. Dokumen peserta
          </h2>
          <p>
            Penyelenggara dapat meminta dokumen kepada peserta pada sebuah lomba, misalnya untuk
            memeriksa identitas atau memenuhi persyaratan lomba. Permintaan itu berlaku per lomba
            dan hanya muncul jika penyelenggara memintanya.
          </p>
          <p>
            Penyelenggara dapat menetapkan daftar dokumen yang diminta saat Anda mendaftar. Pada
            pendaftaran tim, sebuah dokumen dapat diminta dari setiap anggota atau satu kali untuk
            seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau menghapus dokumen tim.
            Unggahan dokumen ditutup saat acara dimulai.
          </p>
          <p>
            Status pemeriksaan dokumen tidak membuka atau menutup akses Anda ke bagian mana pun di
            Lombakita. Dokumen yang diminta adalah urusan antara Anda dan penyelenggara lomba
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
            Tim Lombakita juga dapat menangguhkan sebuah institusi, dengan alasan yang dicatat.
            Halaman institusi yang ditangguhkan dan lombanya tidak tampil untuk umum, lombanya tidak
            dapat diterbitkan, dan data pesertanya tidak dapat diekspor. Penyelenggara tetap dapat
            melihat nama dan status peserta. Lomba institusi yang masih berjalan ikut dibekukan dan
            tetap beku sampai staf mencabut pembekuannya satu per satu, juga setelah institusi
            dipulihkan.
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
            Lombakita menyediakan tempat lomba diumumkan dan dikelola. Kami tidak menampung uang
            pendaftaran, tidak menjalankan penilaian, dan tidak menjamin sebuah lomba akan berjalan
            sesuai rencana penyelenggaranya.
          </p>
          <p>
            Kami berusaha menjaga layanan tetap dapat diakses, tetapi tidak menjanjikan layanan
            bebas gangguan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="status-tepercaya-pedoman" className="section-title">
            12. Status tepercaya dan pedoman lomba
          </h2>
          <p>
            Lomba dari penyelenggara tepercaya langsung tayang saat diterbitkan. Penyelenggara
            menjadi tepercaya jika mengonfirmasi Email organisasi pada domain organisasi dengan kode
            yang kami kirim ke alamat itu, jika email akunnya sudah terkonfirmasi dan berada pada
            domain organisasi, jika staf Lombakita menyetujui lomba pertamanya, atau jika
            institusinya mendapat centang lewat media sosial atau dokumen. Email dari layanan email
            gratis atau sekali pakai tidak membuat penyelenggara tepercaya. Satu Email organisasi
            hanya dapat dipakai untuk satu akun.
          </p>
          <p>
            Anggota institusi yang pemiliknya tepercaya dapat langsung menerbitkan lomba di
            institusi itu.
          </p>
          <p>
            Lomba pertama dari penyelenggara yang belum tepercaya diperiksa staf sebelum tayang.
            Jika staf menolaknya, staf menyebut pedoman lomba yang belum dipenuhi beserta catatan.
            Penyelenggara dapat memperbaiki draf lalu mengirimnya lagi tanpa batas.
          </p>
          <p>
            Setiap lomba yang tayang di Lombakita wajib memenuhi{" "}
            <Link href="/panduan#pedoman">Pedoman lomba</Link> yang tercantum di halaman Panduan.
            Staf memakai pedoman itu saat memeriksa lomba pertama penyelenggara, saat
            menindaklanjuti laporan, dan saat membekukan atau membatalkan lomba.
          </p>
          <p>
            Staf Lombakita dapat mencabut status tepercaya penyelenggara dengan alasan yang dicatat.
            Lomba yang sudah tayang tetap tayang dan tetap dapat dijalankan, termasuk memeriksa
            bukti transfer, mengirim pengumuman, dan mengisi hasil, tetapi judul, deskripsi, hadiah,
            biaya, dan jadwalnya tidak dapat diubah oleh penyelenggara itu. Lomba berikutnya
            diperiksa staf sebelum tayang.
          </p>
          <p>
            Jika status tepercaya Anda dicabut, jangan membuat akun baru untuk menghindari
            pemeriksaan staf. Akun baru dengan email atau nomor ponsel yang sama tetap diperiksa
            staf sebelum lombanya tayang. Keberatan atas pencabutan dapat dikirim ke{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja-centang" className="section-title">
            13. Institusi dan centang
          </h2>
          <p>
            Semua institusi memiliki aturan yang sama. Jenis yang dipilih saat membuat institusi,
            seperti Pribadi atau Perusahaan, hanya label, kecuali institusi Pribadi tidak dapat
            meminta centang lewat dokumen. Satu akun dapat memiliki paling banyak 3 institusi.
            Setiap institusi yang tidak ditangguhkan memiliki halaman publik yang dapat muncul di
            mesin pencari.
          </p>
          <p>
            Centang menunjukkan bahwa institusi itu benar milik organisasi yang namanya dipakai.
            Lomba gratis dapat tayang tanpa centang. Lomba berbayar hanya dapat diterbitkan oleh
            institusi yang bercentang.
          </p>
          <p>
            Centang didapat lewat salah satu jalur berikut: domain Email organisasi pemilik sama
            dengan domain situs web resmi institusi, tautan ke halaman institusi di Lombakita
            dipasang di bio akun media sosial resmi organisasi (Instagram, TikTok, X, Facebook,
            LinkedIn, YouTube, atau Threads) atau di halaman tautan yang ditautkan dari bio itu lalu
            diperiksa staf, atau dokumen yang diperiksa staf.
          </p>
          <p>
            Mengubah situs web atau nama institusi yang bercentang menghapus centangnya sampai
            institusi itu lolos lagi. Staf dapat memeriksa nama institusi yang bercentang lewat
            domain, yaitu sebelum lomba berbayar pertamanya tayang, saat ada laporan, atau saat ada
            keluhan dari organisasi yang namanya dipakai, lalu dapat meminta bukti nama. Jika bukti
            tidak dikirim dalam 28 hari, centang hilang dengan sendirinya. Keluhan dari pemilik sah
            nama itu memungkinkan staf bertindak sebelum 28 hari berakhir. Staf juga dapat mencabut
            centang, serta mengubah nama atau alamat institusi, dengan alasan yang dicatat.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan-pemeriksaan-pembatalan-penipuan" className="section-title">
            14. Laporan, pemeriksaan, dan pembatalan karena penipuan
          </h2>
          <p>
            Akun yang sudah masuk dapat melaporkan sebuah lomba satu kali, dengan memilih alasan
            Penipuan, Informasi palsu, Konten tidak pantas, atau Lainnya dengan catatan.
            Penyelenggara tidak dapat melaporkan lombanya sendiri. Laporan dibaca staf Lombakita,
            dan penyelenggara tidak diberi tahu siapa yang melapor.
          </p>
          <p>
            Jika staf menduga sebuah lomba melanggar pedoman lomba, staf dapat membekukannya dengan
            menyebut pedoman yang dilanggar dan catatan untuk penyelenggara. Selama dibekukan,
            halaman lomba tetap dapat dibuka dengan pemberitahuan bahwa lomba sedang diperiksa,
            lomba tidak tampil di daftar dan pencarian, pendaftaran baru, pembentukan tim, bergabung
            ke tim, dan pengiriman bukti transfer ditutup, serta unggahan dokumen dan karya dijeda.
            Pendaftaran yang sudah ada dan berkas yang sudah dikirim tetap tersimpan. Penyelenggara
            hanya dapat melihat data serta memverifikasi atau menolak bukti transfer yang sudah
            dikirim, dan tidak dapat menarik lomba itu.
          </p>
          <p>
            Selama dibekukan, batas hari pembatalan sebelum acara tidak berlaku, sehingga
            pendaftaran dapat dibatalkan sampai pendaftaran lomba ditutup. Aturan pembatalan lain
            tetap berlaku, termasuk bagian 6 dan bagian 7.
          </p>
          <p>
            Staf menargetkan keputusan paling lambat 7 hari setelah pembekuan: mencabut pembekuan,
            atau membatalkan lomba karena penipuan. Jika lomba dibekukan karena staf menangguhkan
            institusinya, target 7 hari ini tidak berlaku. Jika pembekuan dicabut, lomba kembali
            seperti semula. Jika ada tanggal yang terlewat selama pembekuan, lomba tetap terbit
            tetapi tidak tampil di daftar dan tidak menerima pendaftaran baru sampai penyelenggara
            memperbarui jadwal lalu menekan Tampilkan lagi. Batas waktu pembayaran yang sedang
            berjalan diperpanjang sebanyak hari pembekuan, paling lambat sampai acara dimulai. Jika
            acara sudah dimulai saat pembekuan dicabut, pendaftaran berbayar tanpa pembayaran yang
            diverifikasi dan tanpa bukti yang menunggu pemeriksaan dibatalkan secara otomatis.
          </p>
          <p>
            Jika penipuan terbukti, staf dapat membatalkan lomba itu, juga jika sudah ada bukti
            transfer yang menunggu pemeriksaan atau sudah diverifikasi. Semua pendaftaran
            dibatalkan, tim dibubarkan, institusi penyelenggaranya ditangguhkan, dan lomba lain dari
            institusi itu yang masih berjalan ikut dibekukan sampai staf memutuskan. Halaman lomba
            menyebut bahwa lomba dibatalkan oleh Lombakita karena melanggar pedoman lomba.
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
            tercantum di bagian atas halaman ini. Dokumen ini tersedia dalam bahasa Indonesia dan
            bahasa Inggris. Kedua teks sama-sama mengikat.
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
