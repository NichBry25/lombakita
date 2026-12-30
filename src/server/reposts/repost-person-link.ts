import { repostLinkKey } from "@/server/reposts/repost-link-key";

// The key of a link has no leading www, so www.whatsapp.com reads as whatsapp.com.
const WHATSAPP_HOSTS = new Set(["wa.me", "api.whatsapp.com", "web.whatsapp.com", "whatsapp.com"]);
const WHATSAPP_CHAT_FIRST_PARTS = new Set(["message", "qr", "send"]);
const PHONE_NUMBER_SEPARATORS = /[\s.()[\]+\-\u2010-\u2015]/g;
// A shorter number, such as that of a product, is no phone number.
const PHONE_NUMBER = /^\d{8,}$/;
const PHONE_NUMBER_AT_START = /^\d{8,}/;

const INSTAGRAM_HOSTS = ["instagram.com", "instagr.am"];
const INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "stories",
  "explore",
]);
const INSTAGRAM_PAGES_OF_AN_ACCOUNT = new Set(["reels", "tagged", "posts"]);
const INSTAGRAM_ACCOUNT_NAME = /^[a-z0-9._]+$/;

const TELEGRAM_HOSTS = new Set(["t.me", "telegram.me"]);
// The first part of a Telegram path whose second part names a person or an account.
const TELEGRAM_PATHS_TO_AN_ACCOUNT = new Set(["s", "contact", "m"]);

// These hosts send the visitor on to the address in their u parameter.
const LINK_WRAPPER_HOSTS = new Set(["l.instagram.com", "l.wl.co"]);

// A stored link key has no scheme, so it is read with one added.
const parseAddressOrKey = (link: string): URL | null => {
  const key = repostLinkKey(link) ?? repostLinkKey(`https://${link}`);
  if (key === null) return null;

  // The key of "https://www./" names no site, so it cannot be read as an address again.
  try {
    return new URL(`https://${key}`);
  } catch {
    return null;
  }
};

// A part with a broken escape is read as it stands.
const decodedPathPart = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

const comparablePathParts = (url: URL): string[] => {
  const writtenParts = url.pathname.split("/").filter((part) => part !== "");
  return writtenParts.map((part) => decodedPathPart(part).toLowerCase());
};

const isPhoneNumberPart = (part: string): boolean => {
  // A link written by hand can join its query to the number with &.
  const [beforeQuery = ""] = part.split("&");
  const digits = beforeQuery.replace(PHONE_NUMBER_SEPARATORS, "");
  return PHONE_NUMBER.test(digits);
};

// A WhatsApp path can hold text behind its number, so the digits at the start decide.
const startsWithPhoneNumber = (part: string): boolean =>
  PHONE_NUMBER_AT_START.test(part.replace(PHONE_NUMBER_SEPARATORS, ""));

const isWhatsAppChat = (url: URL, host: string, pathParts: readonly string[]): boolean => {
  if (host === "wa.link") return true;
  if (!WHATSAPP_HOSTS.has(host)) return false;

  const firstPart = pathParts[0] ?? "";
  if (host === "whatsapp.com" && firstPart === "channel") return false;
  const parameterNames = [...url.searchParams.keys()];
  if (parameterNames.some((name) => name.toLowerCase() === "phone")) return true;
  return WHATSAPP_CHAT_FIRST_PARTS.has(firstPart) || pathParts.some(startsWithPhoneNumber);
};

const isInstagramAccountName = (part: string): boolean =>
  INSTAGRAM_ACCOUNT_NAME.test(part) && !INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE.has(part);

const isInstagramHost = (host: string): boolean =>
  INSTAGRAM_HOSTS.some((one) => host === one || host.endsWith(`.${one}`));

const isInstagramProfile = (host: string, pathParts: readonly string[]): boolean => {
  const [firstPart = "", secondPart = "", ...rest] = pathParts;
  if (!isInstagramHost(host) || rest.length > 0) return false;
  const namesAccountSecond = firstPart === "_u" || firstPart === "stories";
  if (namesAccountSecond && secondPart !== "") return isInstagramAccountName(secondPart);
  if (!isInstagramAccountName(firstPart)) return false;
  return secondPart === "" || INSTAGRAM_PAGES_OF_AN_ACCOUNT.has(secondPart);
};

