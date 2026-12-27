/*
 * Stylesheet freshness preflight.
 *
 * THE FAILURE THIS EXISTS TO CLOSE. A server can hand the browser CSS compiled before the stylesheet
 * on disk was last edited. Every measurement taken then describes a stylesheet that no longer exists,
 * and the audits report it as fact. A false failure and a false CLEAN are the same defect here: the
 * number is not about the code under test.
 *
 * The instrument is derived FROM THE SOURCES ON DISK and looked for in what the browser actually
 * loaded. Three layers, because they fail independently:
 *
 *   BUILD FRESHNESS  no stylesheet source may be newer than the newest compiled CSS chunk.
 *   SERVED WITNESSES every selector in the sources must appear in the CSS the page loaded, and
 *                    every design token must resolve, in the browser, to the value on disk.
 *   DECLARATIONS     for each selector under its chain of at-rules, the last value of each property
 *                    on disk must equal the served one. Both sides are parsed by the browser, the
 *                    disk side as a constructed stylesheet. An `@supports` block that the browser
 *                    supports counts as if it were not there. A declaration that is served and not
 *                    on disk is a difference too, for a selector that stands on disk under the same
 *                    chain. A value that the browser will not show is a difference. What the
 *                    production build writes differently is listed as data: EQUAL_VALUE_FORMS by
 *                    value, COMPILER_REWRITES by declaration.
 *
 * WHAT THIS CANNOT SEE:
 *   - any declaration when the page is served by the dev server, whose compiler rewrites other
 *     declarations than the production build does. Selectors and tokens are still compared.
 *   - the tokens of the `@theme inline` block, which are not served. THEME_INLINE_TOKENS_NOT_SERVED
 *     names them.
 *   - what the browser drops while parsing either side: a vendor property or selector it does not
 *     know, and an invalid declaration.
 *   - a rule that has no selector, such as `@font-face` or `@property`.
 *   - a rule deleted on disk and still served, while its selector stands elsewhere on disk.
 *   - a changed order of declarations that leaves the last value of each property as it was, between
 *     a shorthand and its longhand or between two selectors.
 *   - an edit of a declaration that COMPILER_REWRITES lists. The build freshness layer covers it,
 *     as long as the timestamps are honest.
 *   - an edit between two forms of one entry of EQUAL_VALUE_FORMS.
 *   - a selector list that the compiler merged into one `:is()`, whose specificity can differ from
 *     that of the list on disk.
 */
