import { registrableDomainOf } from "@/server/host-trust/email-domain";
import {
  matchedTickDomain,
  normalizedWebsiteHostOf,
} from "@/server/institution-verification/tick-domain";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

// The academic and government members of the labels the tick refuses as a first label. A domain under
// one of them, in its public suffix, belongs to a registry that hands names to many bodies.
const SHARED_SUFFIX_LABELS: ReadonlySet<string> = new Set([
  "ac",
  "desa",
  "edu",
  "go",
  "gob",
  "gouv",
  "gov",
  "mil",
  "ponpes",
  "sch",
]);

const SHARED_SUFFIX_OR_ID = "or.id";

type RepostChannel = "hosted" | "staff_repost" | "manual_repost";

export type OrganizationEmailPassInput = {
  channel: RepostChannel;
  // Null for a repost the reader did not make.
  repostOrigin: "instagram_worker" | null;
  websiteUrl: string | null;
  // The website as a person typed it. Null when nobody did.
  typedWebsiteUrl: string | null;
  claimantUserId: string;
  createdByUserId: string | null;
  emailDomain: string;
};

/** The labels of the public suffix of a domain, read as its registrable domain without the first label. */
export const suffixLabelsOf = (domain: string): string[] => {
  const registrable = registrableDomainOf(domain);
  if (registrable === null) return [];
  return registrable.split(".").slice(1);
};

/** True when the public suffix of the domain is shared by many bodies, so owning a name under it proves nothing. */
export const isSharedPublicSuffix = (domain: string): boolean => {
  const labels = suffixLabelsOf(domain);
  if (labels.join(".") === SHARED_SUFFIX_OR_ID) return true;
  return labels.some((label) => SHARED_SUFFIX_LABELS.has(label));
};

const hasEmptyPath = (websiteUrl: string): boolean => {
  try {
    return new URL(websiteUrl).pathname === "/";
  } catch {
    return false;
  }
};

/** The organisation domain the email shares with the website, for a claim that waits for staff to read it. */
export const organizationEmailMatch = (emailDomain: string, websiteUrl: string): string | null =>
  matchedTickDomain(emailDomain, websiteUrl);

/**
 * True when a person typed an address on the host the website has now, so a website that moved to
 * another host since then counts as not typed.
 */
export const isWebsiteHostTyped = (websiteUrl: string, typedWebsiteUrl: string | null): boolean => {
  if (typedWebsiteUrl === null) return false;
  const typedHost = normalizedWebsiteHostOf(typedWebsiteUrl);
  return typedHost !== null && typedHost === normalizedWebsiteHostOf(websiteUrl);
};

/**
 * The matched domain when an organisation email proves the claim without staff: the repost is one
 * staff posted and the reader did not make, the claimant is not its poster, a person typed the
 * website, it is the organisation's own address with no path and on no shared host, and the domain
 * is not under a shared suffix. Anything else returns null.
 */
export const organizationEmailPassesAtOnce = ({
  channel,
  repostOrigin,
  websiteUrl,
  typedWebsiteUrl,
  claimantUserId,
  createdByUserId,
  emailDomain,
}: OrganizationEmailPassInput): string | null => {
  if (channel !== "staff_repost") return null;
  // The website of such a repost may be one the reader took from the post.
  if (repostOrigin === "instagram_worker") return null;
  if (websiteUrl === null) return null;
  if (!isWebsiteHostTyped(websiteUrl, typedWebsiteUrl)) return null;
  if (claimantUserId === createdByUserId) return null;

  const matched = matchedTickDomain(emailDomain, websiteUrl);
  if (matched === null) return null;
  if (normalizedWebsiteHostOf(websiteUrl) !== matched) return null;
  if (!hasEmptyPath(websiteUrl)) return null;
  if (isSharedHost(matched)) return null;
  if (isSharedPublicSuffix(matched)) return null;
  return matched;
};
