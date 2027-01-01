// @vitest-environment jsdom

// The host's removal dialog inside the real UIPrimitivesProvider. fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { PARTICIPANT_REMOVAL_WORDS } from "@/lib/language/words/participant-removal-words";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  ParticipantRemovalPanel,
  type ParticipantRemovalPanelState,
} from "./participant-removal-panel";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const ENDPOINT =
  "/api/v1/institutions/komunitas-pena/competitions/comp_a/registrations/reg_1/removal";

type Sent = { url: string; body: unknown };
const sent: Sent[] = [];
let answer: () => Response = () => new Response("{}");

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? "null")) });
  return answer();
});

vi.stubGlobal("fetch", mockFetch);

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sent.length = 0;
  answer = () => new Response("{}");
});

const INDIVIDUAL: ParticipantRemovalPanelState = {
  kind: "removable",
  participantName: "Rina Wulandari",
  teamName: null,
  isTeamMember: false,
  isCaptain: false,
  otherMembers: [],
};

const TEAM_MEMBER: ParticipantRemovalPanelState = {
  ...INDIVIDUAL,
  teamName: "Tim Biru",
  isTeamMember: true,
  otherMembers: [{ userId: "user_2", name: "Andi Pratama" }],
};

const TEAM_CAPTAIN: ParticipantRemovalPanelState = { ...TEAM_MEMBER, isCaptain: true };

const renderPanel = (state: ParticipantRemovalPanelState) =>
  render(
    <UIPrimitivesProvider>
      <ParticipantRemovalPanel
        expectedUserId="user_1"
        institutionSlug="komunitas-pena"
        competitionId="comp_a"
        registrationId="reg_1"
        state={state}
      />
    </UIPrimitivesProvider>,
  );

const openDialog = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
  return screen.getByRole("dialog");
};

const typeReason = (dialog: HTMLElement, reason: string) => {
  fireEvent.change(within(dialog).getByLabelText(/^Alasan/), { target: { value: reason } });
};

const pressRemove = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("button", { name: "Hapus" }));
};