import { readFileSync, statSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Exit code meaning "refused to measure": distinct from 1 (findings) and 2 (crash). */
export const STALE_STYLESHEET_EXIT = 3;

export class StaleStylesheetError extends Error {
  constructor(message) {
    super(message);
    this.name = "StaleStylesheetError";
  }
}

// Plain node gives a `file:` URL. Vite gives a bare path prefixed with `/@fs`, which a test imports.
const moduleDirectory = import.meta.url.startsWith("file:")
  ? dirname(fileURLToPath(import.meta.url))
  : dirname(import.meta.url.replace(/^\/@fs/, "").split("?")[0]);

const REPO_ROOT = resolve(moduleDirectory, "../..");

/** Every stylesheet the app compiles from. Explicit, so an added file is a deliberate edit here. */
export const STYLESHEET_SOURCES = ["src/app/globals.css", "src/styles/brand-tokens.css"].map((p) =>
  join(REPO_ROOT, p),
);

/** A `calc()` around one number with its unit, the number captured with its unit. */
const CALC_OF_ONE_VALUE = /\bcalc\(([-+]?\d*\.?\d+(?:[a-z]+|%))\)/g;

/** Reads a value that stands in a group as the first value of that group. */
const firstOfItsGroup =
  (...groups) =>
  (value) =>
    groups.find((group) => group.includes(value))?.[0] ?? value;

/**
 * Value forms that the production build writes for the same value. An entry counts for the
 * properties it names and for no other.
 */
export const EQUAL_VALUE_FORMS = [
  {
    properties: ["transform"],
    toSharedForm: (value) => value.replace(/\btranslateX\(/g, "translate("),
  },
  {
    properties: ["filter", "backdrop-filter"],
    toSharedForm: (value) => value.replace(/\binvert\(\)/g, "invert(1)"),
  },
  {
    properties: ["max-width"],
    toSharedForm: (value) => value.replace(CALC_OF_ONE_VALUE, "$1"),
  },
  {
    properties: ["background-position-x"],
    toSharedForm: firstOfItsGroup(["0px", "0%", "left", "initial"], ["50%", "center"]),
  },
  {
    properties: ["background-position-y"],
    toSharedForm: firstOfItsGroup(["0px", "0%", "top", "initial"], ["50%", "center"]),
  },
  {
    properties: ["background-color"],
    // The page writes `transparent` as its computed colour.
    toSharedForm: firstOfItsGroup(["initial", "transparent", "rgba(0, 0, 0, 0)"]),
  },
  { properties: ["background-image"], toSharedForm: firstOfItsGroup(["initial", "none"]) },
  { properties: ["list-style-type"], toSharedForm: firstOfItsGroup(["initial", "disc"]) },
  { properties: ["list-style-position"], toSharedForm: firstOfItsGroup(["initial", "outside"]) },
];

const IMPORTANT_SUFFIX = " !important";

/** Stands for the value of a longhand that the browser shows neither by itself nor by a shorthand. */
export const UNREADABLE_VALUE = "(unreadable)";

// A prefix test, because `!important` can follow the marker.
const isUnreadable = (value) => value.startsWith(UNREADABLE_VALUE);

/** The form of a value that the comparison reads. `!important` stays part of it. */
const sharedValueForm = (property, value) => {
  const entry = EQUAL_VALUE_FORMS.find(({ properties }) => properties.includes(property));
  if (!entry) return value;

  const isImportant = value.endsWith(IMPORTANT_SUFFIX);
  const bareValue = isImportant ? value.slice(0, -IMPORTANT_SUFFIX.length) : value;
  const sharedForm = entry.toSharedForm(bareValue);
  return isImportant ? sharedForm + IMPORTANT_SUFFIX : sharedForm;
};

/**
 * Declarations that the production build writes differently from the source and that no entry of
 * EQUAL_VALUE_FORMS covers, each with its reason. An entry names one property of one selector under
 * its chain of at-rules, the chain written as the browser writes it. An entry that no longer differs
 * is refused.
 */
export const COMPILER_REWRITES = [];

/** Tailwind writes these values into its utilities and serves no custom property for them. */
export const THEME_INLINE_TOKENS_NOT_SERVED = [
  "--color-background",
  "--color-foreground",
  "--font-sans",
];

/** The `Cache-Control` the Next.js dev server puts on a compiled asset. A build serves `immutable`. */
const DEV_SERVER_ASSET_CACHE_CONTROL = "no-cache, must-revalidate";

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * Canonicalises a selector down to what survives compilation.
 *
 * Whitespace, the quotes inside an attribute selector, and the second colon of a pseudo-element
 * are all formatting the compiler is free to change. A leading universal `*` before a pseudo is
 * dropped outright (`*::before` is emitted as `:before`), so the bare form is accepted too.
 * Chromium serialises `odd` and `even` inside an `:nth-*` pseudo-class as `2n+1` and `2n`.
 */
export const canonicalSelector = (selector) => {
  let s = selector.replace(/\s+/g, "").toLowerCase();
  s = s.replace(/\[([-a-z0-9_]+)([~^|$*]?=)["']([^"']*)["']\]/g, "[$1$2$3]");
  s = s.replace(/::/g, ":");
  s = s.replace(
    /(:nth-(?:last-)?(?:child|of-type)\()(odd|even)\)/g,
    (_match, opening, keyword) => `${opening}${keyword === "odd" ? "2n+1" : "2n"})`,
  );
  return s;
};

/**
 * Pseudo-element prefixes, in canonical form, that the audit browser never serves.
 *
 * Chromium drops every rule with a `::-moz-` pseudo-element, so such a selector can never be in the
 * served CSS.
 */
export const BROWSER_DROPPED_PSEUDO_PREFIXES = [":-moz-"];

/**
 * Splits a selector list on the commas that separate selectors.
 *
 * Not `String.split(",")`: `:not(a, b)` and `:is(a, b)` carry their own commas, and splitting on
 * those produces fragments like `[data-status=expired]):before` that are absent from every
 * stylesheet ever compiled — a preflight that refuses over its own parse error is worse than none.
 */
const splitSelectorList = (selectorList) => {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of selectorList) {
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
};

/**
 * The selectors that a rule applies to. A compiler may merge a list into one `:is()`, which matches
 * the same elements.
 */
const singleSelectors = (selectorList) =>
  splitSelectorList(selectorList).flatMap((selector) => {
    const single = selector.trim();
    if (!isOneIsList(single)) return [single];
    return splitSelectorList(single.slice(":is(".length, -1)).map((inner) => inner.trim());
  });

/** True when the whole selector is one `:is(...)`, with nothing after its closing bracket. */
const isOneIsList = (selector) => {
  if (!selector.startsWith(":is(") || !selector.endsWith(")")) return false;
  let depth = 0;
  for (let index = ":is".length; index < selector.length - 1; index += 1) {
    if (selector[index] === "(") depth += 1;
    else if (selector[index] === ")") depth -= 1;
    if (depth === 0) return false;
  }
  return true;
};

/** A selector as a comparison key. `*::before` and `::before` are the same selector. */
const selectorKey = (selector) => selector.trim().replace(/(^|[\s>+~(,])\*(?=[:.#[])/g, "$1");

const declarationKey = ({ chain, selector, property }) =>
  JSON.stringify([chain, selector, property]);

const ruleKey = ({ chain, selector }) => JSON.stringify([chain, selector]);

/**
 * One row per single selector, with the supported `@supports` blocks taken out of its chain and a
 * longhand that reads empty because of `var()` given the value of its shorthand.
 */
const comparableRows = (rows, supportedBlocks) =>
  rows.flatMap(({ chain, selector, property, value, shorthandValue }) =>
    singleSelectors(selector).map((single) => ({
      chain: chain.filter((block) => !supportedBlocks.includes(block)),
      selector: selectorKey(single),
      property,
      value: value || shorthandValue || "",
    })),
  );

/** `color-scheme` makes the compiler add custom properties of its own, under this prefix. */
const COMPILER_PROPERTY_PREFIX = "--lightningcss-";

/** The last value of every property. A rule without declarations has a `null` property. */
const lastValues = (rows) => {
  const declared = rows.filter((row) => row.property !== null);
  return new Map(declared.map((row) => [declarationKey(row), row]));
};

/**
 * Compares the rules on disk with the served rules.
 *
 * A row is `{ chain, selector, property, value, shorthandValue }`. `differences` holds what differs
 * and is not listed in `rewrites`. `unneededRewrites` holds the listed entries that do not differ.
 */
export const compareDeclarations = ({
  diskRows,
  servedRows,
  supportedBlocks = [],
  rewrites = COMPILER_REWRITES,
}) => {
  const disk = comparableRows(diskRows, supportedBlocks);
  const served = comparableRows(servedRows, supportedBlocks);
  const diskValues = lastValues(disk);
  const servedValues = lastValues(served);
  const diskRules = new Set(disk.map(ruleKey));

  const differing = new Map();
  for (const [key, row] of diskValues) {
    const servedValue = servedValues.get(key)?.value ?? null;
    const isSameValue =
      servedValue !== null &&
      !isUnreadable(row.value) &&
      sharedValueForm(row.property, servedValue) === sharedValueForm(row.property, row.value);
    if (isSameValue) continue;
    differing.set(key, { ...row, value: undefined, disk: row.value, served: servedValue });
  }
  for (const [key, row] of servedValues) {
    if (diskValues.has(key) || !diskRules.has(ruleKey(row))) continue;
    if (row.property.startsWith(COMPILER_PROPERTY_PREFIX)) continue;
    differing.set(key, { ...row, value: undefined, disk: null, served: row.value });
  }

  const listed = new Set(rewrites.map(declarationKey));
  const differences = [...differing].filter(([key]) => !listed.has(key));
  return {
    differences: differences.map(([, difference]) => difference),
    unneededRewrites: rewrites.filter((entry) => !differing.has(declarationKey(entry))),
  };
};

/** Every selector declared across the sources, canonicalised. */
export const sourceSelectors = (sources) => {
  const selectors = new Set();
  for (const { text } of sources) {
    const css = stripComments(text);
    for (const match of css.matchAll(/(?:^|[;{}])\s*([^{}@;]+?)\s*\{/gm)) {
      for (const one of splitSelectorList(match[1])) {
        const canon = canonicalSelector(one);
        if (canon) selectors.add(canon);
      }
    }
  }
  return selectors;
};

/** Canonical selectors of a block that declares tokens on the document root. */
const THEME_ROOT_SELECTORS = new Set([
  ":root",
  "[data-theme=light]",
  "[data-theme=dark]",
  ":root[data-theme=light]",
  ":root[data-theme=dark]",
]);

const isThemeRootSelectorList = (selectorList) =>
  splitSelectorList(selectorList)
    .map(canonicalSelector)
    .every((one) => THEME_ROOT_SELECTORS.has(one));

/**
 * Every design token declared in a theme root block, split by theme.
 *
 * A token is read only from a theme root block: a custom property declared on a component under a
 * theme selector is not on the root, so the root never resolves it.
 *
 * A token declared in both is recorded under both: the dark block deliberately re-declares a
 * subset of the light one, and the audit reads each theme against its own values.
 */
export const sourceTokens = (sources) => {
  const themes = { light: new Map(), dark: new Map() };
  for (const { text } of sources) {
    const css = stripComments(text);
    for (const block of css.matchAll(/(?:^|[;{}])\s*([^{}@;]+?)\s*\{([^{}]*)\}/gm)) {
      if (!isThemeRootSelectorList(block[1])) continue;
      const selector = canonicalSelector(block[1]);
      const isDark = selector.includes("[data-theme=dark]");
      const isLight = selector.includes(":root") || selector.includes("[data-theme=light]");
      if (!isDark && !isLight) continue;
      for (const decl of block[2].matchAll(/(--[-a-z0-9]+)\s*:\s*([^;{}]+);/gi)) {
        const name = decl[1].trim();
        const value = decl[2].trim();
        if (isDark) themes.dark.set(name, value);
        // `:root, [data-theme="light"]` is one block declaring the light palette; the later
        // bare `:root` block declares theme-independent tokens. Both are light-side truth.
        if (isLight) themes.light.set(name, value);
      }
    }
  }
  return themes;
};

export const readStylesheetSources = () =>
  STYLESHEET_SOURCES.map((path) => ({ path, text: readFileSync(path, "utf8") }));

/** Every compiled CSS chunk Next has emitted, wherever it put them. */
const compiledChunks = (dir, found = []) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "cache") continue;
      compiledChunks(full, found);
    } else if (entry.name.endsWith(".css")) {
      found.push(full);
    }
  }
  return found;
};

/**
 * The mtime of the newest compiled CSS chunk, or null when nothing has been compiled yet.
 *
 * Exported because anything that needs to place a timestamp relative to the build has to read the
 * same set `assertBuildIsNewerThanSources` compares against. A second definition — a glob, a
 * hardcoded output directory — is a second answer to the same question, and the two only have to
 * disagree by a millisecond to make the refusal below fire on a tree that is fine.
 */
export const newestCompiledChunkMs = () => {
  const chunks = compiledChunks(join(REPO_ROOT, ".next"));
  if (chunks.length === 0) return null;
  return Math.max(...chunks.map((f) => statSync(f).mtimeMs));
};

/**
 * Refuses when a stylesheet source is newer than everything compiled from it.
 *
 * This is the incident in its plainest form: the source was edited and the compiler never ran, so
 * the newest chunk predates the newest source. Silent when nothing has been compiled yet — a fresh
 * clone has no `.next`, and refusing there would be refusing to measure a tree that is fine.
 */
export const assertBuildIsNewerThanSources = (sources) => {
  const newestChunk = newestCompiledChunkMs();
  if (newestChunk === null) return;

  for (const { path } of sources) {
    const sourceMs = statSync(path).mtimeMs;
    if (sourceMs > newestChunk) {
      const behind = Math.round((sourceMs - newestChunk) / 1000);
      throw new StaleStylesheetError(
        `${path} was edited ${behind}s after the newest compiled CSS chunk. The browser cannot be ` +
          `seeing this edit. Let the dev server finish recompiling (or re-run \`npm run build\`) ` +
          `and start again.`,
      );
    }
  }
};

/**
 * Collects every stylesheet the page actually loaded, as one string.
 *
 * Same-origin sheets are read out of `document.styleSheets`, which is what the browser parsed
 * rather than what the network happened to return.
 */
export const servedStylesheetText = async (page) =>
  page.evaluate(() => {
    const parts = [];
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules) parts.push(rule.cssText);
      } catch {
        // A cross-origin sheet cannot be read. Google Fonts is the only one, and it declares no
        // selector or token this fingerprint is derived from.
      }
    }
    return parts.join("\n");
  });

