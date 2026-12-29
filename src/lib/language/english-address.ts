import type { AppLanguage } from "@/lib/language/app-languages";

// The request header that tells a page which language its address is in. Only the proxy writes it.
export const LANGUAGE_MARK_HEADER = "x-lombakita-language";

const ENGLISH_PREFIX = "/en";

export const PUBLIC_FAMILY_FIRST_PARTS: readonly string[] = [
  "competitions",
  "institution",
  "panduan",
  "tentang",
  "kontak",
  "tambah-lomba",
];

export const NON_PUBLIC_FIRST_PARTS: readonly string[] = [
  ".well-known",
  "admin",
  "api",
  "auth",
  "candidate-dashboard",
  "connected-apps",
  "dev",
  "finance",
  "inbox",
  "klaim",
  "mcp",
  "oauth",
  "profile",
  "recruiter-dashboard",
  "repost",
  "saved",
  "suspended",
];

export const PUBLIC_PAGES_WITHOUT_ENGLISH: readonly string[] = [
  "kebijakan-privasi",
  "syarat-ketentuan",
];

export function isEnglishAddress(path: string): boolean {
  return path === ENGLISH_PREFIX || path.startsWith(`${ENGLISH_PREFIX}/`);
}

export function hasRepeatedEnglishPrefix(path: string): boolean {
  return isEnglishAddress(path) && isEnglishAddress(path.slice(ENGLISH_PREFIX.length));
}

export function toPlainAddress(path: string): string {
  let plainPath = path;
  // A repeated prefix is removed whole, so that a redirect to the plain form is never redirected again.
  while (isEnglishAddress(plainPath)) {
    plainPath = plainPath.slice(ENGLISH_PREFIX.length) || "/";
  }
  return plainPath;
}

export function toEnglishAddress(plainPath: string): string {
  return plainPath === "/" ? ENGLISH_PREFIX : `${ENGLISH_PREFIX}${plainPath}`;
}

// The parts after /competitions: none for the list, two for a competition, three for its reviews.
function isCompetitionShape(restParts: string[]): boolean {
  if (restParts.length === 0 || restParts.length === 2) return true;
  return restParts.length === 3 && restParts[2] === "ulasan";
}

function isOrganizerShape(restParts: string[]): boolean {
  return restParts.length === 1 && restParts[0] !== "create";
}

function isNamedFirstPart(part: string): boolean {
  return (
    PUBLIC_FAMILY_FIRST_PARTS.includes(part) ||
    NON_PUBLIC_FIRST_PARTS.includes(part) ||
    PUBLIC_PAGES_WITHOUT_ENGLISH.includes(part)
  );
}

export function isPublicFamilyAddress(plainPath: string): boolean {
  if (plainPath === "/") return true;

  const [firstPart = "", ...restParts] = plainPath.slice(1).split("/");
  if (firstPart === "" || restParts.includes("")) return false;

  if (firstPart === "competitions") return isCompetitionShape(restParts);
  if (firstPart === "institution") return isOrganizerShape(restParts);
  if (restParts.length > 0) return false;

  // What is left is one part: a page of its own family, or else the name of a public profile.
  return PUBLIC_FAMILY_FIRST_PARTS.includes(firstPart) || !isNamedFirstPart(firstPart);
}

// What a page drawn in `language` writes for a link, form, redirect or return to `address`. No gate
// is asked: a page is drawn in English only where English addresses are open.
export function addressInLanguage(language: AppLanguage, address: string): string {
  const startsWithOneSlash = address.startsWith("/") && !address.startsWith("//");
  if (language !== "en" || !startsWithOneSlash) return address;

  const [path = ""] = address.split(/[?#]/, 1);
  if (isEnglishAddress(path)) return address;
  if (!isPublicFamilyAddress(path)) return address;

  const queryAndHash = address.slice(path.length);
  return `${toEnglishAddress(path)}${queryAndHash}`;
}
