import {
  DOMAIN_LABEL_PATTERN,
  isNeverOrganizationEmailDomain,
  organizationDomainOf,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";

// Names that many organizations share under a country suffix. The check reads only the first label of
// the organization domain, so it refuses one of these under every suffix, ac.xyz included.
export const REFUSED_FIRST_LABELS: ReadonlySet<string> = new Set([
  "ac",
  "biz",
  "co",
  "com",
  "desa",
  "edu",
  "gen",
  "go",
  "gob",
  "gouv",
  "gov",
  "mil",
  "my",
  "ne",
  "net",
  "or",
  "org",
  "ponpes",
  "sch",
  "web",
]);

const ALL_DIGITS_PATTERN = /^[0-9]+$/;

const isIpv4Host = (labels: string[]): boolean =>
  labels.length === 4 && labels.every((label) => ALL_DIGITS_PATTERN.test(label));

const parseUrl = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export const websiteHostOf = (url: string): string | null => {
  const parsed = parseUrl(url);
  if (parsed === null) return null;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = parsed.hostname.toLowerCase();
  if (host.startsWith("[")) return null;

  const labels = host.split(".");
  if (isIpv4Host(labels)) return null;
  if (!labels.every((label) => DOMAIN_LABEL_PATTERN.test(label))) return null;
  return host;
};

export const normalizedWebsiteHostOf = (url: string): string | null => {
  const parsed = parseUrl(url);
  if (parsed === null) return null;
  return parsed.hostname.toLowerCase().replace(/^www\./, "");
};

export const tickOrganizationDomainOf = (domain: string): string | null => {
  if (registrableDomainOf(domain) === null) return null;

  const organizationDomain = organizationDomainOf(domain);
  const labels = organizationDomain.split(".");
  const firstLabel = labels[0] ?? "";
  const lastLabel = labels[labels.length - 1] ?? "";

  if (REFUSED_FIRST_LABELS.has(firstLabel)) return null;
  if (ALL_DIGITS_PATTERN.test(lastLabel)) return null;
  if (isNeverOrganizationEmailDomain(domain)) return null;
  return organizationDomain;
};

export const tickOrganizationDomainOfWebsite = (websiteUrl: string): string | null => {
  const host = websiteHostOf(websiteUrl);
  return host === null ? null : tickOrganizationDomainOf(host);
};

// A tick on the domain path rests on the organization domain of the website. A change of website
// keeps it only when both websites name an organization domain and it is the same one. A website
// with none, such as a public suffix, has nothing to compare, so two of them never match.
export const websitesNameOneTickDomain = (firstUrl: string, secondUrl: string): boolean => {
  const firstDomain = tickOrganizationDomainOfWebsite(firstUrl);
  if (firstDomain === null) return false;
  return firstDomain === tickOrganizationDomainOfWebsite(secondUrl);
};

export const matchedTickDomain = (emailDomain: string, websiteUrl: string): string | null => {
  const emailOrganizationDomain = tickOrganizationDomainOf(emailDomain);
  if (emailOrganizationDomain === null) return null;

  const websiteHost = websiteHostOf(websiteUrl);
  if (websiteHost === null) return null;

  const websiteOrganizationDomain = tickOrganizationDomainOf(websiteHost);
  return emailOrganizationDomain === websiteOrganizationDomain ? emailOrganizationDomain : null;
};