/**
 * Reads the rules of the sources and of the served sheets as plain rows, both in the form the browser
 * writes. Also returns the `@supports` blocks that the browser supports.
 */
const readDeclarationRows = async (page, sources) =>
  page.evaluate(
    ({ diskTexts, unreadableValue }) => {
      const supportedBlocks = new Set();

      // A shorthand that holds `var()` leaves each of its longhands empty until it is computed, so
      // the longhand is compared by the text of the shorthand.
      const shorthandValuesOf = (style) => {
        const values = new Map();
        const expansion = document.createElement("div").style;
        for (const declaration of style.cssText.split(";")) {
          const colon = declaration.indexOf(":");
          const name = declaration.slice(0, colon).trim();
          const value = declaration.slice(colon + 1).trim();
          if (colon === -1 || !value.includes("var(")) continue;
          expansion.cssText = "";
          expansion.setProperty(name, "initial");
          for (const longhand of expansion) values.set(longhand, value);
        }
        return values;
      };

      const { numbers, colours, spacing } = window.fingerprintValueForms;
      const formOf = (value) => numbers(colours(spacing(value)));

      const rowsOfStyle = (style, chain, selector) => {
        if (style.length === 0) return [{ chain, selector, property: null, value: "" }];
        const shorthandValues = shorthandValuesOf(style);
        return [...style].map((property) => {
          const priority = style.getPropertyPriority(property);
          const suffix = priority ? ` !${priority}` : "";
          const value = style.getPropertyValue(property);
          if (value || property.startsWith("--")) {
            return { chain, selector, property, value: formOf(value) + suffix };
          }
          const shorthandValue = formOf(shorthandValues.get(property) ?? unreadableValue) + suffix;
          return { chain, selector, property, value, shorthandValue };
        });
      };

      const preludeOf = (rule) => rule.cssText.slice(0, rule.cssText.indexOf("{")).trim();

      const collect = (rules, chain, rows) => {
        for (const rule of rules) {
          const selector = rule.selectorText ?? rule.keyText;
          if (selector !== undefined) {
            rows.push(...rowsOfStyle(rule.style, chain, selector));
            if (rule.cssRules?.length) collect(rule.cssRules, [...chain, selector], rows);
          } else if (rule.cssRules) {
            const prelude = preludeOf(rule);
            if (rule instanceof CSSSupportsRule && CSS.supports(rule.conditionText)) {
              supportedBlocks.add(prelude);
            }
            collect(rule.cssRules, [...chain, prelude], rows);
          }
        }
        return rows;
      };

      const diskRows = [];
      for (const text of diskTexts) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(text);
        collect(sheet.cssRules, [], diskRows);
      }

      const servedRows = [];
      for (const sheet of document.styleSheets) {
        try {
          collect(sheet.cssRules, [], servedRows);
        } catch (error) {
          // A cross-origin sheet cannot be read, and no source is served from another origin.
          if (error.name !== "SecurityError") throw error;
        }
      }

      return { diskRows, servedRows, supportedBlocks: [...supportedBlocks] };
    },
    { diskTexts: sources.map(({ text }) => text), unreadableValue: UNREADABLE_VALUE },
  );

