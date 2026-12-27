import { describe, expect, it } from "vitest";
import {
  COMPETITION_GUIDELINE_CODES,
  COMPETITION_GUIDELINES,
  competitionGuidelinesIn,
  competitionGuidelineTextIn,
  competitionGuidelineTextOf,
  isCompetitionGuidelineCode,
} from "./competition-guidelines";

describe("competition guidelines", () => {
  it("lists the ten guideline codes in order, each with one sentence", () => {
    expect(COMPETITION_GUIDELINES.map((guideline) => guideline.code)).toEqual([
      ...COMPETITION_GUIDELINE_CODES,
    ]);
    expect(COMPETITION_GUIDELINE_CODES).toEqual([
      "kontak-nyata",
      "hadiah-jujur",
      "biaya-jelas",
      "bukan-undian",
      "tanpa-kata-sandi",
      "data-secukupnya",
      "bukan-skema-rekrutmen",
      "tanpa-judi",
      "konten-pantas",
      "identitas-benar",
    ]);
    expect(competitionGuidelineTextOf("kontak-nyata")).toBe(
      "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.",
    );
  });

  it("knows only its own codes", () => {
    expect(isCompetitionGuidelineCode("tanpa-judi")).toBe(true);
    expect(isCompetitionGuidelineCode("bukan-pedoman")).toBe(false);
    expect(isCompetitionGuidelineCode("")).toBe(false);
    expect(competitionGuidelineTextOf("bukan-pedoman")).toBeNull();
  });
});

describe("the guidelines by language", () => {
  it("lists the ten Indonesian guidelines, each code with its written text", () => {
    expect(competitionGuidelinesIn("id")).toEqual([
      {
        code: "kontak-nyata",
        text: "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.",
      },
      {
        code: "hadiah-jujur",
        text: "Hadiah, sertifikat, dan manfaat ditulis sesuai yang benar-benar akan diberikan.",
      },
      {
        code: "biaya-jelas",
        text: "Biaya pendaftaran, jika ada, ditulis jelas sejak awal. Tidak ada biaya tambahan yang baru muncul setelah peserta mendaftar.",
      },
      {
        code: "bukan-undian",
        text: "Lomba dinilai dari karya atau kemampuan peserta, bukan dari undian berbayar.",
      },
      {
        code: "tanpa-kata-sandi",
        text: "Penyelenggara tidak meminta kata sandi, kode OTP, PIN, atau data rekening selain untuk pembayaran yang tertulis di halaman lomba.",
      },
      {
        code: "data-secukupnya",
        text: "Dokumen dan data pribadi diminta hanya sejauh dibutuhkan untuk lomba.",
      },
      {
        code: "bukan-skema-rekrutmen",
        text: "Tidak ada skema berantai, arisan, atau kewajiban merekrut peserta lain demi hadiah.",
      },
      { code: "tanpa-judi", text: "Tidak ada taruhan atau perjudian dalam bentuk apa pun." },
      {
        code: "konten-pantas",
        text: "Tidak ada konten yang mengandung kebencian, pelecehan, kekerasan, atau pornografi.",
      },
      {
        code: "identitas-benar",
        text: "Penyelenggara tidak mengaku sebagai lembaga atau pihak lain tanpa izin.",
      },
    ]);
  });

  it("lists the same codes in English, each with its own English text", () => {
    const englishGuidelines = competitionGuidelinesIn("en");

    expect(englishGuidelines.map((guideline) => guideline.code)).toEqual([
      ...COMPETITION_GUIDELINE_CODES,
    ]);
    for (const guideline of englishGuidelines) {
      expect(guideline.text).not.toBe(competitionGuidelineTextOf(guideline.code));
    }
  });
});

describe("the text of one guideline by language", () => {
  it("gives the text of a code in the asked language", () => {
    expect(competitionGuidelineTextIn("tanpa-judi", "id")).toBe(
      "Tidak ada taruhan atau perjudian dalam bentuk apa pun.",
    );
    expect(competitionGuidelineTextIn("tanpa-kata-sandi", "en")).toBe(
      "The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.",
    );
  });

  it("gives null for a code the list does not hold, in both languages", () => {
    expect(competitionGuidelineTextIn("bukan-pedoman", "id")).toBeNull();
    expect(competitionGuidelineTextIn("bukan-pedoman", "en")).toBeNull();
  });
});
