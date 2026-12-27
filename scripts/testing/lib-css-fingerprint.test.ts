import { describe, expect, it } from "vitest";
import {
  BROWSER_DROPPED_PSEUDO_PREFIXES,
  THEME_INLINE_TOKENS_NOT_SERVED,
  UNREADABLE_VALUE,
  canonicalSelector,
  compareDeclarations,
  readStylesheetSources,
  sourceTokens,
  type DeclarationRow,
} from "./lib-css-fingerprint.mjs";

const isDroppedByAuditBrowser = (selector: string): boolean =>
  BROWSER_DROPPED_PSEUDO_PREFIXES.some((prefix) => canonicalSelector(selector).includes(prefix));

const declared = (
  property: string,
  value: string,
  rest: Partial<DeclarationRow> = {},
): DeclarationRow => ({ chain: [], selector: ".a", property, value, ...rest });

const differencesBetween = (diskRows: DeclarationRow[], servedRows: DeclarationRow[]) =>
  compareDeclarations({ diskRows, servedRows }).differences;

const differencesOfValues = (property: string, disk: string, served: string) =>
  differencesBetween([declared(property, disk)], [declared(property, served)]);

const difference = (property: string, disk: string | null, served: string | null) => ({
  chain: [],
  selector: ".a",
  property,
  disk,
  served,
});

describe("canonicalSelector", () => {
  it("reads odd and even the way Chromium serialises them", () => {
    expect(canonicalSelector(".a:nth-child(odd)")).toBe(canonicalSelector(".a:nth-child(2n+1)"));
    expect(canonicalSelector(".a:nth-of-type(even)")).toBe(canonicalSelector(".a:nth-of-type(2n)"));
    expect(canonicalSelector(".form-grid > .form-field:last-child:nth-child(odd)::after")).toBe(
      canonicalSelector(".form-grid > .form-field:last-child:nth-child(2n+1)::after"),
    );
  });
});

describe("BROWSER_DROPPED_PSEUDO_PREFIXES", () => {
  it("matches a Firefox-only pseudo-element and not a WebKit one", () => {
    expect(isDroppedByAuditBrowser(".slider-input:-moz-range-thumb")).toBe(true);
    expect(isDroppedByAuditBrowser(".slider-input:-webkit-slider-thumb")).toBe(false);
  });
});

describe("sourceTokens", () => {
  it("reads a token only from a theme root block", () => {
    const text = [
      '[data-theme="dark"] { --a: 1px; }',
      '[data-theme="dark"] .x { --b: 2px; }',
      ':root, [data-theme="light"] { --c: 3px; }',
    ].join("\n");

    const tokens = sourceTokens([{ path: "hand-built.css", text }]);

    expect([...tokens.dark.keys()]).toEqual(["--a"]);
    expect([...tokens.light.keys()]).toEqual(["--c"]);
  });

  it("reads the real stylesheets without taking a component token as a root token", () => {
    const tokens = sourceTokens(readStylesheetSources());

    expect(tokens.light.size).toBe(416);
    expect(tokens.dark.size).toBe(112);
    expect(tokens.dark.has("--table-head-fill")).toBe(false);
  });
});

