import { repostLinkKey } from "@/server/reposts/repost-link-key";

const INSTAGRAM_HOST = "instagram.com";
const INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "stories",
  "explore",
]);
const INSTAGRAM_ACCOUNT_NAME = /^[a-z0-9._]+$/i;
const WHATSAPP_SEND_HOSTS = new Set(["api.whatsapp.com", "web.whatsapp.com"]);
// The key of a link has no leading www, so www.whatsapp.com reads as whatsapp.com.
const WHATSAPP_PHONE_PARAMETER_HOSTS = new Set([
  "wa.me",
  "api.whatsapp.com",
  "web.whatsapp.com",
  "whatsapp.com",
]);
const WHATSAPP_NUMBER_SEPARATORS = /[\s.()[\]+-]/g;
const DIGITS_ONLY = /^\d+$/;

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

const isInstagramProfile = (host: string, pathParts: readonly string[]): boolean => {
  const isInstagram = host === INSTAGRAM_HOST || host.endsWith(`.${INSTAGRAM_HOST}`);
  const [firstPart, ...rest] = pathParts;
  if (!isInstagram || firstPart === undefined || rest.length > 0) return false;
  const accountName = decodedPathPart(firstPart);
  if (!INSTAGRAM_ACCOUNT_NAME.test(accountName)) return false;
  return !INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE.has(accountName.toLowerCase());
};

const isPhoneNumberPart = (part: string): boolean => {
  const digits = decodedPathPart(part).replace(WHATSAPP_NUMBER_SEPARATORS, "");
  return DIGITS_ONLY.test(digits);
};

const isWaMeChat = ([first, second, ...rest]: readonly string[]): boolean => {
  if (first === undefined || rest.length > 0) return false;
  if (second === undefined) return isPhoneNumberPart(first);
  return first === "message" || first === "qr";
};

const isWhatsAppChat = (url: URL, host: string, pathParts: readonly string[]): boolean => {
  if (host === "wa.link") return true;
  if (WHATSAPP_PHONE_PARAMETER_HOSTS.has(host) && url.searchParams.has("phone")) return true;
  if (host === "wa.me") return isWaMeChat(pathParts);
  return WHATSAPP_SEND_HOSTS.has(host) && pathParts[0]?.toLowerCase() === "send";
};

/**
 * True for a web address or a stored link key that leads to a person or a profile and not to one
 * lomba. Such a link can hold a phone number or a name, and two lomba can share it.
 */
export const isPersonLink = (link: string): boolean => {
  const url = parseAddressOrKey(link);
  if (url === null) return false;

  const host = url.hostname.replace(/\.$/, "");
  const pathParts = url.pathname.split("/").filter((part) => part !== "");
  if (host === "ig.me") return true;
  return isInstagramProfile(host, pathParts) || isWhatsAppChat(url, host, pathParts);
};
