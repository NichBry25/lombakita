import type { Metadata } from "next";
import Link from "next/link";
import { COMPANY } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";

const TITLE = "Tentang · Lombakita";
const DESCRIPTION = "Apa itu Lombakita, cara mendaftar kompetisi, dan biayanya.";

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
            Lombakita adalah platform untuk menemukan dan mendaftar kompetisi di Indonesia.
            Penyelenggara menerbitkan kompetisinya di sini, dan kandidat mendaftar tanpa pindah
            situs.
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <section className="stack-md document-clause">
          <h2 className="section-title">Layanan kami</h2>
          <p>
            Untuk kandidat: jelajahi kompetisi menurut kategori, penyelenggara, dan tenggat, simpan
            yang menarik, lalu daftar langsung dari halaman kompetisi, sebagai individu atau tim.
          </p>
          <p>
            Untuk penyelenggara: buat ruang kerja, terbitkan kompetisi, dan kelola pendaftar serta
            hasilnya. Lombakita tidak menilai peserta dan tidak ikut menentukan pemenang.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Cara mendaftar kompetisi</h2>
          <ol className="document-list prose-list">
            <li>Buka halaman kompetisi dan baca persyaratannya.</li>
            <li>Masuk, atau buat akun.</li>
            <li>Tekan &quot;Daftar kompetisi&quot;, lalu daftar sebagai individu atau buat tim.</li>
            <li>Konfirmasi pendaftaran dikirim ke emailmu.</li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Cara menerbitkan kompetisi</h2>
          <ol className="document-list prose-list">
            <li>
              Dengan akun yang sama, tekan Buka ruang kerja atau buka Dasbor penyelenggara, lalu
              buat ruang kerja.
            </li>
            <li>Buat draf kompetisi, lengkapi detailnya, lalu tekan Terbitkan.</li>
            <li>
              Kompetisi pertama dari akun yang belum tepercaya diperiksa staf sebelum tayang.
              Konfirmasi email organisasi agar langsung tayang.
            </li>
          </ol>
          <p>
            Panduan lengkap ada di halaman <Link href="/panduan">Panduan</Link>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Biaya dan pembayaran</h2>
          <p>
            Kompetisi bisa gratis atau memungut biaya pendaftaran. Bila memungut biaya, biaya itu
            ditetapkan oleh penyelenggara dan tertera di halaman kompetisi sebelum kamu mendaftar.
          </p>
          <p>
            Kamu membayar langsung kepada penyelenggara, bukan kepada Lombakita. Saat ini pembayaran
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
            sendiri. Ketentuan lengkap tentang pembatalan kompetisi oleh penyelenggara dan
            pengembalian dana ada di <Link href="/syarat-ketentuan">Syarat &amp; Ketentuan</Link>,
            bagian 5 sampai 7.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Bantuan</h2>
          <p>
            Pertanyaan tentang jumlah biaya, bukti pembayaran, jadwal, penilaian, dan hasil lomba
            dijawab oleh penyelenggara kompetisi yang bersangkutan.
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
