// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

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

const renderForm = (initialStatus: "draft" | "published") =>
  render(
    <ResultForm
      apiBasePath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/result"
      initialStatus={initialStatus}
      initialLabel="Juara 1"
      initialNotes={null}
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
    { action: "saving a draft", status: "draft" as const, button: "Simpan draf" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan publikasi" },
  ])("shows OWN_RESULT_MESSAGE when $action is refused with result_own_place", async (scenario) => {
    vi.stubGlobal("fetch", refuseWith("result_own_place"));
    renderForm(scenario.status);

    fireEvent.click(screen.getByRole("button", { name: scenario.button }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: OWN_RESULT_MESSAGE });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each([
    { action: "saving a draft", status: "draft" as const, button: "Simpan draf" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan publikasi" },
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
    { action: "saving a draft", status: "draft" as const, button: "Simpan draf" },
    { action: "publishing", status: "draft" as const, button: "Terbitkan" },
    { action: "unpublishing", status: "published" as const, button: "Batalkan publikasi" },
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
        apiBasePath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/result"
        initialStatus="draft"
        initialLabel={null}
        initialNotes={null}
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
