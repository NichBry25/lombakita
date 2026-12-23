import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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
    const declarations = declarationsOf('.ui-button[data-variant="link"].danger-link');

    expect(declarations).toContain("color: var(--color-error-text)");
  });
});
