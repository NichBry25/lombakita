import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const NOTICE_OUTLINE = '.feedback .ui-button[data-variant="outline"]';
const UNPRESSABLE_EXCLUDED = ':not(:disabled):not([aria-disabled="true"])';
const NOTICE_OUTLINE_HOVER = `${NOTICE_OUTLINE}:hover${UNPRESSABLE_EXCLUDED}`;
const NOTICE_OUTLINE_PRESSED = `${NOTICE_OUTLINE}:active${UNPRESSABLE_EXCLUDED}`;
const DRAFT_ACTIONS =
  ".lifecycle-card .page-card-head > .page-card-head-action:has(> a.ui-button + *)";
const PHONE_QUERY = "@media (max-width: 640px) {";
const INK_WASH = "background: color-mix(in srgb, currentcolor 8%, transparent)";

/** The declarations of every rule whose selector list holds exactly `selector`, inside `text`. */
const declarationsOf = (text: string, selector: string): string[] => {
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const holdingRules = rules.filter((rule) =>
    rule[1]!.split(",").some((part) => part.trim() === selector),
  );
  return holdingRules.map((rule) => rule[2]!);
};

/** The text of every block of the phone query, up to the line that closes it at column zero. */
const phoneBlocksOf = (stylesheet: string): string[] => {
  const openings = stylesheet.split(`\n${PHONE_QUERY}`).slice(1);
  return openings.map((opening) => opening.slice(0, opening.indexOf("\n}\n")));
};

describe("an outline button inside a notice", () => {
  it("takes the ink of the notice for its label and its edge", () => {
    const [declarations] = declarationsOf(CSS, NOTICE_OUTLINE);

    expect(declarations).toContain("color: inherit");
    expect(declarations).toContain("border-color: currentcolor");
  });

  it.each([
    ["hovered", NOTICE_OUTLINE_HOVER],
    ["pressed", NOTICE_OUTLINE_PRESSED],
  ])("keeps the ink of the notice when %s", (_state, selector) => {
    const [declarations] = declarationsOf(CSS, selector);

    expect(declarations).toContain(INK_WASH);
  });
});

describe("the actions of a draft with a labelled link", () => {
  it("take a row of their own below the phone width", () => {
    const [declarations] = phoneBlocksOf(CSS).flatMap((block) =>
      declarationsOf(block, DRAFT_ACTIONS),
    );

    expect(declarations).toContain("grid-column: 1 / -1");
    expect(declarations).toContain("grid-row: 2");
    expect(declarations).toContain("flex-wrap: wrap");
  });
});
