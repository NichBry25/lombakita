import type { AppLanguage } from "./app-languages";
import { isPublicFamilyAddress, toEnglishAddress } from "./english-address";
import { areEnglishAddressesOpen } from "./english-address-gate";

// The addresses a search engine is told about for one page. A page without `en` has one address.
export type SearchAddresses = { id: string; en?: string };

export function searchAddressesOf(plainPath: string): SearchAddresses {
  const hasEnglishAddress = areEnglishAddressesOpen() && isPublicFamilyAddress(plainPath);
  if (!hasEnglishAddress) return { id: plainPath };

  return { id: plainPath, en: toEnglishAddress(plainPath) };
}

// The `alternates` of the metadata of a page that is drawn in `language`.
export function searchAlternatesOf(plainPath: string, language: AppLanguage) {
  const { id, en } = searchAddressesOf(plainPath);
  if (en === undefined) return { canonical: id };

  return {
    canonical: language === "en" ? en : id,
    languages: { id, en, "x-default": id },
  };
}
