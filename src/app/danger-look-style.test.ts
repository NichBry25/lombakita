import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const OUTLINE_DANGER = '.ui-button[data-variant="outline"][data-tone="danger"]';
const PRIMARY_DANGER = '.ui-button[data-variant="primary"][data-tone="danger"]';
const DARK_PRIMARY_DANGER = `:where([data-theme="dark"]) ${PRIMARY_DANGER}`;
const ICON_OUTLINE_DANGER = '.ui-icon-button[data-variant="outline"][data-tone="danger"]';
const DANGER_LINK_WHILE_ENABLED =
  '.ui-button[data-variant="link"].danger-link:not(:disabled):not([aria-disabled="true"])';
const DISBAND_LINK_WHILE_ENABLED =
  '.form-action-bar .ui-button.team-disband-link:not(:disabled):not([aria-disabled="true"])';
const BUTTON_DISABLED = '.ui-button:disabled:not([data-loading="true"]),';
const ICON_BUTTON_DISABLED =
  '.ui-icon-button:disabled:not([data-loading="true"]),\n.ui-icon-button[aria-disabled="true"]:not([data-loading="true"])';

/** Where the rule that starts with `selector` begins in the stylesheet, or -1. */
const positionOfRule = (selector: string): number => CSS.indexOf(`\n${selector}`);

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
    const declarations = declarationsOf(DARK_PRIMARY_DANGER);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("color: var(--color-error-surface)");
  });

  it("changes no size, padding, border width or shadow in either look", () => {
    const sizeProperties =
      /(?:^|[\s;])(?:width|height|min-height|padding[a-z-]*|border-width|box-shadow|font-size|margin[a-z-]*|gap)\s*:/;
    const looks = [
      declarationsOf(OUTLINE_DANGER),
      declarationsOf(PRIMARY_DANGER),
      declarationsOf(DARK_PRIMARY_DANGER),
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
    const declarations = declarationsOf(DANGER_LINK_WHILE_ENABLED);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("color: var(--color-error-text)");
  });

  it("colours an icon-only control that opens a destructive dialog like the outline button", () => {
    const declarations = declarationsOf(ICON_OUTLINE_DANGER);

    expect(declarations).not.toBeNull();
    expect(declarations).toContain("color: var(--color-error-text)");
    expect(declarations).toContain("border-color: var(--color-error-border)");
  });
});

describe("a disabled danger control", () => {
  it("leaves a disabled red link out of the rules that colour it", () => {
    expect(declarationsOf(DANGER_LINK_WHILE_ENABLED)).toContain("color: var(--color-error-text)");
    expect(declarationsOf(DISBAND_LINK_WHILE_ENABLED)).toContain("color: var(--color-error-text)");
    expect(declarationsOf('.ui-button[data-variant="link"].danger-link')).toBeNull();
    expect(declarationsOf(".form-action-bar .ui-button.team-disband-link")).not.toContain("color:");
  });

  it("draws the disabled button after its danger looks, so the disabled colours win", () => {
    const disabledAt = positionOfRule(BUTTON_DISABLED);

    expect(disabledAt).toBeGreaterThan(-1);
    for (const danger of [OUTLINE_DANGER, PRIMARY_DANGER, DARK_PRIMARY_DANGER]) {
      expect(positionOfRule(danger), danger).toBeGreaterThan(-1);
      expect(positionOfRule(danger), danger).toBeLessThan(disabledAt);
    }
  });

  it("draws the disabled icon button after its danger look, also when it reports it by aria-disabled", () => {
    const disabledAt = positionOfRule(ICON_BUTTON_DISABLED);

    expect(disabledAt).toBeGreaterThan(-1);
    expect(positionOfRule(ICON_OUTLINE_DANGER)).toBeGreaterThan(-1);
    expect(positionOfRule(ICON_OUTLINE_DANGER)).toBeLessThan(disabledAt);
  });

  it("gives the disabled look of both controls the disabled colours", () => {
    const iconBody = CSS.slice(CSS.indexOf(ICON_BUTTON_DISABLED)).split("}")[0];
    const buttonBody = CSS.slice(CSS.indexOf(BUTTON_DISABLED)).split("}")[0];

    for (const body of [iconBody, buttonBody]) {
      expect(body).toContain("border-color: var(--color-disabled-border)");
      expect(body).toContain("background: var(--color-disabled-surface)");
      expect(body).toContain("color: var(--color-disabled-text)");
    }
  });
});
