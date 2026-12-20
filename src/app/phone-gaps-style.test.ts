import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

const ruleStartOf = (stylesheet: string, selector: string): number =>
  stylesheet.indexOf(`\n${selector} {`);

const findRuleBody = (stylesheet: string, selector: string): string | null => {
  const ruleStart = ruleStartOf(stylesheet, selector);
  if (ruleStart === -1) return null;
  const bodyStart = stylesheet.indexOf("{", ruleStart);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

const TOOLTIP_SHOWN = '.ui-icon-button[data-tooltip][data-tooltip-shown="true"]::after';
const TOOLTIP_OPEN_MENU = '.ui-icon-button[data-tooltip][aria-expanded="true"]::after';
const CURRENT_STAFF_LINK = '.admin-nav-links a[aria-current="page"]';

describe("the phone gap styles", () => {
  it("keeps a shown date on one line", () => {
    const body = findRuleBody(readStylesheet(), "time");

    expect(body, "globals.css has no rule for time").not.toBeNull();
    expect(body).toMatch(/white-space:\s*nowrap;/);
  });

  it("shows a touch tooltip and still hides it over an open menu", () => {
    const stylesheet = readStylesheet();

    const shownBody = findRuleBody(stylesheet, TOOLTIP_SHOWN);
    const openMenuBody = findRuleBody(stylesheet, TOOLTIP_OPEN_MENU);

    expect(shownBody, "globals.css has no rule for a touch tooltip").not.toBeNull();
    expect(shownBody).toMatch(/opacity:\s*1;/);
    expect(openMenuBody, "globals.css has no rule for an open menu tooltip").not.toBeNull();
    expect(openMenuBody).toMatch(/opacity:\s*0;/);
    expect(ruleStartOf(stylesheet, TOOLTIP_OPEN_MENU)).toBeGreaterThan(
      ruleStartOf(stylesheet, TOOLTIP_SHOWN),
    );
  });

  it("gives the current staff link a current look", () => {
    const body = findRuleBody(readStylesheet(), CURRENT_STAFF_LINK);

    expect(body, "globals.css has no rule for the current staff link").not.toBeNull();
    expect(body).toMatch(/[a-z-]+:\s*[^;]+;/);
  });
});
