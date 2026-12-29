// The web addresses a text prints, also those written without http.

import { parse } from "tldts";

// What an address never runs into: a space, a closing bracket, a quote and an emoji.
const ADDRESS_STOP = String.raw`\s)\]}>）】」』<"'“”‘’\p{Extended_Pictographic}\p{Regional_Indicator}`;
const ADDRESS_WITH_A_START = String.raw`(?:https?:\/\/|www\.)[^${ADDRESS_STOP}]+`;
// A name that an @ follows belongs to an email address. The bound keeps a long text from being
// searched for its @ once per name.
const HOST = String.raw`(?:[a-z0-9-]+\.)+[a-z]{2,}(?![a-z0-9_-])(?![a-z0-9_.+-]{0,64}@)`;
const PATH = String.raw`(?:[\/?#][^${ADDRESS_STOP}]*)?`;
const ADDRESS_PATTERN = new RegExp(
  // U+2044 and U+FF0F look like a slash, so what stands behind one reads as the path of an address.
  String.raw`(?<![\p{L}\p{N}_.@#\/\u2044\uFF0F])(?:${ADDRESS_WITH_A_START}|${HOST}${PATH})`,
  "giu",
);
const STARTS_AS_AN_ADDRESS = /^(?:https?:\/\/|www\.)/i;
const HAS_SCHEME = /^https?:\/\//i;
// The lookbehind lets a match start only where a run of marks starts, so a long run is read once.
const END_MARKS = /(?<![.,;:!?…])[.,;:!?…]+$/u;
const PATH_WITH_A_PART = /^\/./;
// Without a path, a shorter name is read as part of an academic title, as in "M.Si".
const MIN_NAME_LENGTH_WITHOUT_A_PATH = 3;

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

export type PrintedLink = { at: number; link: string };

// A character of the class Cf is not seen and can turn the reading order of a link around.
export const withoutInvisibleCharacters = (text: string): string => text.replace(/\p{Cf}/gu, "");

// A missing space after a full stop gives an ending with a capital, as in "daftar.Info".
const hasAddressCase = (host: string, publicSuffix: string): boolean => {
  const writtenEnding = host.slice(-publicSuffix.length);
  return writtenEnding === writtenEnding.toLowerCase() || host === host.toUpperCase();
};

const hostAndPathOf = (address: string): { host: string; hasPath: boolean } => {
  const [host = ""] = address.split(/[/?#]/);
  return { host, hasPath: PATH_WITH_A_PART.test(address.slice(host.length)) };
};

// A title has two letters at most behind its dot, so "ou.events" is no title. A site ending is left
// out, so that no name of two letters becomes a website.
const isTwoLetterNameBeforeLongEnding = (name: string, ending: string): boolean =>
  name.length === 2 && ending.length > 2 && !SITE_ENDINGS_OF_A_NAME_ALONE.has(ending);

// A company name as "PT.ASIA" and a number as "10.online" are no site.
const isLowerCaseWithALetterInTheName = (host: string, name: string): boolean =>
  host === host.toLowerCase() && /[a-z]/i.test(name);

// An address written without http, https or www.
const isBareAddress = (address: string): boolean => {
  const { host, hasPath } = hostAndPathOf(address);
  const { isIcann, publicSuffix, domainWithoutSuffix } = parse(host);
  if (isIcann !== true || publicSuffix === null) return false;
  if (!hasAddressCase(host, publicSuffix)) return false;

  const name = domainWithoutSuffix ?? "";
  if (hasPath || name.length >= MIN_NAME_LENGTH_WITHOUT_A_PATH) return true;
  return (
    isTwoLetterNameBeforeLongEnding(name, publicSuffix) &&
    isLowerCaseWithALetterInTheName(host, name)
  );
};

// The public ending of an address printed as a name alone, without http, https, www or a path.
// Null for any other address.
const endingOfNameAlone = (address: string): string | null => {
  if (STARTS_AS_AN_ADDRESS.test(address)) return null;
  const { host, hasPath } = hostAndPathOf(address);
  return hasPath ? null : parse(host).publicSuffix;
};

/** True for an address printed as a name alone whose ending is that of many account names. */
export const mayBeAccountName = (address: string): boolean => {
  const ending = endingOfNameAlone(address);
  return ending !== null && !SITE_ENDINGS_OF_A_NAME_ALONE.has(ending);
};

/** True for a bare address with a label before its registrable name, as in "lomba.himadkv.id". */
export const holdsLabelBeforeName = (address: string): boolean =>
  Boolean(parse(hostAndPathOf(address).host).subdomain);

const holdsUserNamePart = (address: string): boolean => {
  const withScheme = HAS_SCHEME.test(address) ? address : `https://${address}`;
  try {
    const { username, password } = new URL(withScheme);
    return username !== "" || password !== "";
  } catch {
    return false;
  }
};

const isPrintedAddress = (link: string): boolean =>
  STARTS_AS_AN_ADDRESS.test(link) || isBareAddress(link);

/** Each web address a text prints, in order, with where it starts. */
export const printedLinkMatchesOf = (text: string): PrintedLink[] =>
  Array.from(text.matchAll(ADDRESS_PATTERN), (match) => ({
    at: match.index,
    link: match[0].replace(END_MARKS, ""),
  })).filter(({ link }) => isPrintedAddress(link));

/**
 * The web addresses a text prints whose host can be taken for a site, in order, each once. An
 * address with a user name part is left out, because a reader takes what stands before its @ for the
 * site.
 */
export const printedLinksOf = (text: string): string[] => {
  const links = printedLinkMatchesOf(text).map(({ link }) => link);
  return [...new Set(links.filter((link) => !holdsUserNamePart(link)))];
};
