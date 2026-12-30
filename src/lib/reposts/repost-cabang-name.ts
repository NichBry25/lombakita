// Whether the name of a repost's only cabang says more than the lomba title. The form asks it.

const comparableText = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase();

/** True when the cabang name is the lomba title apart from outer spaces, repeated spaces and case. */
export const cabangNameMatchesTitle = (cabangName: string, lombaTitle: string): boolean =>
  comparableText(cabangName) === comparableText(lombaTitle);

/** True when the cabang name is empty or matches the lomba title. */
export const cabangNameAddsNothing = (cabangName: string, lombaTitle: string): boolean =>
  cabangName.trim() === "" || cabangNameMatchesTitle(cabangName, lombaTitle);
