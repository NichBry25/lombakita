// Whether the name of a repost's only cabang says more than the lomba title. The form and the
// public page both ask it.

const comparableText = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase();

/** True when the cabang name is the lomba title apart from outer spaces, repeated spaces and case. */
export const cabangNameMatchesTitle = (cabangName: string, lombaTitle: string): boolean =>
  comparableText(cabangName) === comparableText(lombaTitle);
