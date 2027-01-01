// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import type { RepostStageValues } from "@/components/reposts/repost-form-values";
import type { RepostStagesPart } from "@/components/reposts/repost-stages-part";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";

const WORDS = REPOST_FORM_WORDS.id.stages;

afterEach(cleanup);

// The server and the browser each hold their own copy of the module that names rows. Importing it
// before and after a reset gives the test the two copies.
const loadRowsAsAPageDoes = async (titles: string[]): Promise<RepostStageValues[]> => {
  vi.resetModules();
  const onTheServer = await import("@/components/reposts/repost-form-values");
  return titles.map((title) => ({
    key: onTheServer.newStageKey(),
    title,
    startDate: "2027-05-10",
    endDate: "",
  }));
};

const loadPartAsTheBrowserDoes = async (): Promise<typeof RepostStagesPart> => {
  vi.resetModules();
  const inTheBrowser = await import("@/components/reposts/repost-stages-part");
  return inTheBrowser.RepostStagesPart;
};

const titlesOnScreen = (): string[] =>
  screen
    .getAllByLabelText(new RegExp(`^${WORDS.nameLabel}`))
    .map((field) => (field as HTMLInputElement).value);

describe("the rows of the other dates", () => {
  it("shows exactly the rows it holds after a row is added to loaded ones and one is binned", async () => {
    const loaded = await loadRowsAsAPageDoes(["Technical meeting", "Final"]);
    const Part = await loadPartAsTheBrowserDoes();
    const held: { titles: string[] } = { titles: [] };
    function Form() {
      const [stages, setStages] = useState(loaded);
      const changeStages = (next: RepostStageValues[]) => {
        held.titles = next.map((stage) => stage.title);
        setStages(next);
      };
      return (
        <LanguageProvider language="id">
          <Part stages={stages} errors={{}} onChange={changeStages} marksOwnCheckFields={false} />
        </LanguageProvider>
      );
    }
    render(<Form />);

    fireEvent.click(screen.getByRole("button", { name: WORDS.add }));
    const fields = screen.getAllByLabelText(new RegExp(`^${WORDS.nameLabel}`));
    fireEvent.change(fields[fields.length - 1]!, { target: { value: "Pengumuman" } });
    fireEvent.click(screen.getByRole("button", { name: WORDS.removeName(1) }));

    expect(held.titles).toEqual(["Final", "Pengumuman"]);
    expect(titlesOnScreen()).toEqual(held.titles);
  });
});
