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
const END_MARKS = /[.,;:!?…]+$/u;

export type PrintedLink = { at: number; link: string };

const hasKnownEnding = (address: string): boolean => {
  const [host = ""] = address.split(/[/?#]/);
  return parse(host).isIcann === true;
};

/** Each web address a text prints, in order, with where it starts. */
export const printedLinkMatchesOf = (text: string): PrintedLink[] =>
  Array.from(text.matchAll(ADDRESS_PATTERN), (match) => ({
    at: match.index,
    link: match[0].replace(END_MARKS, ""),
  })).filter(({ link }) => STARTS_AS_AN_ADDRESS.test(link) || hasKnownEnding(link));

/** The web addresses a text prints, in order, each once. */
export const printedLinksOf = (text: string): string[] => [
  ...new Set(printedLinkMatchesOf(text).map(({ link }) => link)),
];
