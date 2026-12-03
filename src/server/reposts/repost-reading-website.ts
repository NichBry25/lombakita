import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-website");

import { fetchPublicWebPageText, type WebPageSkipReason } from "@/server/net/public-web-page-fetch";

export type WebsiteSkipReason =
  | "website_unreachable"
  | "website_not_html"
  | "website_too_large"
  | "website_no_text";

export type WebsiteReading = {
  text: string;
  websiteRead: boolean;
  websiteSkipReason: WebsiteSkipReason | null;
};

const NO_WEBSITE: WebsiteReading = { text: "", websiteRead: false, websiteSkipReason: null };

const SKIP_REASON_OF_FETCH: Record<WebPageSkipReason, WebsiteSkipReason> = {
  address_refused: "website_unreachable",
  unreachable: "website_unreachable",
  not_html: "website_not_html",
  too_large: "website_too_large",
  no_text: "website_no_text",
};

/**
 * Fetches the one website page a reading may include. A page that cannot be read does not fail the
 * reading: it comes back with its skip reason. A name that resolves to a non-public address reads as
 * a site that cannot be reached, so the reading never tells a person which private names exist.
 * Neither the address nor the page is logged or kept.
 */
export const readWebsitePage = async (websiteUrl: string | null): Promise<WebsiteReading> => {
  if (websiteUrl === null) return NO_WEBSITE;
  const outcome = await fetchPublicWebPageText(websiteUrl);
  if (outcome.kind === "text") {
    return { text: outcome.text, websiteRead: true, websiteSkipReason: null };
  }
  return { text: "", websiteRead: false, websiteSkipReason: SKIP_REASON_OF_FETCH[outcome.reason] };
};
