// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionReviewForm } from "./competition-review-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("CompetitionReviewForm", () => {
  it.each([
    ["id", "Penilaian", "Kirim"],
    ["en", "Rating", "Send"],
  ] as const)("reads in %s", (language, ratingLabel, sendName) => {
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <CompetitionReviewForm
            competitionId="comp_1"
            expectedUserId="user_1"
            initialReview={null}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByText(ratingLabel)).toBeTruthy();
    expect(screen.getByRole("button", { name: sendName })).toBeTruthy();
  });
});

describe("a refusal that any route can send, on the review form", () => {
  it("is said in English", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "unauthenticated" } }), { status: 401 }),
      ),
    );
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <CompetitionReviewForm
            competitionId="comp_1"
            expectedUserId="user_1"
            initialReview={null}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
