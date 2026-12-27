// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionRemovalLog, type ParticipantRemovalLogItem } from "./competition-removal-log";

const removal: ParticipantRemovalLogItem = {
  id: "rem_1",
  competitionId: "comp_a",
  competitionTitle: "Lomba Esai",
  institutionSlug: "komunitas-pena",
  competitionSlug: "lomba-esai",
  scope: "participant",
  teamName: null,
  participantName: "Rina Wulandari",
  hostName: "Budi Santoso",
  newCaptainName: null,
  reason: "Karya bukan buatan sendiri",
  removedAt: "2027-01-04T03:00:00.000Z",
  undoneAt: null,
};

const memberUndone: ParticipantRemovalLogItem = {
  ...removal,
  id: "rem_2",
  scope: "team_member",
  teamName: "Tim Biru",
  hostName: null,
  newCaptainName: "Citra Dewi",
  undoneAt: "2027-01-04T09:00:00.000Z",
};

const wholeTeam: ParticipantRemovalLogItem = { ...removal, id: "rem_3", scope: "team" };

let answer: () => Response | Promise<Response> = () => new Response("{}", { status: 500 });
vi.stubGlobal(
  "fetch",
  vi.fn(async () => answer()),
);

afterEach(() => {
  answer = () => new Response("{}", { status: 500 });
});

const pageOf =
  (removals: ParticipantRemovalLogItem[], hasMore = false) =>
  () =>
    new Response(JSON.stringify({ removals, hasMore, page: 1 }));

const showInEnglish = () =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CompetitionRemovalLog competitionId="comp_a" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const factNamesOfCard = (card: Element): (string | null)[] =>
  Array.from(card.querySelectorAll("dt")).map((term) => term.textContent);

const logIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <CompetitionRemovalLog competitionId="comp_a" />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

describe("a change of the language on the removal log", () => {
  it("reads nothing again, keeps the further pages and shows the new language", async () => {
    answer = pageOf([removal], true);
    const { rerender } = render(logIn("en"));
    const more = await screen.findByRole("button", { name: "Load more" });
    answer = pageOf([memberUndone], true);
    fireEvent.click(more);
    await screen.findByText("Undone", { selector: ".status-badge" });
    const readsBefore = vi.mocked(fetch).mock.calls.length;

    rerender(logIn("id"));

    expect(vi.mocked(fetch).mock.calls.length).toBe(readsBefore);
    const list = screen.getByRole("region", { name: "Penghapusan peserta" });
    expect(list.querySelectorAll("li")).toHaveLength(2);
  });

  it("says a failure of a read in the language of the moment it fails", async () => {
    let answerLog: (response: Response) => void = () => {};
    answer = () =>
      new Promise<Response>((resolve) => {
        answerLog = resolve;
      });
    const { rerender } = render(logIn("en"));

    rerender(logIn("id"));
    await act(async () => answerLog(new Response("{}", { status: 500 })));

    expect(await screen.findByText("Gagal memuat log penghapusan peserta.")).toBeTruthy();
  });
});

describe("a deleted account on the removal log", () => {
  const presentAccounts: ParticipantRemovalLogItem = {
    ...removal,
    teamName: "Tim Biru",
    newCaptainName: "Citra Dewi",
  };
  const deletedAccounts: ParticipantRemovalLogItem = {
    ...presentAccounts,
    id: "rem_4",
    participantName: "Akun dihapus",
    hostName: "Akun dihapus",
    newCaptainName: "Akun dihapus",
  };

  // The participant, the organizer and the new captain of each card.
  const namesOfCards = async (): Promise<(string | null | undefined)[][]> => {
    const headings = await screen.findAllByRole("heading", { level: 3 });
    return headings.map((heading) => {
      const facts = heading.closest("li")!.querySelectorAll("dd");
      return [heading.textContent, facts[0]?.textContent, facts[3]?.textContent];
    });
  };

  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("is worded in %s beside a present one", async (language, deleted) => {
    answer = pageOf([presentAccounts, deletedAccounts]);
    render(logIn(language));

    expect(await namesOfCards()).toEqual([
      ["Rina Wulandari", "Budi Santoso", "Citra Dewi"],
      [deleted, deleted, deleted],
    ]);
  });
});

describe("the removal log on an English page", () => {
  it("names the loading state", () => {
    answer = () => new Promise<Response>(() => {});
    showInEnglish();

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading removal log");
  });

  it("says that the log cannot be loaded and offers a reload", async () => {
    showInEnglish();

    expect(await screen.findByText("The log cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    expect(screen.getByText("Could not load the participant removal log.")).toBeTruthy();
  });

  it("says that the connection failed", async () => {
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    showInEnglish();

    expect(
      await screen.findByText("Could not load the log because of a connection problem."),
    ).toBeTruthy();
  });

  it("says that nothing was removed", async () => {
    answer = pageOf([]);
    showInEnglish();

    expect(await screen.findByText("No removals yet")).toBeTruthy();
    expect(
      screen.getByText("No participants have been removed from this competition yet."),
    ).toBeTruthy();
  });

  it("names the facts, the scopes and the undo of each removal", async () => {
    answer = pageOf([removal, memberUndone, wholeTeam], true);
    showInEnglish();

    const list = await screen.findByRole("region", { name: "Participant removals" });
    const cards = Array.from(list.querySelectorAll("li"));
    expect(factNamesOfCard(cards[0]!)).toEqual(["Organizer", "Removed", "Reason", "Time"]);
    expect(factNamesOfCard(cards[1]!)).toEqual([
      "Organizer",
      "Removed",
      "Team",
      "New captain",
      "Reason",
      "Time",
      "Undone",
    ]);
    const scopes = cards.map((card) => card.querySelectorAll("dd")[1]?.textContent);
    expect(scopes).toEqual(["Participant", "Team member", "Whole team"]);
    expect(cards[1]!.querySelectorAll("dd")[0]?.textContent).toBe("Deleted account");
    expect(cards[1]!.querySelector(".status-badge")?.textContent).toBe("Undone");
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
  });

  it("says so when the next page fails", async () => {
    answer = pageOf([removal], true);
    showInEnglish();
    const more = await screen.findByRole("button", { name: "Load more" });
    answer = () => new Response("{}", { status: 500 });

    fireEvent.click(more);

    expect(await screen.findByText("Could not load the participant removal log.")).toBeTruthy();
  });
});
