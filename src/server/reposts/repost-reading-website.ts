import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-website");

import { fetchPublicWebPageText, type WebPageSkipReason } from "@/server/net/public-web-page-fetch";
import { websiteAddressRefusedError } from "@/server/reposts/repost-reading-error";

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

const SKIP_REASON_OF_FETCH: Record<
  Exclude<WebPageSkipReason, "address_refused">,
  WebsiteSkipReason
> = {
  unreachable: "website_unreachable",
  not_html: "website_not_html",
  too_large: "website_too_large",
  no_text: "website_no_text",
};

/**
 * Fetches the one website page a reading may include. A page that cannot be read does not fail the
 * reading: it comes back with its skip reason. An address that resolves to a non-public address
 * refuses the reading, as a malformed one does at the parse. Neither the address nor the page is logged or kept.
 */
export const readWebsitePage = async (websiteUrl: string | null): Promise<WebsiteReading> => {
  if (websiteUrl === null) return NO_WEBSITE;
  const outcome = await fetchPublicWebPageText(websiteUrl);
  if (outcome.kind === "text") {
    return { text: outcome.text, websiteRead: true, websiteSkipReason: null };
  }
  if (outcome.reason === "address_refused") throw websiteAddressRefusedError("non_public_address");
  return { text: "", websiteRead: false, websiteSkipReason: SKIP_REASON_OF_FETCH[outcome.reason] };
};