const isServedByDevServer = async (page) => {
  const assetUrls = await page.evaluate(() =>
    [...document.styleSheets]
      .map((sheet) => sheet.href)
      .filter((href) => href?.startsWith(window.location.origin)),
  );
  if (assetUrls.length === 0) return false;

  for (const url of assetUrls) {
    const response = await page.request.head(url);
    if (response.headers()["cache-control"] !== DEV_SERVER_ASSET_CACHE_CONTROL) return false;
  }
  return true;
};

const shownValue = (value) => {
  if (value === null) return "(not declared)";
  if (isUnreadable(value)) return "(could not be read)";
  return value;
};

const describeDifference = ({ chain, selector, property, disk, served }) =>
  `    ${[...chain, selector].join(" ")} { ${property} }: disk ${shownValue(disk)}, ` +
  `browser ${shownValue(served)}`;

const describeRewrite = ({ chain, selector, property }) =>
  `    ${[...chain, selector].join(" ")} { ${property} }`;

/** The report lines of one group of findings, the first eight by name. */
const reportLines = (heading, findings, describe) => {
  if (findings.length === 0) return [];
  const shown = findings.slice(0, 8).map(describe);
  const rest = findings.length - shown.length;
  return [heading, ...shown, ...(rest > 0 ? [`    …and ${rest} more`] : [])];
};

