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
});
