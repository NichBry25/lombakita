/*
 * Whether a walk got the page that it asked for, judged from what it saw. A page that the reader did
 * not get can hold none of the faults that a walk looks for, so it would pass as clean.
 */

const ENGLISH_PREFIX = /^\/en(?=\/|$)/;

const withoutEnglishPrefix = (path) => path.replace(ENGLISH_PREFIX, "") || "/";

/**
 * Why what the walk saw is not the page of the address that it opened, or null.
 * `errorOnPurpose` and `redirectOnPurpose` are the entries of the walk's lists for this page.
 */
export const faultOfPageAnswer = ({
  openedPath,
  finalPath,
  status,
  showsErrorOrNotFoundPage,
  errorOnPurpose,
  redirectOnPurpose,
}) => {
  if (errorOnPurpose && status !== errorOnPurpose.status) {
    return `the page answered with status ${status}, expected ${errorOnPurpose.status}`;
  }
  if (!errorOnPurpose && status >= 400) return `the page answered with status ${status}`;

  const expectedPath = redirectOnPurpose?.to ?? openedPath;
  // The site adds or removes the language part of an address by the language that was asked for.
  if (withoutEnglishPrefix(finalPath) !== withoutEnglishPrefix(expectedPath)) {
    return `the reader ended at ${finalPath}, expected ${expectedPath}`;
  }
  // A page under a loading screen has answered 200 before it fails or finds nothing.
  if (!errorOnPurpose && showsErrorOrNotFoundPage) {
    return `the page answered with status ${status} and shows the error page or the not-found page`;
  }
  return null;
};
