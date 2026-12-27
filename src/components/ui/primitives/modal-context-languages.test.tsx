// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { UIPrimitivesProvider } from "./index";
import { useModal } from "./modal-context";

const SENTENCES = {
  id: "Gagal mengirim permintaan karena gangguan koneksi.",
  en: "Could not send the request because of a connection problem.",
};

const ThrowingTask = () => {
  const { openModal } = useModal();
  const open = () =>
    openModal({
      title: "Task",
      body: "Body",
      actions: [
        {
          label: "Run",
          variant: "primary",
          onClick: () => Promise.reject(new TypeError("offline")),
        },
      ],
    });

  return (
    <button type="button" onClick={open}>
      Open
    </button>
  );
};

const screenIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <ThrowingTask />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const runTheTask = () => {
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
};

describe("a pop-up whose task throws", () => {
  it.each(["id", "en"] as const)("says the request was not sent, in %s", async (language) => {
    render(screenIn(language));

    runTheTask();

    expect(await screen.findByText(SENTENCES[language])).toBeTruthy();
    cleanup();
  });

  it("says it in the language the page has when the task is run", async () => {
    const view = render(screenIn("id"));
    view.rerender(screenIn("en"));

    runTheTask();

    expect(await screen.findByText(SENTENCES.en)).toBeTruthy();
    cleanup();
  });
});
