/*
 * The routes shell-content.mjs measures, and the body text it looks for on each.
 *
 * A separate module from the check itself so a test can import the table without running the
 * check — `shell-content.mjs` fetches pages at import time, so importing it to read a constant
 * would execute a whole measurement run. `indexable-routes.test.ts` asserts this table covers the
 * indexable set declared in `src/config/indexable-routes.ts`, which is what stops a page being
 * added to that set and silently skipping the check (Rule 38: an instrument declares its subject
 * as data and refuses what it cannot classify).
 *
 * THE NEEDLE DISCIPLINE, which is the part that is easy to get wrong twice.
 *
 *   Not chrome. The site header and footer are in the shell of even a fully streaming page — that
 *   is exactly what a broken page serves — so a needle taken from them passes on the pages this
 *   check exists to catch. `Informasi`, the footer heading, is in the footer of all seven and would
 *   have been a natural, useless choice.
 *
 *   Not the `<title>`. It is in the head, so it is in the shell for the same reason. The
 *   competition detail needle WAS the competition's title, and it stayed green while that route
 *   served its entire body from a hidden container. The Rule 36 probe found it.
 *
 *   Contiguous in the markup. React separates an interpolated value from adjacent literal text
 *   with a `<!-- -->` marker, and the brand marker wraps words of the landing hero in a `<span>`,
 *   so neither of those headings matches as a substring however correct the page is.
 *
 * The same discipline holds for the needle of the English address, `english`.
 */
export const INDEXABLE_SHELL_ROUTES = [
  {
    path: "/",
    // The organiser call to action heading rather than the hero: the `<h1>` wraps two words in a `<span>` for the brand marker, so its text is not contiguous, and this section renders for every visitor.
    needle: "Tambahkan lomba yang Anda kelola atau temukan",
    label: "the organiser call to action heading",
    english: {
      needle: "Add a competition you run or have found",
      label: "the English organiser call to action heading",
    },
  },
  {
    path: "/competitions",
    needle: "Seed Hackathon Nusantara",
    label: "a seeded competition in the listing",
    english: {
      needle: "Seed Hackathon Nusantara",
      label: "a seeded competition in the English listing",
    },
  },
  {
    path: "/competitions/seed-academy/seed-open",
    // NOT the competition's title — see the head note. A section heading is body and only body.
    // Not "Ketentuan" either: the footer's "Syarat dan Ketentuan" link carries it on every page.
    needle: "Linimasa",
    label: "the competition's Linimasa heading",
    english: { needle: "Timeline", label: "the competition's Timeline heading" },
  },
  {
    path: "/institution/seed-academy",
    // Not "Profil <name>": that heading interpolates the organizer's name, so React splits it.
    needle: "Hubungi penyelenggara",
    label: "the organizer's contact heading",
    english: { needle: "Contact the organizer", label: "the English contact heading" },
  },
  {
    path: "/kontak",
    needle: "Hal yang diurus penyelenggara lomba",
    label: "the organiser responsibilities heading",
    english: {
      needle: "What competition organizers handle",
      label: "the English organiser responsibilities heading",
    },
  },
  {
    path: "/syarat-ketentuan",
    needle: "1. Tentang layanan ini",
    label: "the terms' first clause",
    english: { needle: "1. About this service", label: "the English terms' first clause" },
  },
  {
    path: "/kebijakan-privasi",
    needle: "1. Siapa yang mengelola data Anda",
    label: "the privacy policy's first clause",
    english: {
      needle: "1. Who manages your data",
      label: "the English privacy policy's first clause",
    },
  },
  {
    path: "/tentang",
    needle: "Cara mendaftar lomba",
    label: "the how-to-register heading",
    english: {
      needle: "How to register for a competition",
      label: "the English how-to-register heading",
    },
  },
  {
    path: "/panduan",
    needle: "Pedoman lomba",
    label: "the guidelines heading",
    english: { needle: "Competition guidelines", label: "the English guidelines heading" },
  },
];

/**
 * A representative URL for each indexable route family, in the shape the config declares.
 *
 * The two dynamic families are seeded fixtures rather than patterns, because the check has to
 * fetch a real page. This mapping is what lets the coverage test compare a table of concrete URLs
 * against a config that names families.
 */
export const DYNAMIC_FAMILY_FIXTURES = {
  "/competitions/[institutionSlug]/[slug]": "/competitions/seed-academy/seed-open",
  "/institution/[institutionSlug]": "/institution/seed-academy",
};

/**
 * The dynamic families `shell-content.mjs` samples out of the published sitemap.
 *
 * Here rather than in the check because the probe has to know HOW MANY families the check reports
 * on: its "only the mutated subject failed" arithmetic counts the check's `ok` lines, and a
 * hand-maintained copy of that number desyncs the moment a third family is added — silently, and
 * in the direction that makes every probe report NOT PROVEN.
 */
export const SITEMAP_URL_FAMILIES = [
  { name: "competition detail", matches: (path) => /^\/competitions\/[^/]+\/[^/]+$/.test(path) },
  { name: "organizer page", matches: (path) => /^\/institution\/[^/]+$/.test(path) },
];
