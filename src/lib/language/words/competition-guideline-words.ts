import type { CompetitionGuidelineCode } from "@/lib/competitions/competition-guidelines";
import type { WordsByLanguage } from "../words";

type CompetitionGuidelineWords = {
  intro: string;
  texts: Record<CompetitionGuidelineCode, string>;
};

export const COMPETITION_GUIDELINE_WORDS: WordsByLanguage<CompetitionGuidelineWords> = {
  id: {
    intro:
      "Setiap lomba yang tayang di Lombakita harus memenuhi pedoman berikut. Staf memakai pedoman ini saat memeriksa lomba pertama penyelenggara dan saat menindaklanjuti laporan.",
    texts: {
      "kontak-nyata": "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.",
      "hadiah-jujur":
        "Hadiah, sertifikat, dan manfaat ditulis sesuai yang benar-benar akan diberikan.",
      "biaya-jelas":
        "Biaya pendaftaran, jika ada, ditulis jelas sejak awal. Tidak ada biaya tambahan yang baru muncul setelah peserta mendaftar.",
      "bukan-undian":
        "Lomba dinilai dari karya atau kemampuan peserta, bukan dari undian berbayar.",
      "tanpa-kata-sandi":
        "Penyelenggara tidak meminta kata sandi, kode OTP, PIN, atau data rekening selain untuk pembayaran yang tertulis di halaman lomba.",
      "data-secukupnya": "Dokumen dan data pribadi diminta hanya sejauh dibutuhkan untuk lomba.",
      "bukan-skema-rekrutmen":
        "Tidak ada skema berantai, arisan, atau kewajiban merekrut peserta lain demi hadiah.",
      "tanpa-judi": "Tidak ada taruhan atau perjudian dalam bentuk apa pun.",
      "konten-pantas":
        "Tidak ada konten yang mengandung kebencian, pelecehan, kekerasan, atau pornografi.",
      "identitas-benar": "Penyelenggara tidak mengaku sebagai lembaga atau pihak lain tanpa izin.",
    },
  },
  en: {
    intro:
      "Every competition that is live on Lombakita must meet the following guidelines. Staff use these guidelines when they check an organizer's first competition and when they follow up on reports.",
    texts: {
      "kontak-nyata": "The organizer lists contact details that participants can really reach.",
      "hadiah-jujur": "Prizes, certificates and benefits are written as they will really be given.",
      "biaya-jelas":
        "The registration fee, if there is one, is written clearly from the start. No extra fee appears only after a participant registers.",
      "bukan-undian":
        "The competition is judged on the participants' submissions or ability, not on a paid draw.",
      "tanpa-kata-sandi":
        "The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.",
      "data-secukupnya":
        "Documents and personal data are asked for only as far as the competition needs them.",
      "bukan-skema-rekrutmen":
        "There is no chain scheme, no arisan, and no duty to recruit other participants for a prize.",
      "tanpa-judi": "There is no betting or gambling in any form.",
      "konten-pantas": "There is no content with hatred, harassment, violence or pornography.",
      "identitas-benar":
        "The organizer does not pose as an institution or another party without permission.",
    },
  },
};
