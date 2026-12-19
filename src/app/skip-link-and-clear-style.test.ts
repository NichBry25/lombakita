import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const findRuleBody = (stylesheet: string, selector: string): string | null => {
  const ruleStart = stylesheet.indexOf(`\n${selector} {`);
  if (ruleStart === -1) return null;
  const bodyStart = stylesheet.indexOf("{", ruleStart);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

describe("the skip link and the clear button styles", () => {
  it("hides the skip link until it is focused", () => {
    const stylesheet = readStylesheet();

    const restingBody = findRuleBody(stylesheet, ".skip-link");
    const focusedBody = findRuleBody(stylesheet, ".skip-link:focus");

    expect(restingBody, "globals.css has no rule for .skip-link").not.toBeNull();
    expect(restingBody).toMatch(/opacity:\s*0;/);
    expect(restingBody).not.toMatch(/visibility:\s*hidden/);
    expect(restingBody).not.toMatch(/display:\s*none/);
    expect(focusedBody, "globals.css has no rule for .skip-link:focus").not.toBeNull();
    expect(focusedBody).toMatch(/opacity:\s*1;/);
  });

  it("places the clear button inside the field at its end", () => {
    const stylesheet = readStylesheet();

    const wrapBody = findRuleBody(stylesheet, ".form-input-clear-wrap");
    const buttonBody = findRuleBody(stylesheet, ".form-input-clear-wrap .form-input-clear");

    expect(wrapBody, "globals.css has no rule for .form-input-clear-wrap").not.toBeNull();
    expect(wrapBody).toMatch(/position:\s*relative;/);
    expect(buttonBody, "globals.css has no rule for the clear button").not.toBeNull();
    expect(buttonBody).toMatch(/position:\s*absolute;/);
  });

  it("reserves the end padding only while the clear button shows", () => {
    const stylesheet = readStylesheet();

    const shownBody = findRuleBody(
      stylesheet,
      '.form-input-clear-wrap[data-clear-shown="true"] .form-input-clear-input',
    );
    const alwaysBody = findRuleBody(stylesheet, ".form-input-clear-wrap .form-input-clear-input");

    expect(
      shownBody,
      "globals.css has no rule for the padding while the button shows",
    ).not.toBeNull();
    expect(shownBody).toContain("padding-inline-end: calc(var(--touch-target) + var(--space-2))");
    expect(alwaysBody).toBeNull();
  });

  it("gives the time column room for the clear button", () => {
    const tokens = fs.readFileSync(path.join(process.cwd(), "src/styles/brand-tokens.css"), "utf8");

    expect(tokens).toContain("--edit-time-width: 10rem;");
  });

  it("stacks a cabang schedule line when the cabang rows are narrow", () => {
    const stylesheet = readStylesheet();

    const phoneRuleStart = stylesheet.indexOf("\n  .cabang-schedule-line {");
    const phoneMediaStart = stylesheet.lastIndexOf(
      "@container (max-width: 44rem) {",
      phoneRuleStart,
    );
    const fromPhoneMedia = stylesheet.slice(phoneMediaStart);
    const phoneMediaEnd = fromPhoneMedia.indexOf("\n}\n");
    const phoneMedia = fromPhoneMedia.slice(0, phoneMediaEnd);
    const lineBody = findRuleBody(phoneMedia, "  .cabang-schedule-line");
    const rowBody = findRuleBody(phoneMedia, "  .cabang-row");
    const rowsBody = findRuleBody(stylesheet, ".cabang-rows");

    const smallPhoneRuleStart = stylesheet.indexOf("\n  .location-select {");
    const smallPhoneMediaStart = stylesheet.lastIndexOf(
      "@media (max-width: 640px) {",
      smallPhoneRuleStart,
    );
    const fromSmallPhoneMedia = stylesheet.slice(smallPhoneMediaStart);
    const smallPhoneMediaEnd = fromSmallPhoneMedia.indexOf("\n}\n");
    const smallPhoneMedia = fromSmallPhoneMedia.slice(0, smallPhoneMediaEnd);

    const baseRuleStart = stylesheet.indexOf("\n.cabang-schedule-line {");

    expect(phoneRuleStart, "globals.css has no indented .cabang-schedule-line rule").not.toBe(-1);
    expect(phoneMediaStart, "the narrow rule sits in no container block").not.toBe(-1);
    expect(rowsBody, "globals.css has no rule for .cabang-rows").not.toBeNull();
    expect(rowsBody).toContain("container-type: inline-size;");
    expect(stylesheet).not.toContain("@media (max-width: 767px)");
    expect(lineBody, "the container block has no rule for .cabang-schedule-line").not.toBeNull();
    expect(lineBody).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(lineBody).not.toContain("var(--edit-time-width)");
    expect(rowBody, "the container block has no rule for .cabang-row").not.toBeNull();
    expect(rowBody).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(smallPhoneMediaStart, "globals.css has no small phone media block").not.toBe(-1);
    expect(smallPhoneMedia).not.toContain(".cabang-");
    expect(baseRuleStart, "globals.css has no base .cabang-schedule-line rule").not.toBe(-1);
    expect(phoneMediaStart).toBeGreaterThan(baseRuleStart);
  });

  it("ends the tooltip of the clear button at the field edge", () => {
    const stylesheet = readStylesheet();

    const restingBody = findRuleBody(
      stylesheet,
      ".form-input-clear-wrap .ui-icon-button[data-tooltip]::after",
    );
    const hoverBody = findRuleBody(
      stylesheet,
      ".form-input-clear-wrap .ui-icon-button[data-tooltip]:focus-visible::after",
    );

    expect(restingBody, "globals.css has no tooltip rule for the clear button").not.toBeNull();
    expect(restingBody).toContain("inset-inline-end: 0;");
    expect(hoverBody, "globals.css has no hover rule for the clear button tooltip").not.toBeNull();
    expect(hoverBody).toContain("transform: translateX(0) scale(1);");
  });
});
