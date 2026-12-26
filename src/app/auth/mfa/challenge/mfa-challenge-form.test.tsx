// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { MfaChallengeForm } from "./mfa-challenge-form";

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user" } }, update: vi.fn() }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/auth/mfa/challenge",
}));

const renderCodePage = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <MfaChallengeForm callbackUrl="/admin" />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

const submitButton = () => screen.getByTestId("mfa-challenge-submit").textContent;

describe("the code page in English", () => {
  it("shows the code screen, then the recovery screen with its empty refusal", () => {
    renderCodePage("en");

    expect(heading()).toBe("Enter the verification code");
    expect(submitButton()).toBe("Verify");
    const recoveryLink = screen.getByRole("button", {
      name: "Can't access your authenticator app?",
    });

    fireEvent.click(recoveryLink);

    expect(heading()).toBe("Use a recovery code");
    expect(screen.getByLabelText(/^Recovery code/).id).toBe("mfa-challenge-recovery-code");
    expect(
      screen.getByText(
        "Using a recovery code removes your current two-step verification and asks you to turn it on again.",
      ),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).not.toBeNull();

    fireEvent.click(screen.getByTestId("mfa-challenge-submit"));

    expect(screen.getByRole("alert").textContent).toContain("Enter one of your recovery codes.");
  });

  it("draws the first screen in Indonesian with its present heading and button", () => {
    renderCodePage("id");

    expect(heading()).toBe("Masukkan kode verifikasi");
    expect(submitButton()).toBe("Verifikasi");
  });
});
