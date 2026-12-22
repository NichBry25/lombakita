import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesheet = fs
  .readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ruleBodyOf = (selector: string): string => {
  const pattern = new RegExp(`(?:^|\\})\\s*${escapeForRegExp(selector)}\\s*\\{([^}]*)\\}`);
  const match = stylesheet.match(pattern);
  expect(match, `no rule for ${selector}`).not.toBeNull();
  return (match?.[1] ?? "").replace(/\s+/g, " ").trim();
};

describe("the one document row shape", () => {
  it(".file-row-name keeps the file name on one line", () => {
    const body = ruleBodyOf(".file-row-name");
    expect(body).toContain("white-space: nowrap");
    expect(body).not.toContain("overflow-wrap");
  });

  it(".file-row-name scrolls a long name sideways without a visible scrollbar", () => {
    expect(ruleBodyOf(".file-row-name")).toContain("overflow-x: auto");
    expect(ruleBodyOf(".file-row-name")).toContain("scrollbar-width: none");
    expect(ruleBodyOf(".file-row-name::-webkit-scrollbar")).toContain("display: none");
  });

  it(".file-row is the tile beside one text column", () => {
    const body = ruleBodyOf(".file-row");
    expect(body).toContain("grid-template-columns: auto minmax(0, 1fr)");
    expect(body).toContain("align-items: center");
  });

  it(".file-row-text stacks the name line and the actions line", () => {
    expect(ruleBodyOf(".file-row-text")).toContain("display: grid");
  });

  it(".file-row-actions is the second line that holds the view action, the download and the meta", () => {
    const body = ruleBodyOf(".file-row-actions");
    expect(body).toContain("display: flex");
    expect(body).toContain("flex-wrap: wrap");
  });

  it(".file-row > .file-row-tile is a square as tall as the two lines and the gap", () => {
    const body = ruleBodyOf(".file-row > .file-row-tile");
    expect(body).toContain(
      "calc( var(--file-row-name-height) + var(--space-1) + var(--file-row-actions-height) )",
    );
    expect(body).toContain("width: var(--file-row-tile-size)");
    expect(body).toContain("height: var(--file-row-tile-size)");
  });

  it(".file-row:has(.file-row-actions .ui-icon-button) grows the second line for a 36px icon action", () => {
    const body = ruleBodyOf(".file-row:has(.file-row-actions .ui-icon-button)");
    expect(body).toContain("--file-row-actions-height: var(--space-9)");
  });

  it(".file-row-actions link buttons are drawn at text height", () => {
    const body = ruleBodyOf('.file-row-actions .ui-button[data-variant="link"]');
    expect(body).toContain("min-height: auto");
    expect(body).toContain("position: relative");
  });

  it(".file-row-actions link buttons keep a 44px invisible press band", () => {
    const body = ruleBodyOf('.file-row-actions .ui-button[data-variant="link"]::after');
    expect(body).toContain("block-size: var(--touch-target)");
  });

  it(".file-row-actions icon buttons are drawn at 36px with a 16px glyph", () => {
    const body = ruleBodyOf(".file-row-actions .ui-icon-button");
    expect(body).toContain("--icon-button-box: var(--space-9)");
    expect(body).toContain("--icon-button-glyph: var(--space-4)");
  });

  it(".file-row-actions icon buttons keep a 44px invisible press band", () => {
    const body = ruleBodyOf(".file-row-actions .ui-icon-button::before");
    expect(body).toContain("inline-size: var(--touch-target)");
    expect(body).toContain("block-size: var(--touch-target)");
  });
});

describe("the document row on a phone", () => {
  const phoneBlock = stylesheet.slice(stylesheet.lastIndexOf("@media (max-width: 640px) {"));

  const phoneRuleBodyOf = (selector: string): string => {
    const pattern = new RegExp(`${escapeForRegExp(selector)}\\s*\\{([^}]*)\\}`);
    const match = phoneBlock.match(pattern);
    expect(match, `no phone rule for ${selector}`).not.toBeNull();
    return (match?.[1] ?? "").replace(/\s+/g, " ").trim();
  };

  it(".file-row > .file-row-tile sits at the top so the meta line does not lengthen it", () => {
    expect(phoneRuleBodyOf(".file-row > .file-row-tile")).toContain("align-self: start");
  });

  it(".file-row-actions > .record-meta takes its own line under the actions", () => {
    expect(phoneRuleBodyOf(".file-row-actions > .record-meta")).toContain("flex-basis: 100%");
  });

  it(".file-row-actions keeps var(--space-1) between the actions line and the meta line", () => {
    expect(phoneRuleBodyOf(".file-row-actions")).toContain("row-gap: var(--space-1)");
  });

  it(".pf-resume-row has two columns so the resume actions can take the line below", () => {
    expect(phoneRuleBodyOf(".pf-resume-row")).toContain(
      "grid-template-columns: auto minmax(0, 1fr)",
    );
  });

  it(".pf-resume-row > .pf-resume-actions sits below the view action's 44px band with var(--space-2) between", () => {
    const body = phoneRuleBodyOf(".pf-resume-row > .pf-resume-actions");
    expect(body).toContain("grid-column: 1 / -1");
    expect(body).toContain(
      "calc( (var(--touch-target) - var(--file-row-actions-height)) / 2 + var(--space-2) )",
    );
  });
});
