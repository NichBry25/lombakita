// Facts of the source that a claim compares an organiser against, so no editor changes them while a
// claim stands against the repost. The server refuses a changed value and the form shows them
// read-only, both from this one list.
export const SOURCE_FIELDS_LOCKED_BY_CLAIM: readonly string[] = [
  "organizerWebsiteUrl",
  "sourcePlatform",
  "sourcePlatformOther",
  "sourceAccount",
  "originalPostUrl",
];

export const SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE =
  "Kolom ini terkunci selama ada klaim atas info lomba ini.";

export const STAFF_TAKEDOWN_LINKS_HELP =
  "Tautan repost ini langsung bebas dipakai lagi, kecuali repost ini sudah diklaim atau ada permintaan penurunan yang masih menunggu.";
