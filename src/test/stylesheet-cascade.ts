// Reads which declaration of globals.css wins for a rendered element: the rules whose selector
// matches the element, ordered by importance, specificity and then source order. Only the rules at
// the top of the stylesheet are read. Rules inside an at-rule (media queries, supports, keyframes)
// are skipped, and so is every selector that jsdom cannot evaluate, so a caller that needs a rule
// to be seen also asserts that it won for the element it describes.

import { readFileSync } from "node:fs";
import { join } from "node:path";

type Specificity = [number, number, number];

type Declaration = {
  selector: string;
  value: string;
  important: boolean;
  specificity: Specificity;
  order: number;
};

export type WinningDeclaration = Pick<Declaration, "selector" | "value">;

type ParsedRule = { selectors: string[]; declarations: Map<string, string> };

const stylesheet = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

const indexOfClosingBrace = (css: string, openIndex: number): number => {
  let depth = 0;
  for (let index = openIndex; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") depth -= 1;
    if (depth === 0) return index;
  }
  throw new Error("globals.css has an unclosed block");
};

const splitAtTopLevelCommas = (list: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    const character = list[index];
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(list.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
};

const parseDeclarations = (body: string): Map<string, string> => {
  const declarations = new Map<string, string>();
  for (const declaration of body.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
  }
  return declarations;
};

const parseTopLevelRules = (css: string): ParsedRule[] => {
  const rules: ParsedRule[] = [];
  let position = 0;
  while (position < css.length) {
    const nextBrace = css.indexOf("{", position);
    const nextSemicolon = css.indexOf(";", position);
    if (nextBrace === -1) break;
    if (nextSemicolon !== -1 && nextSemicolon < nextBrace) {
      position = nextSemicolon + 1;
      continue;
    }
    const prelude = css.slice(position, nextBrace).trim();
    const closing = indexOfClosingBrace(css, nextBrace);
    position = closing + 1;
    if (prelude.startsWith("@")) continue;
    const body = css.slice(nextBrace + 1, closing);
    rules.push({
      selectors: splitAtTopLevelCommas(prelude),
      declarations: parseDeclarations(body),
    });
  }
  return rules;
};

const indexOfClosingParenthesis = (text: string, openIndex: number): number => {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    if (text[index] === ")") depth -= 1;
    if (depth === 0) return index;
  }
  throw new Error(`unbalanced parenthesis in ${text}`);
};

const addSpecificity = (left: Specificity, right: Specificity): Specificity => [
  left[0] + right[0],
  left[1] + right[1],
  left[2] + right[2],
];

const compareSpecificity = (left: Specificity, right: Specificity): number =>
  left[0] - right[0] || left[1] - right[1] || left[2] - right[2];

const specificityOf = (selector: string): Specificity => {
  let rest = selector;
  let total: Specificity = [0, 0, 0];
  for (;;) {
    const functional = /:(where|not|is|has)\(/.exec(rest);
    if (!functional) break;
    const openIndex = functional.index + functional[0].length - 1;
    const closeIndex = indexOfClosingParenthesis(rest, openIndex);
    const inner = rest.slice(openIndex + 1, closeIndex);
    if (functional[1] !== "where") {
      const argumentSpecificities = splitAtTopLevelCommas(inner).map(specificityOf);
      const mostSpecific = argumentSpecificities.reduce(
        (best, current) => (compareSpecificity(current, best) > 0 ? current : best),
        [0, 0, 0] as Specificity,
      );
      total = addSpecificity(total, mostSpecific);
    }
    rest = rest.slice(0, functional.index) + rest.slice(closeIndex + 1);
  }
  const attributes = rest.match(/\[[^\]]*\]/g)?.length ?? 0;
  rest = rest.replace(/\[[^\]]*\]/g, "");
  const ids = rest.match(/#[\w-]+/g)?.length ?? 0;
  const pseudoElements = rest.match(/::[\w-]+/g)?.length ?? 0;
  rest = rest.replace(/::[\w-]+/g, "");
  const pseudoClasses = rest.match(/:[\w-]+(\([^)]*\))?/g)?.length ?? 0;
  rest = rest.replace(/:[\w-]+(\([^)]*\))?/g, "");
  const classes = rest.match(/\.[\w-]+/g)?.length ?? 0;
  rest = rest.replace(/\.[\w-]+|#[\w-]+/g, "");
  const types = rest.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g)?.length ?? 0;
  return addSpecificity(total, [ids, attributes + classes + pseudoClasses, types + pseudoElements]);
};

const matchesElement = (element: Element, selector: string): boolean => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};

const beats = (candidate: Declaration, current: Declaration): boolean => {
  if (candidate.important !== current.important) return candidate.important;
  const bySpecificity = compareSpecificity(candidate.specificity, current.specificity);
  if (bySpecificity !== 0) return bySpecificity > 0;
  return candidate.order > current.order;
};

const rules = parseTopLevelRules(withoutComments(stylesheet));

export const winningDeclaration = (
  element: Element,
  property: string,
): WinningDeclaration | null => {
  let winner: Declaration | null = null;
  for (const [order, rule] of rules.entries()) {
    const rawValue = rule.declarations.get(property);
    if (rawValue === undefined) continue;
    for (const selector of rule.selectors) {
      if (!matchesElement(element, selector)) continue;
      const candidate: Declaration = {
        selector,
        value: rawValue.replace(/!\s*important/, "").trim(),
        important: /!\s*important/.test(rawValue),
        specificity: specificityOf(selector),
        order,
      };
      if (winner === null || beats(candidate, winner)) winner = candidate;
    }
  }
  return winner === null ? null : { selector: winner.selector, value: winner.value };
};
