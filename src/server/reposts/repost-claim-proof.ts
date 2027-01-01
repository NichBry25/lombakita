import { matchedTickDomain } from "@/server/institution-verification/tick-domain";

/** The organisation domain the email shares with the website, a proof staff read before approving. */
export const organizationEmailMatch = (emailDomain: string, websiteUrl: string): string | null =>
  matchedTickDomain(emailDomain, websiteUrl);
