// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button, IconButton } from "@/components/ui";
import { winningDeclaration } from "@/test/stylesheet-cascade";

afterEach(cleanup);

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const OUTLINE_DANGER = '.ui-button[data-variant="outline"][data-tone="danger"]';
const PRIMARY_DANGER = '.ui-button[data-variant="primary"][data-tone="danger"]';

/** The declarations of the rule whose selector is exactly `selector`, or null when there is none. */
const declarationsOf = (selector: string): string | null => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rule = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(CSS);
  return rule ? rule[1]! : null;
};

describe("the danger look of a button", () => {
  it("draws the outline button with the error label and the error border", () => {
    const declarations = declarationsOf(OUTLINE_DANGER);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("border-color: var(--color-error-border)");
    expect(declarations).toContain("color: var(--color-error-text)");
  });

  it("fills the primary button with the error text colour and a white label", () => {
    const declarations = declarationsOf(PRIMARY_DANGER);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("background: var(--color-error-text)");
    expect(declarations).toContain("color: var(--color-action-ink)");
  });

  it("gives the dark theme the dark error surface as the label of the filled button", () => {
    const declarations = declarationsOf(`:where([data-theme="dark"]) ${PRIMARY_DANGER}`);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("color: var(--color-error-surface)");
  });

  it("changes no size, padding, border width or shadow in either look", () => {
    const sizeProperties =
      /(?:^|[\s;])(?:width|height|min-height|padding[a-z-]*|border-width|box-shadow|font-size|margin[a-z-]*|gap)\s*:/;
    const looks = [
      declarationsOf(OUTLINE_DANGER),
      declarationsOf(PRIMARY_DANGER),
      declarationsOf(`:where([data-theme="dark"]) ${PRIMARY_DANGER}`),
    ];

    for (const declarations of looks) {
      expect(declarations).not.toMatch(sizeProperties);
    }
  });

  it("keeps the hover and pressed states of both looks visible", () => {
    expect(CSS).toContain(`${OUTLINE_DANGER}:active:not(:disabled)`);
    expect(CSS).toMatch(
      /\.ui-button\[data-variant="outline"\]\[data-tone="danger"\]:hover:not\(:disabled\)[\s\S]*?background: var\(--color-error-surface\)/,
    );
    expect(CSS).toContain(`${PRIMARY_DANGER}:active:not(:disabled)`);
    expect(CSS).toMatch(
      /\.ui-button\[data-variant="primary"\]\[data-tone="danger"\]:hover:not\(:disabled\)[\s\S]*?filter: brightness/,
    );
  });

  it("colours a link that removes something with the error text colour", () => {
    render(createElement(Button, { variant: "link", className: "danger-link" }, "Tinggalkan"));

    expect(winningDeclaration(screen.getByRole("button"), "color")?.value).toBe(
      "var(--color-error-text)",
    );
  });

  it("colours an icon-only control that opens a destructive dialog like the outline button", () => {
    render(
      createElement(IconButton, {
        icon: "trash",
        label: "Hapus gambar 1",
        variant: "outline",
        tone: "danger",
      }),
    );
    const control = screen.getByRole("button");

    expect(winningDeclaration(control, "color")?.value).toBe("var(--color-error-text)");
    expect(winningDeclaration(control, "border-color")?.value).toBe("var(--color-error-border)");
  });
});

const DISABLED_COLOURS = {
  color: "var(--color-disabled-text)",
  "border-color": "var(--color-disabled-border)",
  background: "var(--color-disabled-surface)",
};

const expectDisabledLook = (
  control: HTMLElement,
  properties: (keyof typeof DISABLED_COLOURS)[],
) => {
  for (const property of properties) {
    expect(winningDeclaration(control, property)?.value, property).toBe(DISABLED_COLOURS[property]);
  }
};

describe("a disabled danger control", () => {
  it("looks disabled as an outline button", () => {
    render(createElement(Button, { variant: "outline", tone: "danger", disabled: true }, "Hapus"));

    expectDisabledLook(screen.getByRole("button"), ["color", "border-color", "background"]);
  });

  it("looks disabled as a filled button in the light and the dark theme", () => {
    for (const theme of ["light", "dark"]) {
      const { unmount } = render(
        createElement(
          "div",
          { "data-theme": theme },
          createElement(Button, { variant: "primary", tone: "danger", disabled: true }, "Hapus"),
        ),
      );

      expectDisabledLook(screen.getByRole("button"), ["color", "border-color", "background"]);
      unmount();
    }
  });

  it("looks disabled as a red text link", () => {
    render(
      createElement(
        Button,
        { variant: "link", className: "danger-link", disabled: true },
        "Batalkan pendaftaran",
      ),
    );

    expectDisabledLook(screen.getByRole("button"), ["color", "background"]);
  });

  it("looks disabled as the disband link of a team", () => {
    render(
      createElement(
        "div",
        { className: "form-action-bar" },
        createElement(
          Button,
          { variant: "link", className: "team-disband-link", disabled: true },
          "Bubarkan tim",
        ),
      ),
    );

    expectDisabledLook(screen.getByRole("button"), ["color", "background"]);
  });

  it("looks disabled as an icon-only control, also when it reports it by aria-disabled", () => {
    render(
      createElement(IconButton, {
        icon: "trash",
        label: "Hapus gambar 1",
        variant: "outline",
        tone: "danger",
        disabled: true,
      }),
    );
    expectDisabledLook(screen.getByRole("button"), ["color", "border-color", "background"]);
    cleanup();

    render(
      createElement(IconButton, {
        icon: "trash",
        label: "Hapus gambar 1",
        variant: "outline",
        tone: "danger",
        "aria-disabled": true,
      }),
    );
    expectDisabledLook(screen.getByRole("button"), ["color", "border-color", "background"]);
  });
});