/**
 * Puts `window.fingerprintValueForms` into the page. A compiler is free to write the same value in
 * another form, and both the token and the declaration comparison read values through these.
 */
const installValueForms = async (page) =>
  page.evaluate(() => {
    // `0.9375rem` as `.9375rem`, `200ms` as `.2s`.
    const numbers = (value) =>
      value
        .replace(/(^|[\s,(-])0+(\.\d)/g, "$1$2")
        .replace(/(\d*\.?\d+)ms\b/g, (_, milliseconds) => `${Number(milliseconds) / 1000}s`)
        .replace(/(^|[\s,(-])0+(\.\d)/g, "$1$2");

    // A shadow's `rgba(20, 69, 61, 0.05)` comes back as `#14453d0d`. Each colour literal is resolved
    // on its own, so the offsets and blur radii around it still compare as the text they are.
    const colours = (value) => {
      const probe = document.createElement("div");
      document.documentElement.appendChild(probe);
      const resolved = value.replace(
        /#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|\btransparent\b/gi,
        (literal) => {
          probe.style.color = "";
          probe.style.color = literal;
          return probe.style.color === "" ? literal : getComputedStyle(probe).color;
        },
      );
      probe.remove();
      return resolved;
    };

    // A value that holds `var()` keeps the spacing it was written with.
    const spacing = (value) =>
      value
        .replace(/\s+/g, " ")
        .replace(/\( /g, "(")
        .replace(/ \)/g, ")")
        .replace(/ ?, ?/g, ", ")
        .trim();

    window.fingerprintValueForms = { numbers, colours, spacing };
  });

/**
 * Resolves each disk token value in the page and compares it with what the page's own stylesheet
 * set that token to.
 *
 * BOTH SIDES GO THROUGH THE BROWSER. `#ffffff` and `#fff`, `rgba(20,69,61,.22)` and `#14453d38`,
 * `200ms` and `.2s` are the same value written differently, and a compiler picks whichever is
 * shorter. Rather than reimplement that equivalence — which is how a preflight starts producing
 * false refusals nobody can explain — each side is handed to the engine and the engine's own
 * canonical form is compared.
 */
const compareTokensInPage = async (page, theme, tokens) =>
  page.evaluate(
    ({ theme, entries }) => {
      const root = document.documentElement;
      const previousTheme = root.dataset.theme;
      root.dataset.theme = theme;

      const probe = document.createElement("div");
      probe.style.position = "absolute";
      probe.style.visibility = "hidden";
      root.appendChild(probe);

      const { numbers, colours } = window.fingerprintValueForms;

      // Resolving through a custom property is what makes `var(--font-dm-sans), system-ui` on disk
      // comparable with the font stack the browser substituted into it: the engine performs the
      // same substitution on the disk text, in the same inherited context.
      const resolveAsCustomProperty = (value) => {
        probe.style.removeProperty("--fingerprint-probe");
        probe.style.setProperty("--fingerprint-probe", value);
        return getComputedStyle(probe).getPropertyValue("--fingerprint-probe").trim();
      };

      // The engine's canonical form of a value, whatever kind of value it is. A colour comes back
      // as `rgb(...)`; anything the colour channel refuses is compared as normalised text.
      const canonical = (value) => {
        const resolved = resolveAsCustomProperty(value);
        probe.style.color = "";
        probe.style.color = resolved;
        if (probe.style.color !== "") return `colour:${getComputedStyle(probe).color}`;
        const flattened = colours(resolved.replace(/\s+/g, " ").trim().toLowerCase());
        return `text:${numbers(flattened)}`;
      };

      const mismatches = [];
      const computed = getComputedStyle(root);
      for (const [name, diskValue] of entries) {
        const served = computed.getPropertyValue(name).trim();
        if (served === "") {
          mismatches.push({ name, disk: diskValue, served: "(not declared)" });
          continue;
        }
        if (canonical(served) !== canonical(diskValue)) {
          mismatches.push({ name, disk: diskValue, served });
        }
      }

      probe.remove();
      if (previousTheme === undefined) delete root.dataset.theme;
      else root.dataset.theme = previousTheme;
      return mismatches;
    },
    { theme, entries: [...tokens.entries()] },
  );

/**
 * THE PREFLIGHT. Refuses, loudly and before any measurement, when the browser is not seeing the
 * stylesheet on disk.
 *
 * Throws `StaleStylesheetError`; callers exit `STALE_STYLESHEET_EXIT` and print no report, because
 * a report produced against the wrong stylesheet is worse than none — it gets quoted.
 */
export const assertServedCssMatchesSource = async (page) => {
  const sources = readStylesheetSources();
  assertBuildIsNewerThanSources(sources);

  const served = await servedStylesheetText(page);
  if (served.trim() === "") {
    throw new StaleStylesheetError(
      "the page loaded no readable stylesheet at all. Nothing measured here would be about the " +
        "app's own CSS.",
    );
  }
  const servedCanon = canonicalSelector(served);

  const missingSelectors = [];
  for (const selector of sourceSelectors(sources)) {
    if (BROWSER_DROPPED_PSEUDO_PREFIXES.some((prefix) => selector.includes(prefix))) continue;
    if (servedCanon.includes(selector)) continue;
    // `*::before` is emitted as a bare `:before`; the universal is implied.
    if (selector.startsWith("*") && servedCanon.includes(selector.slice(1))) continue;
    missingSelectors.push(selector);
  }

  await installValueForms(page);
  const tokens = sourceTokens(sources);
  const tokenMismatches = [
    ...(await compareTokensInPage(page, "light", tokens.light)).map((m) => ({
      ...m,
      theme: "light",
    })),
    ...(await compareTokensInPage(page, "dark", tokens.dark)).map((m) => ({ ...m, theme: "dark" })),
  ];

  const declarationsCompared = !(await isServedByDevServer(page));
  let declarations = { differences: [], unneededRewrites: [] };
  if (declarationsCompared) {
    const rows = await readDeclarationRows(page, sources);
    declarations = compareDeclarations(rows);
  }
  const { differences, unneededRewrites } = declarations;

  const findingCount =
    missingSelectors.length + tokenMismatches.length + differences.length + unneededRewrites.length;
  if (findingCount === 0) return { declarationsCompared };

  const lines = [];
  if (missingSelectors.length > 0) {
    lines.push(
      `${missingSelectors.length} selector(s) on disk are absent from the CSS the browser loaded:`,
      ...missingSelectors.slice(0, 8).map((s) => `    ${s}`),
    );
  }
  for (const m of tokenMismatches.slice(0, 8)) {
    lines.push(`    [${m.theme}] ${m.name}: disk ${m.disk} — browser ${m.served}`);
  }
  if (tokenMismatches.length > 8) {
    lines.push(`    …and ${tokenMismatches.length - 8} more token mismatch(es)`);
  }
  lines.push(
    ...reportLines(
      `${differences.length} declaration(s) differ between the disk and the CSS the browser loaded:`,
      differences,
      describeDifference,
    ),
    ...reportLines(
      `${unneededRewrites.length} entry(ies) of COMPILER_REWRITES no longer differ:`,
      unneededRewrites,
      describeRewrite,
    ),
  );
  throw new StaleStylesheetError(
    `the browser is not seeing the stylesheet on disk.\n${lines.join("\n")}`,
  );
};

/**
 * Wraps the preflight so every audit refuses the same way: one banner, one exit code, no report.
 */
export const preflightOrRefuse = async (page, auditName) => {
  try {
    const { declarationsCompared } = await assertServedCssMatchesSource(page);
    if (!declarationsCompared) {
      console.log(
        `${auditName}: the declarations were not compared, because the dev server serves this ` +
          `page. Selectors and tokens were compared.`,
      );
    }
  } catch (error) {
    if (!(error instanceof StaleStylesheetError)) throw error;
    console.error(
      `\nSTYLESHEET PREFLIGHT REFUSED — ${auditName} measured nothing.\n` +
        `${error.message}\n\n` +
        `No report was produced. A measurement taken against a stylesheet the source no longer ` +
        `matches describes an app that does not exist, and it gets quoted as if it did.`,
    );
    process.exit(STALE_STYLESHEET_EXIT);
  }
};
