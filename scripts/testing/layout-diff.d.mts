/**
 * Types for layout-diff.mjs, so TypeScript tests can compare two element trees. The .mjs file stays
 * the implementation; this only describes its shape.
 */

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutNode {
  /**
   * An element's tag, "#text" for a text node, "::before" or "::after" for generated content,
   * "#control" for the content box of an input, a textarea or a select.
   */
  tag: string;
  id: string;
  classes: string[];
  /** The aria-label of the element, empty when it has none. */
  name: string;
  /** The element's own text nodes joined, trimmed, runs of white space made one space. */
  text: string;
  /** True when the computed position is absolute or fixed. */
  outOfFlow: boolean;
  box: LayoutBox;
  children: LayoutNode[];
}

export type AllowanceSize = "1440x900" | "390x844" | "both";

export interface Allowance {
  pages: RegExp;
  size: AllowanceSize;
  element: string;
  reason: string;
}

export interface Origin {
  kind: "moved" | "added" | "removed";
  place: string;
  before: LayoutBox | null;
  after: LayoutBox | null;
  followerCount: number;
  /** The largest x or y difference, as a positive number, among the matched elements that follow it. */
  maxFollowerShift: number;
  /** The largest width or height difference, as a positive number, among the matched elements that follow it. */
  maxFollowerResize: number;
  allowedBy: number | null;
}

export interface EntryComparison {
  origins: Origin[];
  changedCount: number;
  usedAllowances: number[];
}

export declare const LAYOUT_TOLERANCE_PX: 1;

/** Thrown by compareEntry for an allowance that would excuse the whole page. */
export declare class AllowanceRefusal extends Error {}

/**
 * `allowances` holds null where an entry of the file does not apply to this page and size. Throws an
 * AllowanceRefusal for a class or an id alone that the body of either tree carries, and a plain Error
 * when the rules end a chain at an element that did not change.
 */
export declare function compareEntry(
  before: LayoutNode,
  after: LayoutNode,
  allowances?: ReadonlyArray<{ element: string } | null>,
): EntryComparison;

export declare function parseAllowances(json: unknown): Allowance[];
