import { repostLinkKey } from "@/server/reposts/repost-link-key";

// The key of a link has no leading www, so www.whatsapp.com reads as whatsapp.com.
const WHATSAPP_HOSTS = new Set(["wa.me", "api.whatsapp.com", "web.whatsapp.com", "whatsapp.com"]);
const WHATSAPP_CHAT_FIRST_PARTS = new Set(["message", "qr", "send"]);
const WHATSAPP_NUMBER_SEPARATORS = /[\s.()[\]+-]/g;
// A shorter number, such as that of a product, is no phone number.
const PHONE_NUMBER = /^\d{8,}$/;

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

// A stored link key has no scheme, so it is read with one added.
const parseAddressOrKey = (link: string): URL | null => {
  const key = repostLinkKey(link) ?? repostLinkKey(`https://${link}`);
  return key === null ? null : new URL(`https://${key}`);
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
  const digits = beforeQuery.replace(WHATSAPP_NUMBER_SEPARATORS, "");
  return PHONE_NUMBER.test(digits);
};

const isWhatsAppChat = (url: URL, host: string, pathParts: readonly string[]): boolean => {
  if (host === "wa.link") return true;
  if (!WHATSAPP_HOSTS.has(host)) return false;

  const firstPart = pathParts[0] ?? "";
  if (host === "whatsapp.com" && firstPart === "channel") return false;
  const parameterNames = [...url.searchParams.keys()];
  if (parameterNames.some((name) => name.toLowerCase() === "phone")) return true;
  return WHATSAPP_CHAT_FIRST_PARTS.has(firstPart) || pathParts.some(isPhoneNumberPart);
};

const isInstagramAccountName = (part: string): boolean =>
  INSTAGRAM_ACCOUNT_NAME.test(part) && !INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE.has(part);

const isInstagramProfile = (host: string, pathParts: readonly string[]): boolean => {
  const isInstagram = INSTAGRAM_HOSTS.some((one) => host === one || host.endsWith(`.${one}`));
  const [firstPart = "", secondPart = "", ...rest] = pathParts;
  if (!isInstagram || rest.length > 0) return false;
  if (firstPart === "_u" && secondPart !== "") return isInstagramAccountName(secondPart);
  if (!isInstagramAccountName(firstPart)) return false;
  return secondPart === "" || INSTAGRAM_PAGES_OF_AN_ACCOUNT.has(secondPart);
};

// A part that begins with + and joinchat invite into a group.
const isTelegramAccount = (host: string, pathParts: readonly string[]): boolean => {
  const [firstPart, secondPart, ...rest] = pathParts;
  if (!TELEGRAM_HOSTS.has(host) || firstPart === undefined || rest.length > 0) return false;
  if (secondPart !== undefined) return firstPart === "s";
  return !firstPart.startsWith("+") && firstPart !== "joinchat";
};

const isLineContact = (host: string, pathParts: readonly string[]): boolean => {
  const contactParts = pathParts[0] === "r" ? pathParts.slice(1) : pathParts;
  const [first, second, code, ...rest] = contactParts;
  const isContactPath = first === "ti" && second === "p" && code !== undefined;
  return host === "line.me" && isContactPath && rest.length === 0;
};

const isMessengerChat = (host: string, pathParts: readonly string[]): boolean =>
  host === "m.me" && pathParts.length === 1;

/**
 * True for a web address or a stored link key that leads to a person or a profile and not to one
 * lomba. Such a link can hold a phone number or a name, and two lomba can share it.
 */
export const isPersonLink = (link: string): boolean => {
  const url = parseAddressOrKey(link);
  if (url === null) return false;

  const host = url.hostname.replace(/\.$/, "");
  const pathParts = comparablePathParts(url);
  if (host === "ig.me") return true;
  return (
    isWhatsAppChat(url, host, pathParts) ||
    isInstagramProfile(host, pathParts) ||
    isTelegramAccount(host, pathParts) ||
    isLineContact(host, pathParts) ||
    isMessengerChat(host, pathParts)
  );
};