const isInstagramChat = (host: string, pathParts: readonly string[]): boolean => {
  const [first, second, thread, ...rest] = pathParts;
  const isThreadPath = first === "direct" && second === "t" && thread !== undefined;
  return isInstagramHost(host) && isThreadPath && rest.length === 0;
};

// A part that begins with + invites into a group, unless a phone number stands behind the plus.
// joinchat invites into a group as well.
const isTelegramAccount = (host: string, pathParts: readonly string[]): boolean => {
  const [firstPart, secondPart, ...rest] = pathParts;
  if (!TELEGRAM_HOSTS.has(host) || firstPart === undefined || rest.length > 0) return false;
  if (secondPart !== undefined) return TELEGRAM_PATHS_TO_AN_ACCOUNT.has(firstPart);
  if (firstPart.startsWith("+")) return isPhoneNumberPart(firstPart);
  return firstPart !== "joinchat";
};

const isLineContactPath = (pathParts: readonly string[]): boolean => {
  const contactParts = pathParts[0] === "r" ? pathParts.slice(1) : pathParts;
  const [first, second, third, ...rest] = contactParts;
  if (first === "ti") return second === "p" && third !== undefined && rest.length === 0;
  return first === "oamessage" && second !== undefined && third === undefined;
};

const isLineContact = (host: string, pathParts: readonly string[]): boolean => {
  if (host === "lin.ee" || host === "page.line.me") return pathParts.length === 1;
  return host === "line.me" && isLineContactPath(pathParts);
};

const isMessengerChat = (host: string, pathParts: readonly string[]): boolean => {
  const [first, second, third, ...rest] = pathParts;
  if (host === "m.me") return pathParts.length === 1;
  if (host === "messenger.com") return first === "t" && second !== undefined && third === undefined;
  const isFacebookThread = first === "messages" && second === "t" && third !== undefined;
  return host === "facebook.com" && isFacebookThread && rest.length === 0;
};

const hostOf = (url: URL): string => url.hostname.replace(/\.$/, "");

const addressBehindWrapper = (url: URL): URL | null => {
  const host = hostOf(url);
  if (!LINK_WRAPPER_HOSTS.has(host)) return null;
  const address = url.searchParams.get("u");
  return address === null ? null : parseAddressOrKey(address);
};

const leadsToPerson = (url: URL): boolean => {
  const host = hostOf(url);
  const pathParts = comparablePathParts(url);
  if (host === "ig.me") return true;
  return (
    isWhatsAppChat(url, host, pathParts) ||
    isInstagramProfile(host, pathParts) ||
    isInstagramChat(host, pathParts) ||
    isTelegramAccount(host, pathParts) ||
    isLineContact(host, pathParts) ||
    isMessengerChat(host, pathParts)
  );
};

// A wrapper link of Instagram or WhatsApp is read by the address it carries.
const readLinkTarget = (link: string): URL | null => {
  const url = parseAddressOrKey(link);
  if (url === null) return null;

  const carriedAddress = addressBehindWrapper(url);
  return carriedAddress ?? url;
};

/**
 * True for a web address or a stored link key that leads to a person or a profile and not to one
 * lomba. Such a link can hold a phone number or a name, and two lomba can share it. A wrapper link
 * of Instagram or WhatsApp is judged by the address it carries.
 */
export const isPersonLink = (link: string): boolean => {
  const target = readLinkTarget(link);
  return target !== null && leadsToPerson(target);
};

/**
 * True for a web address or a stored link key that opens a WhatsApp chat. A wrapper link is judged
 * by the address it carries.
 */
export const isWhatsAppChatLink = (link: string): boolean => {
  const target = readLinkTarget(link);
  if (target === null) return false;

  return isWhatsAppChat(target, hostOf(target), comparablePathParts(target));
};
