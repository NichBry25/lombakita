// Whether a person typed the website that now stands in the repost form.

export type TypedWebsite = { url: string; typed: boolean };

export type WebsiteChangedBy = "person" | "pakai";

// The host a claim compares, without a leading www. Null for text that is no web address.
const websiteHostOf = (url: string): string | null => {
  try {
    const { hostname } = new URL(url.trim());
    return hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

const isSameWebsiteHost = (first: string, second: string): boolean =>
  websiteHostOf(first) === websiteHostOf(second);

/** Whether the website counts as typed once its text becomes `url`. */
export const isWebsiteTypedAfter = (
  before: TypedWebsite,
  url: string,
  changedBy: WebsiteChangedBy,
): boolean => {
  const fillsEmptyField = before.url.trim() === "" && url.trim() !== "";
  if (fillsEmptyField && changedBy === "person") return true;
  if (isSameWebsiteHost(url, before.url)) return before.typed;
  return changedBy === "person";
};

/** True when a save has to say whether a person typed the website. */
export const isTypedWebsiteSent = (start: TypedWebsite, now: TypedWebsite): boolean =>
  now.typed !== start.typed || !isSameWebsiteHost(now.url, start.url);
