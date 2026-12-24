import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const OUTLINE_DANGER = '.ui-button[data-variant="outline"][data-tone="danger"]';
const PRIMARY_DANGER = '.ui-button[data-variant="primary"][data-tone="danger"]';
const DARK_PRIMARY_DANGER = `:where([data-theme="dark"]) ${PRIMARY_DANGER}`;
const ICON_OUTLINE_DANGER = '.ui-icon-button[data-variant="outline"][data-tone="danger"]';
const DANGER_LINK = '.ui-button[data-variant="link"].danger-link';
const DISBAND_LINK = ".form-action-bar .ui-button.team-disband-link";
const ERROR_COLOUR_RULE_OF = (link: string): string =>
  [`${link}:not(:disabled):not([aria-disabled="true"])`, `${link}[data-loading="true"]`].join(
    ",\n",
  );
const DANGER_LINK_RULE = ERROR_COLOUR_RULE_OF(DANGER_LINK);
const DISBAND_LINK_RULE = ERROR_COLOUR_RULE_OF(DISBAND_LINK);
const BUTTON_DISABLED = '.ui-button:disabled:not([data-loading="true"]),';
const ICON_BUTTON_DISABLED =
  '.ui-icon-button:disabled:not([data-loading="true"]),\n.ui-icon-button[aria-disabled="true"]:not([data-loading="true"])';

type ButtonState = { disabled: boolean; ariaDisabled: boolean; loading: boolean };

const STATE_OF_TOKEN: Record<string, (state: ButtonState) => boolean> = {
  ":disabled": (state) => state.disabled,
  '[aria-disabled="true"]': (state) => state.ariaDisabled,
  '[data-loading="true"]': (state) => state.loading,
};

/** Whether `selector` matches a button in `state`, reading only the three state tokens above. */
const selectorMatchesState = (selector: string, state: ButtonState): boolean => {
  const negated = [...selector.matchAll(/:not\(([^)]+)\)/g)].map((match) => match[1]!);
  const required = selector.replace(/:not\([^)]+\)/g, "");
  return Object.entries(STATE_OF_TOKEN).every(([token, isSet]) => {
    if (negated.includes(token)) return !isSet(state);
    if (required.includes(token)) return isSet(state);
    return true;
  });
};

const anySelectorMatches = (selectors: string[], state: ButtonState): boolean =>
  selectors.some((selector) => selectorMatchesState(selector, state));

const CSS_WITHOUT_COMMENTS = CSS.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every selector of the stylesheet that starts with `prefix` and sets `color` to `colourToken`. */
const selectorsColouredWith = (prefix: string, colourToken: string): string[] => {
  const colourDeclaration = new RegExp(`(?:^|[\\s;])color:\\s*var\\(${colourToken}\\)`);
  const selectors: string[] = [];
  for (const rule of CSS_WITHOUT_COMMENTS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!colourDeclaration.test(rule[2]!)) continue;
    const startingWithPrefix = rule[1]!
      .split(",")
      .map((selector) => selector.trim())
      .filter((selector) => selector.startsWith(prefix));
    selectors.push(...startingWithPrefix);
  }
  return selectors;
};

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
    const declarations = declarationsOf(DANGER_LINK_RULE);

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
    expect(declarationsOf(DANGER_LINK_RULE)).toContain("color: var(--color-error-text)");
    expect(declarationsOf(DISBAND_LINK_RULE)).toContain("color: var(--color-error-text)");
    expect(declarationsOf(DANGER_LINK)).toBeNull();
    expect(declarationsOf(DISBAND_LINK)).not.toContain("color:");
  });

  describe.each([
    ["a red link", DANGER_LINK],
    ["the team disband link", DISBAND_LINK],
  ])("%s", (_name, link) => {
    const errorSelectors = selectorsColouredWith(link, "--color-error-text");
    const disabledSelectors = selectorsColouredWith(".ui-button", "--color-disabled-text");
    const isRed = (state: ButtonState) => anySelectorMatches(errorSelectors, state);
    const isGrey = (state: ButtonState) => anySelectorMatches(disabledSelectors, state);

    it("keeps the error colour while it is enabled", () => {
      const enabled = { disabled: false, ariaDisabled: false, loading: false };

      expect(isRed(enabled)).toBe(true);
      expect(isGrey(enabled)).toBe(false);
    });

    it("keeps the error colour while it loads, whether the button reports it by disabled or by aria-disabled", () => {
      const loadingByDisabled = { disabled: true, ariaDisabled: false, loading: true };
      const loadingByAria = { disabled: false, ariaDisabled: true, loading: true };

      for (const state of [loadingByDisabled, loadingByAria]) {
        expect(isRed(state), JSON.stringify(state)).toBe(true);
        expect(isGrey(state), JSON.stringify(state)).toBe(false);
      }
    });

    it("takes the disabled colour while it is disabled and does not load", () => {
      const disabled = { disabled: true, ariaDisabled: false, loading: false };
      const disabledByAria = { disabled: false, ariaDisabled: true, loading: false };

      for (const state of [disabled, disabledByAria]) {
        expect(isRed(state), JSON.stringify(state)).toBe(false);
        expect(isGrey(state), JSON.stringify(state)).toBe(true);
      }
    });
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
