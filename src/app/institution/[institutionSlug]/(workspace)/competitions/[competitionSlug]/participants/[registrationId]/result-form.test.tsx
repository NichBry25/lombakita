// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";

const { mockAddToast, mockRefresh } = vi.hoisted(() => ({
  mockAddToast: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh, push: vi.fn() }) }));
vi.mock("@/components/ui/primitives", async (importActual) => {
  const actual = await importActual<typeof import("@/components/ui/primitives")>();
  return { ...actual, useToast: () => ({ addToast: mockAddToast }) };
});

import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { ENTRANT_RESULT_MESSAGE, OWN_RESULT_MESSAGE } from "@/lib/errors/error-copy";
import { ResultForm } from "./result-form";

const refuseWith = (code: string) =>
  vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ error: { code, message: "server text" } }), {
      status: 403,
    }),
  );

const renderForm = (initialStatus: "draft" | "published", initialIsWinner = false) =>
  render(
    <ResultForm
      expectedUserId="user_1"
      apiBasePath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/result"
      initialStatus={initialStatus}
      initialLabel="Juara 1"
      initialNotes={null}
      initialIsWinner={initialIsWinner}
      registrationType="individual"
      teamName={null}
      activeMemberCount={null}
    />,
  );

describe("ResultForm refusal of the actor's own entry", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { action: "saving a draft", status: "draft" as const, button: "Simpan" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan" },
  ])("shows OWN_RESULT_MESSAGE when $action is refused with result_own_place", async (scenario) => {
    vi.stubGlobal("fetch", refuseWith("result_own_place"));
    renderForm(scenario.status);

    fireEvent.click(screen.getByRole("button", { name: scenario.button }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: OWN_RESULT_MESSAGE });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each([
    { action: "saving a draft", status: "draft" as const, button: "Simpan" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan" },
  ])(
    "shows the frozen sentence when $action is refused with competition_frozen",
    async (scenario) => {
      vi.stubGlobal("fetch", refuseWith("competition_frozen"));
      renderForm(scenario.status);

      fireEvent.click(screen.getByRole("button", { name: scenario.button }));

      await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
      expect(mockAddToast).toHaveBeenCalledWith({
        type: "error",
        message: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
      });
      expect(mockRefresh).not.toHaveBeenCalled();
    },
  );
});

describe("ResultForm refusal of an actor who holds an entry in the competition", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { action: "saving a draft", status: "draft" as const, button: "Simpan" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan" },
  ])("shows ENTRANT_RESULT_MESSAGE when $action is refused", async (scenario) => {
    vi.stubGlobal("fetch", refuseWith("result_actor_is_entrant"));
    renderForm(scenario.status);

    fireEvent.click(screen.getByRole("button", { name: scenario.button }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: ENTRANT_RESULT_MESSAGE });
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("ResultForm refusal of a cancelled registration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the cancelled registration sentence when publishing is refused with result_registration_cancelled", async () => {
    vi.stubGlobal("fetch", refuseWith("result_registration_cancelled"));
    renderForm("draft");

    fireEvent.click(screen.getByRole("button", { name: "Terbitkan" }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({
      type: "error",
      message: "Pendaftaran ini dibatalkan, jadi hasilnya tidak dapat diterbitkan.",
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("ResultForm team line", () => {
  it("the team line shows the team name in the accent class", () => {
    render(
      <ResultForm
        expectedUserId="user_1"
        apiBasePath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/result"
        initialStatus="draft"
        initialLabel={null}
        initialNotes={null}
        initialIsWinner={false}
        registrationType="team"
        teamName="Tim Uji"
        activeMemberCount={null}
      />,
    );

    const name = screen.getByText("Tim Uji");
    expect(name.className).toContain("team-name");
    expect(name.parentElement?.textContent).toContain("Tim: Tim Uji");
  });
});

describe("ResultForm winner mark", () => {
  const WINNER_LABEL = "Tampilkan sebagai pemenang di halaman publik";
  const WINNER_HELP = "Label hasil dan nama pemenang akan tampil untuk umum.";

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const saveDraftAndReadBody = async (): Promise<unknown> => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const init = fetchSpy.mock.calls[0]?.[1] as { body: string };
    return JSON.parse(init.body);
  };

  it("shows the winner checkbox with its help line", () => {
    renderForm("draft");

    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: WINNER_LABEL });
    const help = screen.getByText(WINNER_HELP);

    expect(checkbox.checked).toBe(false);
    expect(help.id).not.toBe("");
    expect(checkbox.getAttribute("aria-describedby")).toBe(help.id);
  });

  it("shows the checkbox checked for a stored winner mark", () => {
    renderForm("draft", true);

    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: WINNER_LABEL });

    expect(checkbox.checked).toBe(true);
  });

  it("sends the mark with the draft", async () => {
    renderForm("draft");

    fireEvent.click(screen.getByRole("checkbox", { name: WINNER_LABEL }));
    const body = await saveDraftAndReadBody();

    expect(body).toEqual({ resultLabel: "Juara 1", resultNotes: null, isWinner: true });
  });

  it("sends false when the box is not ticked", async () => {
    renderForm("draft");

    const body = await saveDraftAndReadBody();

    expect(body).toEqual({ resultLabel: "Juara 1", resultNotes: null, isWinner: false });
  });

  it("shows a published result as values with no inputs, and says when it shows as a winner", () => {
    renderForm("published", true);

    expect(screen.queryByRole("checkbox", { name: WINNER_LABEL })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Juara 1")).toBeTruthy();
    expect(screen.getByText("Tampil sebagai pemenang di halaman publik.")).toBeTruthy();
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a result change for another account, in %s", (language) => {
  const words = RESULT_FORM_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { action: "saving a draft", status: "draft" as const, button: words.saveButton },
    { action: "publishing", status: "draft" as const, button: words.result.publishButton },
    { action: "unpublishing", status: "published" as const, button: words.result.unpublishButton },
  ])(
    "sends the account of the page and says that the session changed, on $action",
    async ({ status, button }) => {
      const fetchMock = vi.fn(refusedForAnotherAccount);
      vi.stubGlobal("fetch", fetchMock);
      render(
        <LanguageProvider language={language}>
          <ResultForm
            expectedUserId="user_1"
            apiBasePath="/api/result"
            initialStatus={status}
            initialLabel="Juara 1"
            initialNotes="Nilai tertinggi"
            initialIsWinner={false}
            registrationType="individual"
            teamName={null}
            activeMemberCount={null}
          />
        </LanguageProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: button }));

      await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
      expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: sentence });
      expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
      expect(mockRefresh).not.toHaveBeenCalled();
    },
  );
});

describe("ResultForm after a refusal for another account", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { action: "saving a draft", button: "Simpan" },
    { action: "publishing", button: "Terbitkan" },
  ])("keeps what the person typed and chose, on $action", async ({ button }) => {
    vi.stubGlobal("fetch", vi.fn(refusedForAnotherAccount));
    renderForm("draft");
    const label = screen.getByRole<HTMLInputElement>("textbox", { name: /Label hasil/ });
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Catatan/ });
    const winner = screen.getByRole<HTMLInputElement>("checkbox");
    fireEvent.change(label, { target: { value: "Juara 2" } });
    fireEvent.change(notes, { target: { value: "Nilai kedua tertinggi" } });
    fireEvent.click(winner);

    fireEvent.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({
      type: "error",
      message: SHARED_REFUSAL_WORDS.id.refusals.session_user_mismatch,
    });
    expect(label.value).toBe("Juara 2");
    expect(notes.value).toBe("Nilai kedua tertinggi");
    expect(winner.checked).toBe(true);
  });
});
