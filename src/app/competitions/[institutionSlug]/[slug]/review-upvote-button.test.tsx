// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";

const mocks = vi.hoisted(() => ({ sessionFetch: vi.fn(), addToast: vi.fn() }));

vi.mock("@/lib/session/session-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session/session-fetch")>()),
  sessionFetch: mocks.sessionFetch,
}));
vi.mock("@/components/ui/primitives", () => ({ useToast: () => ({ addToast: mocks.addToast }) }));

import { ReviewUpvoteButton } from "./review-upvote-button";

const BASE = {
  competitionId: "comp-1",
  reviewId: "review-1",
  upvoteCount: 2,
  upvotedByMe: false,
};

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  mocks.sessionFetch.mockReset();
  mocks.addToast.mockReset();
});
afterEach(cleanup);

describe("ReviewUpvoteButton", () => {
  it("shows the count with no button to a visitor and to the review's writer", () => {
    render(<ReviewUpvoteButton {...BASE} expectedUserId={null} writtenByMe={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("img", { name: "2 orang menilai ulasan ini membantu" })).toBeTruthy();
    cleanup();

    render(<ReviewUpvoteButton {...BASE} expectedUserId="user-1" writtenByMe />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("upvotes for the expected user and counts it at once", async () => {
    mocks.sessionFetch.mockResolvedValue(jsonAnswer(200, { upvoted: true }));
    render(<ReviewUpvoteButton {...BASE} expectedUserId="user-1" writtenByMe={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Membantu, 2 orang" }));

    const button = await screen.findByRole("button", { name: "Membantu, 3 orang" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(mocks.sessionFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/competitions/comp-1/reviews/review-1/upvote",
      { method: "PUT" },
    );
  });

  it("takes an upvote back with DELETE", async () => {
    mocks.sessionFetch.mockResolvedValue(jsonAnswer(200, { upvoted: false }));
    render(
      <ReviewUpvoteButton {...BASE} upvotedByMe expectedUserId="user-1" writtenByMe={false} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Membantu, 2 orang" }));

    await screen.findByRole("button", { name: "Membantu, 1 orang" });
    expect(mocks.sessionFetch.mock.calls[0]?.[2]).toEqual({ method: "DELETE" });
  });

  it("goes back and names the refusal when the server refuses", async () => {
    mocks.sessionFetch.mockResolvedValue(jsonAnswer(404, { error: { code: "review_not_found" } }));
    render(<ReviewUpvoteButton {...BASE} expectedUserId="user-1" writtenByMe={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Membantu, 2 orang" }));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: "error",
        message: "Ulasan ini tidak lagi tampil.",
      }),
    );
    const button = screen.getByRole("button", { name: "Membantu, 2 orang" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("the helpful button in English", () => {
  it.each([
    [5, "Helpful, 5 people"],
    [1, "Helpful, 1 person"],
  ])("names a count of %i", (upvoteCount, buttonName) => {
    render(
      <LanguageProvider language="en">
        <ReviewUpvoteButton
          {...BASE}
          upvoteCount={upvoteCount}
          expectedUserId="user-1"
          writtenByMe={false}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("button", { name: buttonName })).toBeTruthy();
  });
});

describe("the failures of the helpful button in English", () => {
  const press = () => {
    render(
      <LanguageProvider language="en">
        <ReviewUpvoteButton {...BASE} expectedUserId="user-1" writtenByMe={false} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Helpful, 2 people" }));
  };

  it("says a refusal that any route can send", async () => {
    mocks.sessionFetch.mockResolvedValue(jsonAnswer(401, { error: { code: "unauthenticated" } }));

    press();

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: "error",
        message: "Your session has ended. Sign in again, then try again.",
      }),
    );
  });

  it("says that the request was not sent", async () => {
    mocks.sessionFetch.mockRejectedValue(new TypeError("network down"));

    press();

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: "error",
        message: "Could not send the request because of a connection problem.",
      }),
    );
  });
});
