// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { MfaEnrollForm } from "./mfa-enroll-form";

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user" } }, update: vi.fn() }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/auth/mfa/enroll",
}));

const renderSetupPage = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <MfaEnrollForm
              secretBase32="JBSWY3DPEHPK3PXP"
              otpauthUri="otpauth://totp/x"
              qrDataUrl="data:image/png;base64,"
              callbackUrl="/admin"
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

const wayHeadings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((wayHeading) => wayHeading.textContent);

const confirmButton = () => screen.getByTestId("mfa-enroll-confirm").textContent;

const leavingIsPrevented = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

const answerWithRecoveryCodes = () => {
  const answer = new Response(
    JSON.stringify({ recoveryCodes: ["AAAA-BBBB"], elevationGrantId: "grant" }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer));
};

const reachRecoveryCodes = async () => {
  answerWithRecoveryCodes();
  renderSetupPage("id");
  fireEvent.change(screen.getByLabelText(/^Kode verifikasi/), { target: { value: "123456" } });
  fireEvent.click(screen.getByTestId("mfa-enroll-confirm"));
  await screen.findByTestId("mfa-enroll-continue");
};

beforeEach(() => {
  window.history.replaceState(null, "", "/auth/mfa/enroll");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("turning two-step verification on in English", () => {
  it("shows the first screen, then the recovery codes the server answers with", async () => {
    const answer = new Response(
      JSON.stringify({ recoveryCodes: ["AAAA-BBBB"], elevationGrantId: "grant" }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer));
    const { container } = renderSetupPage("en");

    expect(heading()).toBe("Turn on two-step verification");
    expect(wayHeadings()).toEqual(["A. Scan the QR code", "B. Manual key"]);
    expect(screen.getByRole("img").getAttribute("alt")).toBe(
      "QR code to add this account to your authenticator app. If you cannot scan it, use the manual key below.",
    );
    expect(container.querySelector(".step-indicator-text")?.textContent).toBe(
      "Step 1 of 2: Connect the app",
    );
    expect(confirmButton()).toBe("Turn on");

    fireEvent.change(screen.getByLabelText(/^Verification code/), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByTestId("mfa-enroll-confirm"));
    const continueButton = await screen.findByTestId("mfa-enroll-continue");

    expect(heading()).toBe("Save your recovery codes");
    expect(container.querySelector(".step-indicator-text")?.textContent).toBe(
      "Step 2 of 2: Save recovery codes",
    );
    expect(
      screen.getByText(
        "Each code can be used only once and will not be shown again after you continue.",
      ),
    ).not.toBeNull();
    expect(
      screen.getByRole("checkbox", {
        name: "I have saved these recovery codes in a safe place.",
      }),
    ).not.toBeNull();
    expect(continueButton.textContent).toBe("Continue");
  });

  it("draws the first screen in Indonesian with its present heading and button", () => {
    renderSetupPage("id");

    expect(heading()).toBe("Aktifkan 2FA");
    expect(confirmButton()).toBe("Aktifkan");
  });
});

describe("leaving the two-step setup page", () => {
  it("is not asked about on the first stage", () => {
    renderSetupPage("id");

    expect(leavingIsPrevented()).toBe(false);
  });

  it("is prevented while the box that the codes are saved is empty", async () => {
    await reachRecoveryCodes();

    expect(leavingIsPrevented()).toBe(true);
  });

  it("is not prevented once the box is ticked", async () => {
    await reachRecoveryCodes();

    fireEvent.click(screen.getByRole("checkbox"));

    expect(leavingIsPrevented()).toBe(false);
  });
});
