import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

// The body of the one rule whose selector starts a line at the given indent, 2 inside a media query. Two matches would make the assertion ambiguous, so that fails too.
const findRuleBody = (stylesheet: string, selector: string, indent = 0): string => {
  const pattern = new RegExp(`\\n${" ".repeat(indent)}${escapeForRegExp(selector)} \\{`, "g");
  const starts = [...stylesheet.matchAll(pattern)];
  expect(starts, `globals.css must hold exactly one rule for ${selector}`).toHaveLength(1);
  const bodyStart = stylesheet.indexOf("{", starts[0]?.index);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("the organiser pages on a phone", () => {
  it("keeps the link inside a notice inside the screen on a phone", () => {
    const body = findRuleBody(readStylesheet(), '.feedback .ui-button[data-variant="link"]');

    expect(body).toMatch(/max-inline-size:\s*100%;/);
    expect(body).toMatch(/white-space:\s*normal;/);
    expect(body).toMatch(/min-height:\s*var\(--touch-target\);/);
  });

  it("gives the column filter button a 44px tap area on a phone", () => {
    const body = findRuleBody(readStylesheet(), ".column-filter .ui-icon-button::before");

    expect(body).toMatch(/inline-size:\s*var\(--touch-target\);/);
    expect(body).toMatch(/block-size:\s*var\(--touch-target\);/);
    expect(body).toMatch(/position:\s*absolute;/);
  });

  it("gives the contact links of the institution page a 44px tap area on a phone", () => {
    const body = findRuleBody(readStylesheet(), ".contact-card-rows a");

    expect(body).toMatch(/min-block-size:\s*var\(--touch-target\);/);
    expect(body).toMatch(/display:\s*inline-flex;/);
  });

  it("gives the step numbers of the competition editor a 44px tap area on a phone", () => {
    const body = findRuleBody(
      readStylesheet(),
      '.competition-edit-nav[data-kind="steps"] .competition-edit-nav-step',
      2,
    );

    expect(body).toMatch(/min-block-size:\s*var\(--touch-target\);/);
    expect(body).toMatch(/min-inline-size:\s*var\(--touch-target\);/);
  });

  it("gives the card title link a tap area over the whole card on a phone", () => {
    const stylesheet = readStylesheet();

    const layerBody = findRuleBody(stylesheet, ".saved-card .record-row-title::after");
    const otherControlsBody = findRuleBody(
      stylesheet,
      ".saved-card :is(a, button):not(.record-row-title)",
    );

    expect(layerBody).toMatch(/position:\s*absolute;/);
    expect(layerBody).toMatch(/inset:\s*0;/);
    expect(otherControlsBody).toMatch(/z-index:\s*var\(--z-content\);/);
  });

  it("keeps wrapped topic chips a 44px press area apart on a phone", () => {
    const body = findRuleBody(readStylesheet(), ".topic-picker-entry", 2);

    expect(body).toContain("row-gap: calc(var(--touch-target) - var(--pill-height))");
  });
});
