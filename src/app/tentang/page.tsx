import type { Metadata } from "next";
import Link from "next/link";
import { COMPANY } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";

const TITLE = "Tentang · Lombakita";
const DESCRIPTION = "Apa itu Lombakita, cara mendaftar lomba, dan biayanya.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/tentang" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/tentang", type: "website" },
};

/**
 * What Lombakita is, how to register for and publish a competition, and what it costs.
 *
 * Static copy. The support email is read from COMPANY, so it cannot drift from the footer or from
 * /kontak.
 */
export default function AboutPage() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Tentang Lombakita</h1>
          <p>
            Lombakita adalah platform untuk menemukan dan mendaftar lomba di Indonesia.
            Penyelenggara menerbitkan lombanya di sini, dan kandidat mendaftar tanpa pindah situs.
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <section className="stack-md document-clause">
          <h2 className="section-title">Layanan kami</h2>
          <p>
            Untuk kandidat: jelajahi lomba menurut kategori, penyelenggara, dan tenggat, simpan yang
            menarik, lalu daftar langsung dari halaman lomba, sebagai individu atau tim.
          </p>
          <p>
            Untuk penyelenggara: buat institusi, terbitkan lomba, dan kelola pendaftar serta
            hasilnya. Lombakita tidak menilai peserta dan tidak ikut menentukan pemenang.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Cara mendaftar lomba</h2>
          <ol className="document-list prose-list">
            <li>Buka halaman lomba dan baca persyaratannya.</li>
            <li>Masuk, atau buat akun.</li>
            <li>Tekan &quot;Daftar lomba&quot;, lalu daftar sebagai individu atau buat tim.</li>
            <li>Konfirmasi pendaftaran dikirim ke email Anda.</li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Cara menerbitkan lomba</h2>
          <ol className="document-list prose-list">
            <li>
              Dengan akun yang sama, tekan Buka institusi atau buka Dasbor penyelenggara, lalu buat
              institusi.
            </li>
            <li>Buat draf lomba, lengkapi detailnya, lalu tekan Terbitkan.</li>
            <li>
              Lomba pertama dari akun yang belum tepercaya diperiksa staf sebelum tayang. Konfirmasi
              email organisasi agar langsung tayang.
            </li>
          </ol>
          <p>
            Panduan lengkap ada di halaman <Link href="/panduan">Panduan</Link>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Biaya dan pembayaran</h2>
          <p>
            Lomba bisa gratis atau memungut biaya pendaftaran. Bila memungut biaya, biaya itu
            ditetapkan oleh penyelenggara dan tertera di halaman lomba sebelum Anda mendaftar.
          </p>
          <p>
            Anda membayar langsung kepada penyelenggara, bukan kepada Lombakita. Saat ini pembayaran
            lewat transfer manual atau QRIS, dengan bukti pembayaran yang diperiksa penyelenggara.
            Lombakita tidak menampung, menyimpan, atau meneruskan uang pendaftaran, dan tidak
            memungut biaya dari peserta. Pembayaran online melalui penyedia pembayaran berlisensi
            sedang direncanakan.
          </p>
          <p>
            Untuk penyelenggara: saat mengaktifkan pendaftaran berbayar, penyelenggara melihat
            rincian biaya layanan Lombakita yang berlaku dan harus menyetujuinya.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Pembatalan dan pengembalian dana</h2>
          <p>
            Biaya pendaftaran yang sudah dibayarkan tidak dikembalikan atas permintaan peserta
            sendiri. Ketentuan lengkap tentang pembatalan lomba oleh penyelenggara dan pengembalian
            dana ada di <Link href="/syarat-ketentuan">Syarat &amp; Ketentuan</Link>, bagian 5
            sampai 7.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Bantuan</h2>
          <p>
            Pertanyaan tentang jumlah biaya, bukti pembayaran, jadwal, penilaian, dan hasil lomba
            dijawab oleh penyelenggara lomba yang bersangkutan.
          </p>
          <p>
            Ada pertanyaan? Hubungi kami di{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>
      </div>
    </main>
  );
}
