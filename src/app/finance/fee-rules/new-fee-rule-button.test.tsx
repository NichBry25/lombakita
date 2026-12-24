// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NewFeeRuleButton } from "./new-fee-rule-button";

describe("the + of the fee rules page", () => {
  it("is the filled primary icon button named Buat aturan baru", () => {
    render(
      <UIPrimitivesProvider>
        <NewFeeRuleButton />
      </UIPrimitivesProvider>,
    );

    const button = screen.getByRole("button", { name: "Buat aturan baru" });

    expect(button.getAttribute("data-variant")).toBe("fill");
  });
});
