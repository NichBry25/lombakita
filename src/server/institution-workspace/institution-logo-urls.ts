import { resolveInstitutionMediaUrl } from "./institution-media-urls";

// Each institution's logo key becomes one signed address, shared by every card that shows it.
export const resolveLogoUrls = async (
  keys: (string | null)[],
): Promise<Map<string, string | null>> => {
  const uniqueKeys = [...new Set(keys.filter((key): key is string => key !== null))];
  const urls = await Promise.all(uniqueKeys.map((key) => resolveInstitutionMediaUrl(key)));
  return new Map(uniqueKeys.map((key, index) => [key, urls[index] ?? null]));
};

export const logoUrlOf = (
  logoUrls: Map<string, string | null>,
  key: string | null,
): string | null => (key === null ? null : (logoUrls.get(key) ?? null));
