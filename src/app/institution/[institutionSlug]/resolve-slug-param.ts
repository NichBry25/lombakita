import {
  InstitutionWorkspaceInputError,
  parseInstitutionSlugParam,
} from "@/server/institution-workspace/institution-core";

/**
 * The slug this URL names, normalised exactly as the lookup normalises it, or `null` for a value
 * that cannot be a slug at all.
 *
 * The hub/public decision, the section links and every lookup under this address read this one
 * string and never the raw route parameter: the column it is compared against stores slugs
 * lowercase, so a membership check made against the parameter as typed answers no for an owner who
 * typed the URL in capitals (LAUNCH-D161). The canonical is the exception and reads the slug the ROW
 * stores instead, so the address it declares is the one the institution is actually filed under.
 */
export function resolveSlugParam(rawSlug: string): string | null {
  try {
    return parseInstitutionSlugParam(rawSlug);
  } catch (error) {
    if (error instanceof InstitutionWorkspaceInputError) return null;
    throw error;
  }
}
