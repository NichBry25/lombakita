// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { SaveButton } from "./save-button";

describe("SaveButton", () => {
  it.each([
    ["id", "Simpan lomba"],
    ["en", "Save competition"],
  ] as const)("is named in %s", (language, buttonName) => {
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <SaveButton competitionId="comp_1" initialSaved={false} expectedUserId="user_1" />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByRole("button", { name: buttonName })).toBeTruthy();
  });
});

describe("a refusal that any route can send, on the save button", () => {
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
          <SaveButton competitionId="comp_1" initialSaved={false} expectedUserId="user_1" />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save competition" }));

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
