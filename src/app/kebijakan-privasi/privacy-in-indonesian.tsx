import Link from "next/link";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";

/**
 * Written against the schema, the upload paths, the retention job and the connector list as they
 * exist today, not against what the product intends to do later. The retention section says
 * plainly where no automatic deletion runs, because the alternative is a promise of a period that
 * no job enforces. `docs/legal/clause-provenance.md` maps each section to the code behind it.
 */
export function PrivacyInIndonesian() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Kebijakan Privasi</h1>
          <p>
            Halaman ini menjelaskan data yang kami simpan, alasannya, berapa lama disimpan, dan
            siapa saja yang menerimanya.
          </p>
          <p className="document-meta">
            <span>Versi {LEGAL_DOCUMENT.version}</span>
            <span>Berlaku sejak {LEGAL_DOCUMENT.effectiveDateLabel}</span>
            <span>Diperbarui {LEGAL_DOCUMENT.updatedDateLabel}</span>
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi-kebijakan">
          <h2 id="isi-kebijakan" className="section-title">
            Isi kebijakan
          </h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#pengelola-data">Siapa yang mengelola data Anda</a>
            </li>
            <li>
              <a href="#data-akun">Data akun</a>
            </li>
            <li>
              <a href="#data-profil">Data profil</a>
            </li>
            <li>
              <a href="#berkas-diunggah">Berkas yang Anda unggah</a>
            </li>
            <li>
              <a href="#lama-penyimpanan-data">Berapa lama data disimpan</a>
            </li>
            <li>
              <a href="#penerima-data">Pihak lain yang menerima data</a>
            </li>
            <li>
              <a href="#sesi-masuk">Sesi masuk</a>
            </li>
            <li>
              <a href="#analitik-pelacakan">Analitik dan pelacakan</a>
            </li>
            <li>
              <a href="#hak-anda">Hak Anda</a>
            </li>
            <li>
              <a href="#kontak-penyelenggara">Kontak penyelenggara pada halaman lomba</a>
            </li>
            <li>
              <a href="#data-penyelenggara-pemeriksaan-centang">
                Data penyelenggara, pemeriksaan, dan centang
              </a>
            </li>
            <li>
              <a href="#laporan-pemeriksaan-kompetisi">Laporan dan pemeriksaan lomba</a>
            </li>
            <li>
              <a href="#info-lomba-pihak-lain">Info lomba dari pihak lain</a>
            </li>
            <li>
              <a href="#catatan-dan-data-lain">Catatan dan data lain yang kami simpan</a>
            </li>
            <li>
              <a href="#perubahan-kebijakan">Perubahan kebijakan</a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="pengelola-data" className="section-title">
            1. Siapa yang mengelola data Anda
          </h2>
          <p>
            Data pada layanan ini dikelola oleh tim Lombakita. Untuk pertanyaan tentang data pribadi
            Anda, hubungi <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-akun" className="section-title">
            2. Data akun
          </h2>
          <p>Untuk setiap akun kami menyimpan:</p>
          <ul className="document-list bullet-list">
            <li>alamat email dan status verifikasi email;</li>
            <li>nama dan nama pengguna;</li>
            <li>bahasa akun, Indonesia atau Inggris;</li>
            <li>foto dari akun Google, jika Anda mendaftar dengan Google;</li>
            <li>pengenal akun Google yang ditautkan, jika Anda masuk dengan Google;</li>
            <li>
              kode untuk mengonfirmasi alamat email, membuat password baru, dan menerima undangan,
              dalam bentuk teracak;
            </li>
            <li>
              untuk akun staf, data verifikasi dua faktor dalam bentuk terenkripsi dan kode
              pemulihan dalam bentuk teracak;
            </li>
            <li>
              peran akun, status akun, serta waktu verifikasi peran kandidat dan penyelenggara;
            </li>
            <li>
              tingkat verifikasi dan status tepercaya akun penyelenggara, serta waktu pencabutannya
              jika status itu pernah dicabut staf;
            </li>
            <li>
              status penangguhan dan alasannya, jika akun Anda pernah ditangguhkan oleh tim kami;
            </li>
            <li>waktu pembuatan dan pembaruan akun.</li>
          </ul>
          <p>
            Password disimpan dalam bentuk teracak dan tidak dapat dibaca kembali oleh siapa pun,
            termasuk oleh kami.
          </p>
          <p>
            Jika Anda menghubungkan sebuah aplikasi, kami menyimpan nama aplikasinya, izinnya, waktu
            Anda masuk, waktu terhubung, dan waktu terakhir dipakai. Kode dan token aplikasi
            disimpan dalam bentuk hash.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-profil" className="section-title">
            3. Data profil
          </h2>
          <p>
            Saat mendaftar, setiap akun mengisi nama lengkap, nomor telepon, status saat ini, dan
            tanggal lahir. Saat Anda mulai menyelenggarakan lomba, nama dan nomor ponsel itu juga
            dipakai sebagai data penyelenggara Anda.
          </p>
          <p>
            Profil publik Anda dapat memuat nama tampilan, nomor telepon, foto profil, sampul,
            ringkasan diri, lokasi, dan CV. Anda juga dapat menambahkan pengalaman, pendidikan,
            keahlian, sertifikasi, dan tautan media sosial. Semua bagian ini Anda isi sendiri dan
            dapat Anda ubah atau kosongkan melalui halaman profil.
          </p>
          <p>
            CV yang Anda unggah tampil di profil publik Anda, kecuali Anda menyembunyikannya. Saat
            Anda mengunggah CV, program di server Lombakita membaca teksnya untuk mengisi profil
            Anda.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="berkas-diunggah" className="section-title">
            4. Berkas yang Anda unggah
          </h2>
          <p>
            Berkas disimpan pada layanan penyimpanan objek Cloudflare R2 dan tidak dapat diakses
            melalui tautan publik yang permanen. Ketika sebuah berkas perlu ditampilkan, sistem
            membuat tautan sementara yang berlaku singkat. Jenis berkas yang kami simpan:
          </p>
          <ul className="document-list bullet-list">
            <li>foto profil, sampul profil, dan CV;</li>
            <li>berkas sertifikasi pada profil Anda;</li>
            <li>logo dan sampul institusi, untuk akun penyelenggara;</li>
            <li>gambar QRIS bank yang diunggah penyelenggara;</li>
            <li>karya yang dikumpulkan peserta pada sebuah lomba;</li>
            <li>dokumen yang diminta penyelenggara pada sebuah lomba;</li>
            <li>dokumen verifikasi institusi dan dokumen verifikasi penyelenggara;</li>
            <li>buku panduan pada info lomba yang Anda bagikan;</li>
            <li>bukti transfer, termasuk bukti transfer yang pernah Anda kirim sebelumnya.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="lama-penyimpanan-data" className="section-title">
            5. Berapa lama data disimpan
          </h2>
          <p>
            <strong>Dihapus otomatis.</strong> Sebuah tugas terjadwal berjalan berkala dan
            menghapus:
          </p>
          <ul className="document-list bullet-list">
            <li>
              dokumen yang diminta penyelenggara pada sebuah lomba, 90 hari setelah lomba berakhir.
            </li>
            <li>
              email dalam permintaan penurunan info lomba, 30 hari setelah permintaan diputuskan.
            </li>
            <li>
              bukti transfer yang diunggah tetapi tidak dikirim, 7 hari setelah diunggah. Yang
              diunggah sebelum 18 Januari 2027 tetap disimpan.
            </li>
            <li>
              dokumen klaim listing yang diunggah tetapi tidak dilampirkan, 7 hari setelah diunggah.
              Yang diunggah sebelum 4 Januari 2027 disimpan sampai akun pengunggah dihapus.
            </li>
            <li>
              izin aplikasi terhubung, paling lambat 121 hari setelah aplikasi itu terakhir dipakai,
              atau setelah terhubung jika belum pernah dipakai, dan catatan pemakaiannya, 90 hari
              setelah dipakai.
            </li>
          </ul>
          <p>
            <strong>Tidak dihapus otomatis.</strong> Untuk berkas berikut tidak ada tugas
            penghapusan otomatis, sehingga berkas tersebut tersimpan sampai dihapus atas permintaan:
          </p>
          <ul className="document-list bullet-list">
            <li>
              karya peserta yang ada saat batas pengumpulan berakhir, karena karya itulah dasar
              penilaian dan hasil lomba;
            </li>
            <li>foto profil, sampul profil, CV, dan berkas sertifikasi;</li>
            <li>dokumen verifikasi penyelenggara.</li>
          </ul>
          <p>
            <strong>Berkas institusi.</strong> Logo, sampul, gambar QRIS bank, dan dokumen
            verifikasi sebuah institusi adalah milik institusi itu, bukan milik satu akun. Berkas
            ini tersimpan selama institusinya ada. Jika institusi hanya dikelola satu akun dan akun
            itu dihapus, berkas ini dihapus bersama data akun tersebut. Dalam hal itu, gambar QRIS
            bank tetap disimpan hanya jika ada catatan pembayaran yang merujuknya tanpa nama bank,
            nomor rekening, dan nama pemilik rekening yang lengkap.
          </p>
          <p>
            Bukti transfer disimpan sebagai catatan keuangan selama masih diperlukan untuk keperluan
            pembukuan dan penyelesaian sengketa pembayaran, termasuk bukti transfer dari percobaan
            sebelumnya. Yang dimaksud di sini adalah bukti transfer yang sudah dikirim.
          </p>
          <p>
            <strong>Catatan penghapusan peserta.</strong> Jika penyelenggara menghapus Anda dari
            sebuah lomba, kami menyimpan catatan penghapusan itu: nama Anda saat itu, penyelenggara
            yang menghapus, alasan, dan waktunya. Catatan ini disimpan tanpa batas waktu dan dapat
            dibaca oleh tim Lombakita. Jika akun Anda dihapus, nama Anda pada catatan itu diganti
            dengan keterangan bahwa akun telah dihapus.
          </p>
          <p>
            <strong>Hitungan daftar kontak.</strong> Kami menghitung berapa kali daftar kontak
            panitia diminta lewat Claude untuk akun Anda, karena batasnya 50 sehari. Hitungan itu
            tidak menyebut info lombanya dan berlaku 24 jam.
          </p>
          <p>
            <strong>Hitungan poster.</strong> Kami juga menghitung berapa kali poster info lomba
            diminta lewat Claude untuk akun Anda, karena batasnya 50 sehari. Hitungan itu tidak
            menyebut info lombanya dan berlaku 24 jam.
          </p>
          <p>
            <strong>Cadangan.</strong> Basis data kami menyimpan riwayat perubahan selama 6 jam
            untuk memulihkan layanan dari kesalahan atau gangguan. Data yang sudah dihapus dapat
            tetap ada dalam riwayat itu sampai jangka waktu tersebut berlalu. Kami tidak memakai
            riwayat ini untuk tujuan lain.
          </p>
          <p>
            Data akun dan profil disimpan selama akun Anda ada. Untuk meminta penghapusan data atau
            berkas tertentu, hubungi{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penerima-data" className="section-title">
            6. Pihak lain yang menerima data
          </h2>
          <p>
            Kami tidak menjual data Anda. Data Anda diproses oleh penyedia layanan berikut sebatas
            untuk menjalankan Lombakita:
          </p>
          <ul className="document-list bullet-list">
            <li>Neon, basis data tempat data akun dan profil disimpan;</li>
            <li>Vercel, tempat aplikasi web ini dijalankan;</li>
            <li>Railway, tempat proses latar belakang seperti pengiriman email dijalankan;</li>
            <li>Cloudflare R2, tempat berkas disimpan;</li>
            <li>Resend, yang mengirimkan email dari layanan ini dan menerima alamat tujuannya;</li>
            <li>Meilisearch, mesin pencarian yang memuat data lomba yang memang sudah publik;</li>
            <li>Redis, untuk antrean pekerjaan dan pembatasan laju permintaan;</li>
            <li>Sentry, yang menerima laporan galat teknis ketika terjadi kesalahan sistem;</li>
            <li>
              Anthropic, yang membaca keterangan, gambar poster, dokumen, dan halaman situs info
              lomba ketika Anda memakai tombol Isian AI;
            </li>
            <li>
              Anthropic, jika Anda menghubungkan Claude ke akun Anda. Yang dibaca Claude dengan izin
              Anda dikirim ke Anthropic, yaitu keterangan, cara mendaftar, link pendaftaran, kontak
              panitia, dan poster info lomba, serta, jika Anda penyelenggara, lomba yang Anda kelola
              serta nama peserta dan tim, jumlah anggota tim, waktu dan status pendaftaran, dan
              status karya dan berkas di lomba itu. Jika Anda mengizinkannya, data lomba tersimpan
              dan pendaftaran Anda juga dikirim, seperti dijelaskan di bawah daftar ini.
            </li>
            <li>
              Google, jika Anda memilih masuk dengan akun Google. Dalam hal itu kami menerima nama,
              alamat email, status verifikasi email, foto, dan pengenal akun Anda dari Google, serta
              token, yang tidak kami simpan.
            </li>
          </ul>
          <p>
            Jika Anda memberi izin untuk itu, Claude juga dapat membuat dan mengubah draf lomba di
            institusi yang Anda kelola. Claude tidak dapat menerbitkan lomba. Isi yang ditulis
            Claude disimpan di draf itu.
          </p>
          <p>
            Jika Anda mengizinkan Claude melihat lomba tersimpan dan pendaftaran Anda, Claude dapat
            membaca lomba yang Anda simpan dan kapan Anda menyimpannya, lomba dan cabang yang Anda
            ikuti, nama tim Anda dan apakah Anda kaptennya, undangan tim dan tawaran menjadi kapten
            yang belum Anda jawab, waktu dan status pendaftaran, sebab pendaftaran berakhir, sampai
            kapan pendaftaran dapat dibatalkan, nama dokumen yang diminta penyelenggara, serta
            status dan batas waktu karya, dokumen, dan pembayaran Anda. Data itu dikirim ke
            Anthropic. Claude tidak menerima isi berkas, jumlah pembayaran, nomor rekening, alasan
            yang ditulis saat berkas atau pembayaran ditolak, atau daftar anggota tim Anda. Ini
            berlaku untuk setiap akun, termasuk akun orang yang belum berusia 18 tahun.
          </p>
          <p>
            Jika Anda memberi izin untuk itu, Claude juga dapat menyimpan lomba ke daftar lomba
            tersimpan Anda dan menghapusnya dari daftar itu. Claude lalu mengetahui apakah lomba itu
            sudah ada di daftar Anda. Untuk lomba yang disimpan Claude, Anda mendapat pengingat yang
            sama seperti saat Anda menyimpannya sendiri.
          </p>
          <p>
            Pada pendaftaran tim, nama anggota yang mengirim bukti transfer ditampilkan kepada
            anggota tim lainnya dan kepada penyelenggara. Berkas dokumen tim dapat dilihat, diganti,
            dan dihapus oleh setiap anggota tim. Nama anggota yang mengunggah dokumen ditampilkan
            kepada penyelenggara.
          </p>
          <p>
            Jika penyelenggara lomba yang Anda ikuti menghubungkan Claude, nama Anda atau nama dan
            jumlah anggota tim Anda, waktu dan status pendaftaran, serta status karya dan berkas
            Anda pada lomba itu dapat dibaca Claude dan dikirim ke Anthropic.
          </p>
          <p>
            Jika Anda mengelola institusi dan mengizinkan Claude melihat lomba yang Anda kelola,
            pemilik setiap institusi yang Anda kelola, sekarang atau nanti, melihat di halaman tim
            bahwa Claude terhubung ke akun Anda. Pemilik tidak melihat apa yang dibaca Claude. Tanda
            itu hilang saat hubungan berakhir, misalnya setelah 30 hari tidak dipakai.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="sesi-masuk" className="section-title">
            7. Sesi masuk
          </h2>
          <p>
            Setelah masuk, sesi Anda disimpan pada cookie di peramban dalam bentuk token
            bertandatangan. Token itu memuat pengenal akun, peran, peran yang sudah terverifikasi,
            waktu aktif terakhir, penanda apakah tawaran peran kedua sudah Anda tutup, dan waktu
            verifikasi dua faktor jika akun Anda memakainya.
          </p>
          <p>
            Masa berlaku sesi adalah satu tahun dan diperbarui paling banyak sekali sehari setiap
            kali sesi dibaca. Selama Anda kembali dalam rentang itu, sesi Anda tetap hidup dan Anda
            tidak perlu masuk lagi. Anda dapat mengakhiri sesi kapan saja dengan keluar dari akun.
          </p>
          <p>
            Aplikasi yang Anda hubungkan memakai izin tersendiri, bukan sesi peramban Anda. Izin itu
            berakhir ketika Anda memutuskannya, setelah 30 hari tidak dipakai, atau ketika Anda
            mengganti password. Catatan pemakaian memuat fitur yang dipakai, lomba yang dibuat,
            diubah, disimpan, atau dihapus dari daftar tersimpan lewat aplikasi itu, hasilnya, dan
            waktunya, bukan isi pertanyaan Anda.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="analitik-pelacakan" className="section-title">
            8. Analitik dan pelacakan
          </h2>
          <p>
            Tidak ada. Lombakita tidak memuat skrip analitik atau pelacak pihak ketiga di halaman
            publiknya, dan tidak memasang cookie untuk keperluan iklan atau profil perilaku. Selain
            cookie sesi yang dijelaskan pada bagian 7, kami memakai cookie yang mengamankan proses
            masuk dan cookie yang mengingat bahasa Anda paling lama satu tahun sejak kunjungan
            terakhir Anda. Cookie bahasa itu dipasang saat Anda memilih bahasa, saat Anda masuk atau
            saat Anda pertama kali membuka halaman berbahasa Inggris. Bila Anda memilih bahasa saat
            sudah masuk, peramban Anda juga menyimpan pilihan itu bersama pengenal akun Anda sampai
            pilihan tersebut tercatat di akun atau Anda keluar dari akun. Saat Anda mengubah
            tampilan terang atau gelap, peramban Anda menyimpan pilihan itu sampai Anda menghapus
            data peramban. Selama sebuah tab terbuka, peramban Anda juga mengingat alamat daftar
            lomba terakhir beserta filternya dan halaman asal Anda saat mendaftar dengan Google.
            Catatan ini hanya dipakai untuk tampilan dan perpindahan halaman.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="hak-anda" className="section-title">
            9. Hak Anda
          </h2>
          <p>
            Anda dapat melihat dan mengubah sebagian besar data Anda sendiri melalui halaman profil.
            Menghapus sebuah berkas di halaman profil akan menghilangkannya dari profil Anda;
            salinan yang tersimpan pada penyimpanan kami dihapus melalui permintaan pada alamat di
            bawah.
          </p>
          <p>
            Untuk meminta salinan data Anda, memperbaiki data yang keliru, atau meminta penghapusan
            akun, hubungi <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> dari
            alamat email akun Anda, agar kami dapat memastikan permintaan itu datang dari pemilik
            akun.
          </p>
          <p>
            Jika kami menghapus akun Anda, nama, email, profil, dan berkas Anda dihapus, kecuali
            berkas yang disebut di bawah ini, dan akun tidak dapat digunakan untuk masuk lagi.
            Catatan yang juga menyangkut orang lain tetap disimpan, tetapi tanpa data yang
            mengidentifikasi Anda: pendaftaran dan hasil lomba, keanggotaan tim, karya yang diunggah
            anggota tim lain, info lomba yang Anda bagikan beserta poster dan buku panduannya,
            laporan yang Anda kirim, dan catatan audit keamanan. Catatan keuangan, termasuk bukti
            transfer, tetap disimpan apa adanya sebagai catatan pembayaran. Catatan pembayaran
            memuat nama bank, nomor rekening, nama pemilik rekening, dan catatan untuk peserta dari
            institusi penerima, seperti yang ditampilkan saat pembayaran dibuat. Jika institusi
            penerima hanya dikelola akun Anda, gambar QRIS banknya dihapus, kecuali jika ada catatan
            pembayaran yang merujuknya tanpa nama bank, nomor rekening, dan nama pemilik rekening
            yang lengkap.
          </p>
          <p>
            Jika Anda pemilik terakhir sebuah institusi yang masih memiliki anggota lain,
            kepemilikannya perlu dipindahkan terlebih dahulu. Institusi yang hanya Anda kelola
            dianonimkan dan ditangguhkan: namanya diganti, halamannya tidak tampil lagi, dan
            lombanya beserta posternya tetap disimpan sebagai catatan tetapi tidak tampil untuk
            umum. Permintaan Anda perlu menunggu jika institusi itu masih memiliki bukti transfer
            yang menunggu pemeriksaan, pembayaran yang masih berjalan, atau undangan yang masih
            terbuka. Jika institusi lain yang Anda ikuti masih memakai nama bawaannya atau alamat
            yang sama dengan nama pengguna Anda, nama atau alamat institusi itu perlu diganti
            terlebih dahulu. Jika Anda kapten sebuah tim yang masih dibentuk, tim itu perlu
            didaftarkan atau dibubarkan terlebih dahulu.
          </p>
          <p>
            Email organisasi Anda dilepas, sehingga dapat dipakai akun lain. Catatan pencabutan
            status tepercaya pada bagian 11 tetap disimpan sampai masa simpannya berakhir.
          </p>
          <p>
            Kami menyampaikan apa adanya: belum ada tombol di halaman akun untuk menghapus akun
            sendiri. Permintaan diproses oleh tim kami satu per satu, dan kami akan memberitahu Anda
            apa yang kami lakukan.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="kontak-penyelenggara" className="section-title">
            10. Kontak penyelenggara pada halaman lomba
          </h2>
          <p>
            Saat menerbitkan lomba, penyelenggara mencantumkan satu sampai sepuluh kontak panitia,
            masing-masing dengan nama, nomor WhatsApp atau telepon, dan peran. Kontak itu tampil
            untuk semua orang di halaman lomba tersebut, termasuk pengunjung yang belum masuk, dan
            dapat muncul di mesin pencari. Penyelenggara hanya boleh mencantumkan orang yang sudah
            setuju kontaknya tampil.
          </p>
          <p>
            Formulir kontak mengisi baris pertama lebih dulu dengan nomor ponsel dari data
            pendaftaran akun Anda, atau, jika tidak ada, dengan nomor ponsel dari pendaftaran
            penyelenggara Anda yang sudah disetujui. Anda dapat mengubahnya sebelum menyimpan.
          </p>
          <p>
            Orang yang tercantum sebagai kontak panitia dapat meminta tim Lombakita menghapus
            kontaknya lewat laporan pada halaman lomba. Jika sebuah akun dihapus, kontak panitia
            yang memakai nomor ponsel dari pendaftaran penyelenggara akun itu yang sudah disetujui,
            atau, untuk penyelenggara terverifikasi, dari pendaftaran penyelenggara mana pun milik
            akun itu, dihapus dari setiap lomba yang memakainya.
          </p>
          <p>
            Setelah hasil sebuah cabang diumumkan, nama peserta atau nama tim beserta nama anggota
            tim yang ditandai penyelenggara sebagai pemenang, beserta peringkatnya, tampil di
            halaman lomba untuk umum. Peringkat lain tidak ditampilkan. Jika akun pemenang dihapus,
            namanya tidak lagi ditampilkan.
          </p>
          <p>
            Saat penyelenggara memakai tombol Isian AI di formulir lomba, gambar poster lombanya,
            dokumen yang diunggahnya, dan teks halaman situs yang ditautkannya dikirim ke Anthropic
            untuk dibaca. Lombakita tidak menyimpan teks situs tersebut. Dokumen dihapus setelah
            dibaca, atau paling lambat 2 hari setelah diunggah. Setiap pembacaan dihitung dalam
            batas pemakaian yang sama dengan pembacaan di formulir repost.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-penyelenggara-pemeriksaan-centang" className="section-title">
            11. Data penyelenggara, pemeriksaan, dan centang
          </h2>
          <p>
            Jika Anda mengonfirmasi Email organisasi, kami menyimpan alamat itu, domainnya, dan
            waktu konfirmasinya. Setiap kode yang kami kirim dicatat dalam bentuk teracak bersama
            alamat tujuan, waktu pengiriman, dan jumlah percobaan yang salah, dan catatan ini
            dihapus setelah lewat 24 jam, atau saat akun Anda dihapus. Email organisasi hanya
            dipakai untuk menentukan status tepercaya dan centang institusi, dan hanya dilihat staf
            Lombakita.
          </p>
          <p>
            Saat lomba pertama Anda diperiksa, staf melihat nama, nomor ponsel, dan email akun Anda
            bersama isi draf lomba itu. Keputusan staf, termasuk pedoman yang belum dipenuhi dan
            catatan staf, disimpan dan dikirim kepada Anda lewat kotak masuk dan email.
          </p>
          <p>
            Untuk centang lewat media sosial, kami menyimpan tautan profil media sosial yang Anda
            kirim agar dapat diperiksa staf. Domain email yang dipakai untuk centang hanya dilihat
            staf dan tidak pernah ditampilkan untuk umum.
          </p>
          <p>
            Jika staf mencabut status tepercaya seorang penyelenggara, kami menyimpan sidik berkunci
            dari email dan nomor ponsel akun itu, serta domain organisasinya, selama 2 tahun sejak
            pencabutan, juga setelah akun itu dihapus. Email dan nomor aslinya tidak ditulis di
            catatan ini, tetapi siapa pun yang memegang kuncinya dapat mencocokkan atau menebaknya
            kembali. Catatan ini dipakai agar akun baru dengan email atau nomor yang sama diperiksa
            staf sebelum lombanya tayang, dan dihapus lebih awal jika staf memulihkan status
            tepercaya akun itu.
          </p>
          <p>
            Selama 90 hari setelah pencabutan itu, penyelenggara baru yang menjadi tepercaya lewat
            email di domain organisasi yang sama ditampilkan kepada staf untuk diperiksa, dengan
            nama, email akun dan email organisasinya. Lomba mereka tetap langsung tayang.
          </p>
          <p>
            Setiap institusi yang tidak ditangguhkan memiliki halaman publik berisi informasi yang
            diisi pengelolanya dan lombanya, dan halaman itu dapat muncul di mesin pencari. Nama
            institusi terpisah dari nama pengguna Anda.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan-pemeriksaan-kompetisi" className="section-title">
            12. Laporan dan pemeriksaan lomba
          </h2>
          <p>
            Saat Anda melaporkan sebuah lomba, kami menyimpan akun Anda, alasan, catatan yang Anda
            tulis, dan waktunya. Staf Lombakita melihat email Anda bersama laporan itu.
            Penyelenggara lomba tidak melihat siapa yang melapor. Keputusan staf atas laporan,
            termasuk catatannya, juga disimpan. Laporan dan catatan staf tidak dihapus otomatis.
          </p>
          <p>
            Jika akun pelapor dihapus, catatan yang ditulisnya diganti dengan [dihapus], dan
            laporannya tetap disimpan tanpa data yang mengidentifikasi pelapor.
          </p>
          <p>
            Jika staf membekukan sebuah lomba, pedoman yang dilanggar dan catatan staf dikirim
            kepada penyelenggara dan disimpan bersama lomba itu. Pengunjung halaman lomba hanya
            melihat pemberitahuan bahwa lomba sedang diperiksa, tanpa alasannya. Peserta diberi tahu
            lewat kotak masuk dan email.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="info-lomba-pihak-lain" className="section-title">
            13. Info lomba dari pihak lain
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Nama dan nomor kontak narahubung yang tercantum di unggahan publik penyelenggara dapat
              ditampilkan ulang. Claude yang dihubungkan pengguna ke akunnya dapat membaca kontak
              itu dan poster yang memuatnya, dan isinya dikirim ke Anthropic. Narahubung dapat
              meminta kontaknya dihapus lewat formulir penurunan.
            </li>
            <li>
              Email dan alasan dalam permintaan penurunan disimpan untuk menindaklanjuti permintaan
              tersebut. Email dihapus otomatis setelah lewat 30 hari sejak permintaan diputuskan,
              sedangkan alasan dan keputusannya tetap disimpan.
            </li>
            <li>
              Dokumen yang dilampirkan pada klaim listing disimpan sampai akun pengunggah dihapus.
              Dokumen yang diunggah tetapi tidak dilampirkan dihapus setelah 7 hari. Yang diunggah
              sebelum 4 Januari 2027 disimpan sampai akun pengunggah dihapus.
            </li>
            <li>
              Akun yang membagikan info lomba tidak ditampilkan ke publik, tetapi tercatat untuk tim
              Lombakita.
            </li>
            <li>
              Saat Anda memakai tombol Isian AI di formulir repost, keterangan, gambar poster, teks
              dari berkas buku panduan beserta nama buku panduannya, dan teks halaman situs yang
              Anda tautkan dikirim ke Anthropic untuk dibaca. Lombakita tidak menyimpan keterangan
              dan teks situs tersebut.
            </li>
            <li>
              Berkas buku panduan yang Anda unggah disimpan bersama info lomba itu. Selama info
              lomba itu tayang, setiap pengguna yang sudah masuk dapat membukanya. Berkas dihapus
              saat Anda menghapus atau menggantinya lalu menyimpan, atau saat drafnya dihapus. Jika
              Anda sendiri yang menurunkan info lomba itu, berkas langsung dihapus. Jika info lomba
              itu diturunkan atas permintaan penyelenggara, berkas langsung disembunyikan dan
              dihapus paling lambat 31 hari kemudian. Cara mendaftar dan tautan yang menuju orang,
              misalnya chat WhatsApp, ikut dihapus pada saat yang sama, juga saat Anda sendiri yang
              menurunkannya atau saat drafnya dihapus. Jika tim Lombakita yang menurunkannya karena
              alasan lain, berkas, cara mendaftar, dan tautan itu disembunyikan tetapi tetap
              disimpan. Berkas yang diunggah tetapi tidak disimpan pada info lomba dihapus paling
              lambat 3 hari setelah diunggah.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="catatan-dan-data-lain" className="section-title">
            14. Catatan dan data lain yang kami simpan
          </h2>
          <p>Selain data di atas, kami juga menyimpan:</p>
          <ul className="document-list bullet-list">
            <li>
              catatan, alasan, dan nama tim yang ditulis pengguna, semisal catatan penyelenggara
              tentang pendaftaran, alasan penolakan dokumen, catatan hasil lomba, alasan penghapusan
              peserta, dan catatan peserta pada karyanya;
            </li>
            <li>catatan staf Lombakita tentang sebuah akun atau institusi;</li>
            <li>nama institusi dan kontaknya, yaitu nama, email, dan nomor telepon;</li>
            <li>
              nama bank, nomor rekening, nama pemilik rekening, dan gambar QRIS bank sebuah
              institusi, juga salinannya pada catatan pembayaran;
            </li>
            <li>alasan keputusan atas bukti transfer;</li>
            <li>
              persetujuan atas biaya layanan Lombakita saat Anda menerbitkan lomba berbayar,
              mengirimnya untuk diperiksa, atau menyetujui biaya layanan yang berubah, yaitu akun
              yang menyetujui, perannya di institusi, rincian biaya, waktunya, dan bahasa halaman
              saat itu;
            </li>
            <li>
              versi ketentuan yang berlaku saat Anda mendaftar lomba atau bergabung dengan tim;
            </li>
            <li>
              alamat email orang yang diundang ke institusi atau tim, termasuk yang belum punya
              akun;
            </li>
            <li>judul dan isi pemberitahuan di kotak masuk;</li>
            <li>catatan tindakan pada akun, institusi, dan lomba, beserta alasannya jika ada;</li>
            <li>nama berkas yang diunggah;</li>
            <li>ulasan lomba, nilainya, dan suara pada ulasan;</li>
            <li>daftar lomba yang Anda simpan.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="perubahan-kebijakan" className="section-title">
            15. Perubahan kebijakan
          </h2>
          <p>
            Kebijakan ini dapat berubah seiring perubahan produk. Versi dan tanggal berlaku
            tercantum di bagian atas halaman ini. Dokumen ini tersedia dalam bahasa Indonesia dan
            bahasa Inggris. Kedua teks sama-sama mengikat. Ketentuan penggunaan layanan ada pada
            halaman <Link href="/syarat-ketentuan">Syarat & Ketentuan</Link>, dan email tim
            Lombakita ada pada halaman <Link href="/kontak">Kontak</Link>.
          </p>
        </section>
      </div>
    </main>
  );
}
