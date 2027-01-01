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

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a note change for another account, in %s", (language) => {
  const words = RESULT_FORM_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("sends the account of the page and says that the session changed", async () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <ReviewForm
          expectedUserId="user_1"
          apiPath="/api/review"
          initialStatus={REVIEW_STATUS_ORDER[0]!}
          initialNotes={null}
          registrationType="individual"
          teamName={null}
          activeMemberCount={null}
        />
      </LanguageProvider>,
    );
    const notes = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(notes, { target: { value: "Karya lengkap" } });

    fireEvent.click(screen.getByRole("button", { name: words.saveButton }));

    await waitFor(() => expect(mockAddToast).toHaveBeenCalledTimes(1));
    expect(mockAddToast).toHaveBeenCalledWith({ type: "error", message: sentence });
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    expect(notes.value).toBe("Karya lengkap");
  });
});
