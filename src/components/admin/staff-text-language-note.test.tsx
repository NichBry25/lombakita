// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { StaffTextLanguageNote, useStaffTextLanguageNoteId } from "./staff-text-language-note";

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

function NotedField() {
  const noteId = useStaffTextLanguageNoteId();
  return (
    <>
      <textarea aria-describedby={noteId} />
      <StaffTextLanguageNote id={noteId} />
    </>
  );
}

const showFieldIn = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <NotedField />
    </LanguageProvider>,
  );

afterEach(cleanup);

describe("the note on which language to write in", () => {
  it("describes its field on an English page, as a help line", () => {
    showFieldIn("en");

    expect(screen.getByRole("textbox", { description: LANGUAGE_NOTE })).toBeTruthy();
    expect(screen.getByText(LANGUAGE_NOTE).className).toBe("form-help");
  });

  it("draws nothing on an Indonesian page and leaves its field unnamed", () => {
    const { container } = showFieldIn("id");

    expect(container.querySelector("p")).toBeNull();
    expect(screen.getByRole("textbox").getAttribute("aria-describedby")).toBeNull();
  });
});
