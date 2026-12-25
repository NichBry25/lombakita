// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { AssentNotice } from "./assent-notice";

const NOTICES = [
  {
    language: "id" as const,
    assentSentence: "Dengan mendaftar, Anda menyetujui Syarat & Ketentuan dan Kebijakan Privasi.",
    refundSentence:
      "Biaya pendaftaran yang sudah dibayarkan tidak dapat dikembalikan atas permintaan Anda sendiri.",
    termsLinkName: "Syarat & Ketentuan",
    privacyLinkName: "Kebijakan Privasi",
  },
  {
    language: "en" as const,
    assentSentence: "By registering, you agree to the Terms & Conditions and the Privacy Policy.",
    refundSentence: "A registration fee that has been paid cannot be refunded at your own request.",
    termsLinkName: "Terms & Conditions",
    privacyLinkName: "Privacy Policy",
  },
];

const sentencesShownFor = (language: AppLanguage, withPaymentTerms: boolean) => {
  const { container } = render(
    <LanguageProvider language={language}>
      <AssentNotice withPaymentTerms={withPaymentTerms} />
    </LanguageProvider>,
  );
  const paragraphs = Array.from(container.querySelectorAll("p"));
  return paragraphs.map((paragraph) => paragraph.textContent);
};

const linkAddress = (linkName: string) =>
  screen.getByRole("link", { name: linkName }).getAttribute("href");

describe.each(NOTICES)("the assent notice in $language", (notice) => {
  it("states the assent with its two document links", () => {
    const sentences = sentencesShownFor(notice.language, false);

    expect(sentences).toEqual([notice.assentSentence]);
    expect(linkAddress(notice.termsLinkName)).toBe("/syarat-ketentuan");
    expect(linkAddress(notice.privacyLinkName)).toBe("/kebijakan-privasi");
  });

  it("adds the refund sentence where money is about to move", () => {
    const sentences = sentencesShownFor(notice.language, true);

    expect(sentences).toEqual([notice.assentSentence, notice.refundSentence]);
    expect(linkAddress(notice.termsLinkName)).toBe("/syarat-ketentuan");
    expect(linkAddress(notice.privacyLinkName)).toBe("/kebijakan-privasi");
  });
});
