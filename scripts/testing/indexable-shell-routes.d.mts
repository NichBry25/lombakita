/**
 * Types for indexable-shell-routes.mjs, so `src/config/indexable-routes.test.ts` can assert the
 * shell check's coverage against the indexable set. The .mjs file stays the single source of the
 * VALUES; this only describes their shape.
 */

/** A body text the shell-content check must find painted, and what it is. */
export type ShellNeedle = { needle: string; label: string };

/** One route the shell-content check fetches, with its English side or why it has none. */
export type IndexableShellRoute = ShellNeedle & {
  path: string;
  english: ShellNeedle | { reason: string };
};

export declare const INDEXABLE_SHELL_ROUTES: readonly IndexableShellRoute[];

/** Maps each indexable dynamic route family to the seeded URL the check measures it through. */
export declare const DYNAMIC_FAMILY_FIXTURES: Readonly<Record<string, string>>;
