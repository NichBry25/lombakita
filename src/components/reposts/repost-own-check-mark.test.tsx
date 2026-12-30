// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { OWN_CHECK_SENTENCE_ID, OwnCheckMark, OwnCheckSentence } from "./repost-own-check-mark";

afterEach(cleanup);

const renderMarkIn = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <OwnCheckMark />
      <OwnCheckSentence />
    </LanguageProvider>,
  );

describe("the mark on a field a person must compare", () => {
  it.each([
    [
      "id" as const,
      "Cek sendiri",
      "Pembaca tidak bisa memastikan isian bertanda Cek sendiri. Bandingkan dengan postingannya.",
    ],
    [
      "en" as const,
      "Check yourself",
      "The reader cannot be sure of the fields marked Check yourself. Compare them with the post.",
    ],
  ])("says it in words in %s", (language, mark, sentence) => {
    renderMarkIn(language);

    const badge = screen.getByText(mark);
    expect(badge.className).toContain("status-badge");
    expect(badge.getAttribute("data-status")).toBe("closed");
    expect(screen.getByText(sentence).id).toBe(OWN_CHECK_SENTENCE_ID);
  });
});
