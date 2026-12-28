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
const WHATSAPP_SEND_HOSTS = new Set(["api.whatsapp.com", "web.whatsapp.com"]);
const WHATSAPP_NUMBER = /^\+?\d+$/;

// A stored link key has no scheme, so it is read with one added.
const parseAddressOrKey = (link: string): URL | null => {
  const key = repostLinkKey(link) ?? repostLinkKey(`https://${link}`);
  return key === null ? null : new URL(`https://${key}`);
};

const isInstagramProfile = (host: string, pathParts: readonly string[]): boolean => {
  const isInstagram = host === INSTAGRAM_HOST || host.endsWith(`.${INSTAGRAM_HOST}`);
  const [accountName, ...rest] = pathParts;
  if (!isInstagram || accountName === undefined || rest.length > 0) return false;
  return !INSTAGRAM_PARTS_THAT_ARE_NO_PROFILE.has(accountName.toLowerCase());
};

const isWaMeChat = ([first, second, ...rest]: readonly string[]): boolean => {
  if (first === undefined || rest.length > 0) return false;
  if (second === undefined) return WHATSAPP_NUMBER.test(first);
  return first === "message";
};

const isWhatsAppChat = (host: string, pathParts: readonly string[]): boolean => {
  if (host === "wa.link") return true;
  if (host === "wa.me") return isWaMeChat(pathParts);
  return WHATSAPP_SEND_HOSTS.has(host) && pathParts[0] === "send";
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
  return isInstagramProfile(host, pathParts) || isWhatsAppChat(host, pathParts);
};
