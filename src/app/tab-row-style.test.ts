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

const stylesheet = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

describe("the tab row style", () => {
  it("scrolls sideways at every width", () => {
    const tabList = findRuleBody(stylesheet, ".ui-tablist");

    expect(tabList, "globals.css has no rule for .ui-tablist").not.toBeNull();
    expect(tabList).toMatch(/overflow-x:\s*auto;/);
    expect(tabList).toMatch(/scrollbar-width:\s*none;/);
  });

  it("shrinks beside its buttons", () => {
    const row = findRuleBody(stylesheet, ".ui-tablist-row");
    const listInRow = findRuleBody(stylesheet, ".ui-tablist-row > .ui-tablist");
    const actions = findRuleBody(stylesheet, ".ui-tablist-actions");

    expect(row).toMatch(/min-width:\s*0;/);
    expect(listInRow).toMatch(/min-width:\s*0;/);
    expect(actions).toMatch(/flex:\s*none;/);
  });
});
