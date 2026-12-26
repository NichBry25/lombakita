// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { GroupLinkList } from "./cabang-group-link-list";

describe("the group links of a branch in English", () => {
  it("names the add button and every field of a row", () => {
    render(
      <LanguageProvider language="en">
        <GroupLinkList
          position={0}
          labelId="links-label"
          links={[{ url: "", description: "" }]}
          errors={{}}
          onChange={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("button", { name: "Add group link" })).toBeTruthy();
    expect(screen.getByLabelText(/Group link 1/, { selector: "input" })).toBeTruthy();
    expect(screen.getByLabelText(/Description 1/).getAttribute("placeholder")).toBe(
      "Example: participants' WhatsApp group",
    );
    expect(screen.getByRole("button", { name: "Remove group link 1" })).toBeTruthy();
  });
});
