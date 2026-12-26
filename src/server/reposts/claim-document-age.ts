const DAY_MS = 24 * 60 * 60 * 1000;

// The two ages differ so that an attach and the daily purge never act on the same file: a file is
// refused at the attach a full day before the purge may delete it.
export const ATTACHABLE_CLAIM_DOCUMENT_MAX_AGE_MS = 6 * DAY_MS;
export const UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS = 7 * DAY_MS;

// A file stored before this was uploaded while the privacy page promised to keep it, and a deletion
// cannot be undone, so the purge leaves it. This day must stand after the day the privacy sentence
// goes live, and the privacy page names it.
export const CLAIM_DOCUMENT_PURGE_START = new Date("2027-01-04T00:00:00+07:00");
