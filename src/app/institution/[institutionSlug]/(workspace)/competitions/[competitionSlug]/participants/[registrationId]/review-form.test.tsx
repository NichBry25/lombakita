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
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";
import { REVIEW_STATUS_ORDER } from "../review-status-labels";
import { ReviewForm } from "./review-form";

const refuseWith = (code: string, status: number) =>
  vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ error: { code } }), {
      status,
    }),
  );

const renderForm = () =>
  render(
    <ReviewForm
      expectedUserId="user_1"
      apiPath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/review"
      initialStatus={REVIEW_STATUS_ORDER[0]!}
      initialNotes={null}
      registrationType="individual"
      teamName={null}
      activeMemberCount={null}
    />,
  );

describe("ReviewForm refusals", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the frozen sentence when the review is refused with competition_frozen", async () => {
    vi.stubGlobal("fetch", refuseWith("competition_frozen", 409));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({
      type: "error",
      message: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("shows the notice when the review is refused because the host holds an entry", async () => {
    vi.stubGlobal("fetch", refuseWith(HOST_IS_ENTRANT_CODE, 403));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: HOST_IS_ENTRANT_MESSAGE });
  });

  it("keeps the fallback for a refusal the form has no copy for", async () => {
    vi.stubGlobal("fetch", refuseWith("unexpected_code", 500));
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({
      type: "error",
      message: "Gagal menyimpan. Coba lagi.",
    });
  });
});

describe("ReviewForm team line", () => {
  it("the team line shows the team name in the accent class", () => {
    render(
      <ReviewForm
        expectedUserId="user_1"
        apiPath="/api/v1/institutions/lk-univ/competitions/comp-1/registrations/reg-1/review"
        initialStatus={REVIEW_STATUS_ORDER[0]!}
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
