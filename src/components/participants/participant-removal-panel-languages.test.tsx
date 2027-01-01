// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  ParticipantRemovalPanel,
  type ParticipantRemovalPanelState,
  type RemovableState,
} from "./participant-removal-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const ALONE: RemovableState = {
  kind: "removable",
  participantName: "Rina",
  teamName: null,
  isTeamMember: false,
  isCaptain: false,
  otherMembers: [],
};

const CAPTAIN: RemovableState = {
  ...ALONE,
  teamName: "Alpha",
  isTeamMember: true,
  isCaptain: true,
  otherMembers: [{ userId: "u-2", name: "Dewi" }],
};

const showPanel = (state: ParticipantRemovalPanelState, language: AppLanguage = "en") =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ParticipantRemovalPanel
          expectedUserId="user_1"
          institutionSlug="acme"
          competitionId="comp-1"
          registrationId="reg-1"
          state={state}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const openRemoval = (state: RemovableState) => {
  showPanel(state);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  return screen.getByRole("dialog");
};

const removeWithReason = (dialog: HTMLElement) => {
  fireEvent.change(within(dialog).getByRole("textbox", { name: /Reason/ }), {
    target: { value: "Tidak hadir" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
};

const openUndo = () => {
  showPanel({
    kind: "removed",
    reason: "Karya bukan buatan sendiri",
    removedAt: "2027-01-04T03:00:00.000Z",
    canUndo: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Undo the removal" }));
  return screen.getByRole("alertdialog");
};

const answerWith = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(answer));

const loseConnection = async (): Promise<Response> => {
  throw new TypeError("offline");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("removing a participant in English", () => {
  it("says on the card what a removal does", () => {
    showPanel(ALONE);

    expect(screen.getByRole("heading", { name: "Remove participant" })).toBeTruthy();
    expect(
      screen.getByText(
        "The participant is told, with your reason, and cannot register again. In most cases you can undo the removal within 24 hours, as long as registration has not closed.",
      ),
    ).toBeTruthy();
  });

  it("asks before it removes", () => {
    const dialog = openRemoval(ALONE);

    expect(within(dialog).getByText("Remove this participant?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Rina is removed from this competition and is told, with the reason. This person cannot register again.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "This reason is sent to the participant as written and is recorded in the log.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it("asks for a reason and a new captain in English", () => {
    const dialog = openRemoval(CAPTAIN);

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(
      within(dialog).getByText("Write the reason for the removal, up to 1,000 characters."),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("Choose a new captain from the remaining team members."),
    ).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: /^New captain/ })).toBeTruthy();
    const help = within(dialog).getByText("Alpha").parentElement;
    expect(help?.textContent).toBe(
      'Team: Alpha. This team is canceled entirely if you choose "Whole team".',
    );
  });

  it("names the scope choices and the button for the whole team", async () => {
    const dialog = openRemoval(CAPTAIN);

    fireEvent.click(
      within(dialog).getByRole("combobox", {
        name: "What is removed: Only this member (required)",
      }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Whole team" }));

    expect(
      await within(dialog).findByRole("button", { name: "Remove the whole team" }),
    ).toBeTruthy();
  });

  it("says that the button changed when the server asks for the whole team", async () => {
    answerWith(async () =>
      Response.json(
        { error: { code: "team_removal_needs_whole_team", message: "Tim terlalu kecil." } },
        { status: 409 },
      ),
    );
    const dialog = openRemoval({ ...CAPTAIN, isCaptain: false });

    removeWithReason(dialog);

    expect((await within(dialog).findByRole("status")).textContent).toBe(
      'The button below now says "Remove the whole team". Press it once more to remove the whole team.',
    );
  });

  it("says the participant is removed", async () => {
    answerWith(async () => new Response("{}"));

    removeWithReason(openRemoval(ALONE));

    expect(await screen.findByText("Participant removed.")).toBeTruthy();
  });

  it.each([
    [
      "a refusal with an unlisted code",
      async () =>
        Response.json(
          { error: { code: "x", message: "Peserta tidak ditemukan." } },
          { status: 404 },
        ),
      "Could not remove the participant. Reload the page, then try again.",
    ],
    [
      "a refusal without a sentence",
      async () => new Response("{}", { status: 500 }),
      "Could not remove the participant. Reload the page, then try again.",
    ],
    ["a lost connection", loseConnection, "The action failed because of a connection problem."],
  ])("reports %s on the removal", async (_case, answer, sentence) => {
    answerWith(answer);
    const dialog = openRemoval(ALONE);

    removeWithReason(dialog);

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
  });
});

describe("a refusal whose code is not one of the removal", () => {
  const CONTROL_NAMES = {
    id: { remove: "Hapus", reason: /Alasan/ },
    en: { remove: "Remove", reason: /Reason/ },
  };

  it.each([
    ["unauthenticated", "id", "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi."],
    ["unauthenticated", "en", "Your session has ended. Sign in again, then try again."],
    ["account_suspended", "id", "Akun Anda sedang ditangguhkan oleh tim Lombakita."],
    ["account_suspended", "en", "Your account is suspended by Lombakita staff."],
    ["unlisted_code", "id", "Sentence of the server."],
    ["unlisted_code", "en", "Could not remove the participant. Reload the page, then try again."],
  ] as const)("reads %s on a page in %s", async (code, language, sentence) => {
    answerWith(async () =>
      Response.json({ error: { code, message: "Sentence of the server." } }, { status: 401 }),
    );
    const names = CONTROL_NAMES[language];
    showPanel(ALONE, language);
    fireEvent.click(screen.getByRole("button", { name: names.remove }));
    const dialog = screen.getByRole("dialog");

    fireEvent.change(within(dialog).getByRole("textbox", { name: names.reason }), {
      target: { value: "Tidak hadir" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: names.remove }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
  });
});

describe("cancelling a removal in English", () => {
  it("shows the removal and asks before it cancels it", () => {
    const dialog = openUndo();

    expect(screen.getByRole("heading", { name: "Removed by the organizer" })).toBeTruthy();
    expect(screen.getByText(/\. Reason: Karya bukan buatan sendiri/)).toBeTruthy();
    expect(within(dialog).getByText("Undo the removal?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "The participant returns to this competition and is told. The whole team returns if the team was removed too.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it("says the removal is canceled", async () => {
    answerWith(async () => new Response("{}"));

    fireEvent.click(within(openUndo()).getByRole("button", { name: "Undo the removal" }));

    expect(await screen.findByText("Removal undone.")).toBeTruthy();
  });

  it.each([
    [
      "a refusal without a sentence",
      async () => new Response("{}", { status: 500 }),
      "Could not undo the removal. Reload the page, then try again.",
    ],
    ["a lost connection", loseConnection, "The action failed because of a connection problem."],
  ])("reports %s on the undo", async (_case, answer, sentence) => {
    answerWith(answer);
    const dialog = openUndo();

    fireEvent.click(within(dialog).getByRole("button", { name: "Undo the removal" }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
  });
});

describe("a deleted account in the removal dialog", () => {
  const openRemoval = (language: AppLanguage, removeName: string) => {
    const state: RemovableState = {
      ...CAPTAIN,
      participantName: "Akun dihapus",
      otherMembers: [{ userId: "u-2", name: "Akun dihapus" }],
    };
    showPanel(state, language);
    fireEvent.click(screen.getByRole("button", { name: removeName }));
    return screen.getByRole("dialog");
  };

  it.each([
    [
      "id",
      "Hapus",
      "Akun dihapus dihapus dari lomba ini dan diberi tahu beserta alasannya. Orang ini tidak dapat mendaftar lagi.",
    ],
    [
      "en",
      "Remove",
      "Deleted account is removed from this competition and is told, with the reason. This person cannot register again.",
    ],
  ] as const)("names the participant in %s", (language, removeName, sentence) => {
    const dialog = openRemoval(language, removeName);

    expect(within(dialog).getByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Akun dihapus", "Hapus", /^Kapten baru/],
    ["en", "Deleted account", "Remove", /^New captain/],
  ] as const)("names the new captain in %s", (language, shownName, removeName, captainName) => {
    const dialog = openRemoval(language, removeName);

    fireEvent.click(within(dialog).getByRole("combobox", { name: captainName }));

    expect(screen.getByRole("option", { name: shownName })).toBeTruthy();
  });
});