describe("the removal dialog", () => {
  it("opens from a red outline page button and ends in a red main button", () => {
    renderPanel(INDIVIDUAL);
    const opener = screen.getByRole("button", { name: "Hapus" });

    expect(opener.getAttribute("data-variant")).toBe("outline");
    expect(opener.getAttribute("data-tone")).toBe("danger");

    fireEvent.click(opener);
    const mainButton = within(screen.getByRole("dialog")).getByRole("button", { name: "Hapus" });

    expect(mainButton.getAttribute("data-variant")).toBe("primary");
    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });

  it("asks for the reason alone when the participant is an individual", () => {
    renderPanel(INDIVIDUAL);
    const dialog = openDialog();

    expect(within(dialog).queryByRole("combobox", { name: /Yang dihapus/ })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: /Kapten baru/ })).toBeNull();
    expect(within(dialog).getByLabelText(/^Alasan/)).toBeTruthy();
  });

  it("offers the whole team only for a team member, and the new captain only for a captain", () => {
    renderPanel(TEAM_MEMBER);
    const memberDialog = openDialog();
    expect(within(memberDialog).getByRole("combobox", { name: /Yang dihapus/ })).toBeTruthy();
    expect(within(memberDialog).queryByRole("combobox", { name: /Kapten baru/ })).toBeNull();
    cleanup();

    renderPanel(TEAM_CAPTAIN);
    const captainDialog = openDialog();
    expect(within(captainDialog).getByRole("combobox", { name: /Yang dihapus/ })).toBeTruthy();
    expect(within(captainDialog).getByRole("combobox", { name: /Kapten baru/ })).toBeTruthy();
  });

  it("sends nothing and shows the reason error when the reason is blank", () => {
    renderPanel(INDIVIDUAL);
    const dialog = openDialog();

    pressRemove(dialog);

    expect(
      within(dialog).getByText("Tulis alasan penghapusan, paling banyak 1000 karakter."),
    ).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("sends the reason and the team choice, then refreshes the page", async () => {
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();
    typeReason(dialog, "  Tidak hadir  ");

    pressRemove(dialog);

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent).toEqual([
      { url: ENDPOINT, body: { reason: "Tidak hadir", confirmWholeTeam: false } },
    ]);
  });

  it("requires a new captain from a captain who is removed alone", () => {
    renderPanel(TEAM_CAPTAIN);
    const dialog = openDialog();
    typeReason(dialog, "Tidak hadir");

    pressRemove(dialog);

    expect(
      within(dialog).getByText("Pilih kapten baru dari anggota tim yang tersisa."),
    ).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("selects the whole team and waits when the removal would break the minimum", async () => {
    answer = () =>
      new Response(
        JSON.stringify({
          error: {
            code: "team_removal_needs_whole_team",
            message:
              "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
          },
        }),
        { status: 409 },
      );
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();
    typeReason(dialog, "Tidak hadir");

    pressRemove(dialog);

    expect(
      await within(dialog).findByText(
        "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("combobox", { name: "Yang dihapus: Seluruh tim (wajib)" }),
    ).toBeTruthy();
    expect(sent).toHaveLength(1);

    answer = () => new Response("{}");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Hapus seluruh tim" }));

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      url: ENDPOINT,
      body: { reason: "Tidak hadir", confirmWholeTeam: true },
    });
  });

  it("the button says Hapus seluruh tim once the dialog switches to the whole team", async () => {
    answer = () =>
      new Response(
        JSON.stringify({
          error: { code: "team_removal_needs_whole_team", message: "Hapus seluruh tim?" },
        }),
        { status: 409 },
      );
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();
    typeReason(dialog, "Tidak hadir");

    pressRemove(dialog);

    await within(dialog).findByText("Hapus seluruh tim?");
    expect(await within(dialog).findByRole("button", { name: "Hapus seluruh tim" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Hapus" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("combobox", { name: /Yang dihapus/ }));
    fireEvent.click(screen.getByRole("option", { name: "Hanya anggota ini" }));

    expect(await within(dialog).findByRole("button", { name: "Hapus" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Hapus seluruh tim" })).toBeNull();
  });

  it("the help line names the team after Tim:", () => {
    const HELP_TAIL = "Tim ini dibatalkan seluruhnya bila Anda memilih Seluruh tim.";
    renderPanel({ ...TEAM_MEMBER, teamName: "Tim Uji Lokal" });
    const namedTim = within(openDialog()).getByText("Tim Uji Lokal");
    expect(namedTim.className).toContain("team-name");
    expect(namedTim.parentElement?.textContent).toBe(`Tim: Tim Uji Lokal. ${HELP_TAIL}`);
    cleanup();

    renderPanel({ ...TEAM_MEMBER, teamName: "Alpha" });
    const namedAlpha = within(openDialog()).getByText("Alpha");
    expect(namedAlpha.className).toContain("team-name");
    expect(namedAlpha.parentElement?.textContent).toBe(`Tim: Alpha. ${HELP_TAIL}`);
    cleanup();

    renderPanel({ ...TEAM_MEMBER, teamName: null });
    const unnamed = within(openDialog()).getByText(HELP_TAIL);
    expect(unnamed.textContent).toBe(HELP_TAIL);
    expect(unnamed.querySelector(".team-name")).toBeNull();
  });

  it("tells a screen reader that the button changed after the minimum refusal", async () => {
    const ANNOUNCEMENT =
      "Tombol di bawah sekarang berbunyi Hapus seluruh tim. Tekan sekali lagi untuk menghapus seluruh tim.";
    answer = () =>
      new Response(
        JSON.stringify({
          error: { code: "team_removal_needs_whole_team", message: "Hapus seluruh tim?" },
        }),
        { status: 409 },
      );
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();
    typeReason(dialog, "Tidak hadir");
    expect(within(dialog).queryByRole("status")).toBeNull();

    pressRemove(dialog);

    const announcement = await within(dialog).findByRole("status");
    expect(announcement.textContent).toBe(ANNOUNCEMENT);

    fireEvent.click(within(dialog).getByRole("combobox", { name: /Yang dihapus/ }));
    fireEvent.click(screen.getByRole("option", { name: "Hanya anggota ini" }));

    await waitFor(() => expect(within(dialog).queryByRole("status")).toBeNull());
  });

  it("switching back to Hanya anggota ini clears the minimum refusal", async () => {
    const REFUSAL =
      "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.";
    answer = () =>
      new Response(
        JSON.stringify({ error: { code: "team_removal_needs_whole_team", message: REFUSAL } }),
        { status: 409 },
      );
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();
    typeReason(dialog, "Tidak hadir");
    pressRemove(dialog);
    await within(dialog).findByText(REFUSAL);

    fireEvent.click(within(dialog).getByRole("combobox", { name: /Yang dihapus/ }));
    fireEvent.click(screen.getByRole("option", { name: "Hanya anggota ini" }));

    await waitFor(() => expect(within(dialog).queryByText(REFUSAL)).toBeNull());
    expect(within(dialog).queryByRole("status")).toBeNull();
    expect(await within(dialog).findByRole("button", { name: "Hapus" })).toBeTruthy();
  });

  it("does not announce a button change when the host picks Seluruh tim", async () => {
    renderPanel(TEAM_MEMBER);
    const dialog = openDialog();

    fireEvent.click(within(dialog).getByRole("combobox", { name: /Yang dihapus/ }));
    fireEvent.click(screen.getByRole("option", { name: "Seluruh tim" }));

    expect(await within(dialog).findByRole("button", { name: "Hapus seluruh tim" })).toBeTruthy();
    expect(within(dialog).queryByRole("status")).toBeNull();
  });
});

describe("a removed participant", () => {
  const REMOVED = (canUndo: boolean): ParticipantRemovalPanelState => ({
    kind: "removed",
    reason: "Karya bukan buatan sendiri",
    removedAt: "2027-01-04T03:00:00.000Z",
    canUndo,
  });

  it("shows the reason and offers the undo while it is allowed", () => {
    renderPanel(REMOVED(true));

    expect(screen.getByRole("heading", { name: "Dihapus oleh penyelenggara" })).toBeTruthy();
    expect(screen.getByText(/Karya bukan buatan sendiri/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Batalkan penghapusan" })).toBeTruthy();
  });

  it("offers no undo once it is no longer allowed", () => {
    renderPanel(REMOVED(false));

    expect(screen.queryByRole("button", { name: "Batalkan penghapusan" })).toBeNull();
  });

  it("posts the undo with an empty body", async () => {
    renderPanel(REMOVED(true));
    fireEvent.click(screen.getByRole("button", { name: "Batalkan penghapusan" }));
    const dialog = screen.getByRole("alertdialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan penghapusan" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: `${ENDPOINT}/undo`, body: {} });
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a removal sent for another account, in %s", (language) => {
  const words = PARTICIPANT_REMOVAL_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  const renderIn = (state: ParticipantRemovalPanelState) =>
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <ParticipantRemovalPanel
            expectedUserId="user_1"
            institutionSlug="komunitas-pena"
            competitionId="comp_a"
            registrationId="reg_1"
            state={state}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

  it("sends the account of the page and says that the session changed, on a removal", async () => {
    answer = () =>
      new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });
    renderIn(INDIVIDUAL);
    fireEvent.click(screen.getByRole("button", { name: words.removeButton }));
    const dialog = screen.getByRole("dialog");
    const reason = within(dialog).getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(reason, { target: { value: "Tidak hadir" } });

    fireEvent.click(within(dialog).getByRole("button", { name: words.removeButton }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    expect(accountSentWith(mockFetch)).toEqual(["user_1"]);
    expect(reason.value).toBe("Tidak hadir");
  });

  it("sends the account of the page and says that the session changed, on an undo", async () => {
    answer = () =>
      new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });
    renderIn({
      kind: "removed",
      reason: "Karya bukan buatan sendiri",
      removedAt: "2027-01-04T03:00:00.000Z",
      canUndo: true,
    });
    fireEvent.click(screen.getByRole("button", { name: words.undoButton }));
    const dialog = screen.getByRole("alertdialog");

    fireEvent.click(within(dialog).getByRole("button", { name: words.undoButton }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    expect(accountSentWith(mockFetch)).toEqual(["user_1"]);
  });
});
