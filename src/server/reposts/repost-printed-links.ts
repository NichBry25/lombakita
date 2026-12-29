// The web addresses a text prints, also those written without http.

import { parse } from "tldts";

// What an address never runs into: a space, a closing bracket, a quote and an emoji.
const ADDRESS_STOP = String.raw`\s)\]}>）】」』<"'“”‘’\p{Extended_Pictographic}\p{Regional_Indicator}`;
const ADDRESS_WITH_A_START = String.raw`(?:https?:\/\/|www\.)[^${ADDRESS_STOP}]+`;
// A name that an @ follows belongs to an email address.
const HOST = String.raw`(?:[a-z0-9-]+\.)+[a-z]{2,}(?![a-z0-9_-])(?![a-z0-9_.+-]*@)`;
const PATH = String.raw`(?:[\/?#][^${ADDRESS_STOP}]*)?`;
const ADDRESS_PATTERN = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.@#\/])(?:${ADDRESS_WITH_A_START}|${HOST}${PATH})`,
  "giu",
);
const STARTS_AS_AN_ADDRESS = /^(?:https?:\/\/|www\.)/i;
const HAS_SCHEME = /^https?:\/\//i;
const END_MARKS = /[.,;:!?…]+$/u;
const PATH_WITH_A_PART = /^\/./;
// Without a path, a shorter name is read as part of an academic title, as in "M.Si".
const MIN_NAME_LENGTH_WITHOUT_A_PATH = 3;

export type PrintedLink = { at: number; link: string };

// A missing space after a full stop gives an ending with a capital, as in "daftar.Info".
const hasAddressCase = (host: string, publicSuffix: string): boolean => {
  const writtenEnding = host.slice(-publicSuffix.length);
  return writtenEnding === writtenEnding.toLowerCase() || host === host.toUpperCase();
};

const hostAndPathOf = (address: string): { host: string; hasPath: boolean } => {
  const [host = ""] = address.split(/[/?#]/);
  return { host, hasPath: PATH_WITH_A_PART.test(address.slice(host.length)) };
};

// An address written without http, https or www.
const isBareAddress = (address: string): boolean => {
  const { host, hasPath } = hostAndPathOf(address);
  const { isIcann, publicSuffix, domainWithoutSuffix } = parse(host);
  if (isIcann !== true || publicSuffix === null) return false;
  if (!hasAddressCase(host, publicSuffix)) return false;

  const nameLength = domainWithoutSuffix?.length ?? 0;
  return hasPath || nameLength >= MIN_NAME_LENGTH_WITHOUT_A_PATH;
};

// The public ending of an address printed as a name alone, without http, https, www or a path.
// Null for any other address.
const endingOfNameAlone = (address: string): string | null => {
  if (STARTS_AS_AN_ADDRESS.test(address)) return null;
  const { host, hasPath } = hostAndPathOf(address);
  return hasPath ? null : parse(host).publicSuffix;
};

// Account names on Instagram often end like a domain, as in "quartal.id".
const SITE_ENDINGS_OF_A_NAME_ALONE = new Set([
  "com",
  "org",
  "net",
  "ac.id",
  "sch.id",
  "or.id",
  "co.id",
  "go.id",
  "web.id",
  "my.id",
]);

/** True for an address printed as a name alone whose ending is that of many account names. */
export const mayBeAccountName = (address: string): boolean => {
  const ending = endingOfNameAlone(address);
  return ending !== null && !SITE_ENDINGS_OF_A_NAME_ALONE.has(ending);
};

// What stands before an @ in the host part names a user, and a reader takes it for the site.
const holdsUserNamePart = (address: string): boolean => {
  const withScheme = HAS_SCHEME.test(address) ? address : `https://${address}`;
  try {
    const { username, password } = new URL(withScheme);
    return username !== "" || password !== "";
  } catch {
    return false;
  }
};

const isPrintedAddress = (link: string): boolean => {
  if (holdsUserNamePart(link)) return false;
  return STARTS_AS_AN_ADDRESS.test(link) || isBareAddress(link);
};

/** Each web address a text prints, in order, with where it starts. */
export const printedLinkMatchesOf = (text: string): PrintedLink[] =>
  Array.from(text.matchAll(ADDRESS_PATTERN), (match) => ({
    at: match.index,
    link: match[0].replace(END_MARKS, ""),
  })).filter(({ link }) => isPrintedAddress(link));

/** The web addresses a text prints, in order, each once. */
export const printedLinksOf = (text: string): string[] => [
  ...new Set(printedLinkMatchesOf(text).map(({ link }) => link)),
];
