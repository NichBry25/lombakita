// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
