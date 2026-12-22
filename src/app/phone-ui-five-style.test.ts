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
