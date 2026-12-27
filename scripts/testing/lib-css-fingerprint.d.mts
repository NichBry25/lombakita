/**
 * Types for lib-css-fingerprint.mjs, so TypeScript tests under scripts/ can exercise the selector and
 * token parsing and the declaration comparison. The .mjs file stays the single source of the
 * BEHAVIOUR; this only describes its shape.
 */

export interface StylesheetSource {
  path: string;
  text: string;
}

export interface SourceTokensByTheme {
  light: Map<string, string>;
  dark: Map<string, string>;
}

export declare const BROWSER_DROPPED_PSEUDO_PREFIXES: string[];
export declare const canonicalSelector: (selector: string) => string;
export declare const sourceTokens: (sources: StylesheetSource[]) => SourceTokensByTheme;
export declare const readStylesheetSources: () => StylesheetSource[];

export interface DeclarationName {
  chain: string[];
  selector: string;
  property: string;
}

export interface CompilerRewrite extends DeclarationName {
  reason: string;
}

export interface DeclarationRow {
  chain: string[];
  selector: string;
  property: string | null;
  value: string;
  shorthandValue?: string;
}

export interface DeclarationDifference extends DeclarationName {
  disk: string | null;
  served: string | null;
}

export interface EqualValueForm {
  properties: string[];
  toSharedForm: (value: string) => string;
}

export declare const UNREADABLE_VALUE: string;
export declare const EQUAL_VALUE_FORMS: EqualValueForm[];
export declare const COMPILER_REWRITES: CompilerRewrite[];
export declare const THEME_INLINE_TOKENS_NOT_SERVED: string[];
export declare const compareDeclarations: (input: {
  diskRows: DeclarationRow[];
  servedRows: DeclarationRow[];
  supportedBlocks?: string[];
  rewrites?: CompilerRewrite[];
}) => { differences: DeclarationDifference[]; unneededRewrites: CompilerRewrite[] };