describe("compareDeclarations", () => {
  it("compares the last value of a property", () => {
    const disk = [declared("color", "red"), declared("color", "blue")];

    expect(differencesBetween(disk, [declared("color", "blue")])).toEqual([]);
    expect(differencesBetween(disk, [declared("color", "red")])).toEqual([
      difference("color", "blue", "red"),
    ]);
  });

  it("counts a supported @supports block as absent", () => {
    const block = "@supports (display: grid)";

    const result = compareDeclarations({
      diskRows: [declared("color", "red"), declared("color", "blue", { chain: [block] })],
      servedRows: [declared("color", "blue")],
      supportedBlocks: [block],
    });

    expect(result.differences).toEqual([]);
  });

  it("compares a longhand that reads empty because of var() by its shorthand", () => {
    const fromShorthand = (shorthandValue: string) =>
      declared("padding-top", "", { shorthandValue });

    expect(differencesBetween([fromShorthand("var(--a)")], [fromShorthand("var(--a)")])).toEqual(
      [],
    );
    expect(differencesBetween([fromShorthand("var(--a)")], [fromShorthand("var(--b)")])).toEqual([
      difference("padding-top", "var(--a)", "var(--b)"),
    ]);
  });

  it("reports a value that the browser will not show, also when both sides read the same", () => {
    for (const marker of [UNREADABLE_VALUE, `${UNREADABLE_VALUE} !important`]) {
      const rows = [declared("padding-top", "", { shorthandValue: marker })];

      expect(differencesBetween(rows, rows)).toEqual([difference("padding-top", marker, marker)]);
    }
  });

  it("splits a selector that is one :is() list and no other selector", () => {
    const disk = [declared("color", "red"), declared("color", "red", { selector: ".b" })];
    const served = (selector: string) => [declared("color", "red", { selector })];

    expect(differencesBetween(disk, served(":is(.a, .b)"))).toEqual([]);
    expect(differencesBetween(disk, served(":is(.a, .b):not(.c)"))).toEqual([
      difference("color", "red", null),
      { ...difference("color", "red", null), selector: ".b" },
    ]);
  });

  it("passes over a served property of the compiler and no other served property", () => {
    const disk = [declared("color", "red")];
    const served = [
      declared("color", "red"),
      declared("--lightningcss-light", "initial"),
      declared("height", "1px"),
    ];

    expect(differencesBetween(disk, served)).toEqual([difference("height", null, "1px")]);
  });

  it("reports a declaration that is deleted on disk and still served", () => {
    const disk = [declared("color", "red")];
    const served = [declared("color", "red"), declared("height", "1px")];

    expect(differencesBetween(disk, served)).toEqual([difference("height", null, "1px")]);
  });

  it("refuses a listed rewrite that no longer differs", () => {
    const stillDiffers = { chain: [], selector: ".a", property: "color", reason: "test entry" };
    const unneeded = { chain: [], selector: ".a", property: "height", reason: "test entry" };

    const result = compareDeclarations({
      diskRows: [declared("color", "red"), declared("height", "1px")],
      servedRows: [declared("color", "blue"), declared("height", "1px")],
      rewrites: [stillDiffers, unneeded],
    });

    expect(result).toEqual({ differences: [], unneededRewrites: [unneeded] });
  });
});

describe("EQUAL_VALUE_FORMS", () => {
  it.each([
    ["transform", "translateX(4px)", "translate(4px)"],
    ["filter", "invert(1)", "invert()"],
    ["backdrop-filter", "invert(1)", "invert()"],
    ["max-width", "calc(33.3333cqi)", "33.3333cqi"],
    ["background-position-x", "left", "0px"],
    ["background-position-x", "initial", "0%"],
    ["background-position-x", "center", "50%"],
    ["background-position-y", "top", "0px"],
    ["background-position-y", "initial", "0%"],
    ["background-position-y", "center", "50%"],
    ["background-color", "transparent", "initial"],
    ["background-color", "rgba(0, 0, 0, 0)", "initial"],
    ["background-image", "none", "initial"],
    ["list-style-type", "disc", "initial"],
    ["list-style-position", "initial", "outside"],
    ["transform", "translateX(4px) !important", "translate(4px) !important"],
  ])("reads %s: %s and %s as one value", (property, disk, served) => {
    expect(differencesOfValues(property, disk, served)).toEqual([]);
  });

  it.each([
    ["transform", "translateX(4px)", "translate(5px)"],
    ["transform", "translateX(4px)", "translate(4px, 2px)"],
    ["filter", "invert(1)", "invert(0.5)"],
    ["backdrop-filter", "invert()", "invert(0.5)"],
    ["max-width", "calc(1px + 2px)", "1px"],
    ["background-position-x", "left", "right"],
    ["background-position-x", "top", "0px"],
    ["background-position-y", "top", "bottom"],
    ["background-position-y", "left", "0px"],
    ["background-color", "rgb(255, 0, 0)", "initial"],
    ["background-image", 'url("a.png")', "initial"],
    ["list-style-type", "circle", "initial"],
    ["list-style-position", "inside", "initial"],
    ["background-color", "transparent !important", "initial"],
  ])("reads %s: %s and %s as a difference", (property, disk, served) => {
    expect(differencesOfValues(property, disk, served)).toEqual([
      difference(property, disk, served),
    ]);
  });

  it("does not count a pair of the table on a property the entry does not name", () => {
    expect(differencesOfValues("border-top-color", "transparent", "initial")).toEqual([
      difference("border-top-color", "transparent", "initial"),
    ]);
  });
});

describe("THEME_INLINE_TOKENS_NOT_SERVED", () => {
  it("names the tokens of the inline theme block, which the token comparison does not ask for", () => {
    const sources = readStylesheetSources();
    const css = sources.map(({ text }) => text).join("\n");
    const block = /@theme inline \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const names = [...block.matchAll(/(--[-a-z0-9]+)\s*:/g)].map((match) => match[1] ?? "");
    const rootTokens = sourceTokens(sources);

    expect(names).toEqual(THEME_INLINE_TOKENS_NOT_SERVED);
    expect(names.filter((name) => rootTokens.light.has(name))).toEqual([]);
  });
});
