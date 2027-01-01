// No server-only assert: parseRepostInput reaches this module, and a form test runs it under jsdom.

import { holdsLinkOrPhoneNumberInPlace } from "@/lib/reposts/repost-prize-text";
import { holdsSharedHostAddress } from "@/server/reposts/repost-shared-hosts";

/**
 * Whether the venue of a competition holds a link or a phone number. The save and the page of a
 * visitor who is not signed in both ask this.
 */
export const placeHoldsLinkOrPhoneNumber = (place: string): boolean =>
  holdsLinkOrPhoneNumberInPlace(place) || holdsSharedHostAddress(place);
