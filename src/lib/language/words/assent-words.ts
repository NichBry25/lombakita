import type { WordsByLanguage } from "../words";

type AssentWords = {
  beforeTermsLink: string;
  betweenDocumentLinks: string;
  refundTerms: string;
};

export const ASSENT_WORDS: WordsByLanguage<AssentWords> = {
  id: {
    beforeTermsLink: "Dengan mendaftar, Anda menyetujui ",
    betweenDocumentLinks: " dan ",
    refundTerms:
      "Biaya pendaftaran yang sudah dibayarkan tidak dapat dikembalikan atas permintaan Anda sendiri.",
  },
  en: {
    beforeTermsLink: "By registering, you agree to the ",
    betweenDocumentLinks: " and the ",
    refundTerms: "A registration fee that has been paid cannot be refunded at your own request.",
  },
};
