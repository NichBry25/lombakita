const DAY_MS = 24 * 60 * 60 * 1000;

// The two ages differ so that a send and the daily clean-up never act on the same file: a file is
// refused at the send a full day before the clean-up may delete it.
export const SENDABLE_PAYMENT_PROOF_MAX_AGE_MS = 6 * DAY_MS;
export const UNSENT_PAYMENT_PROOF_PURGE_AGE_MS = 7 * DAY_MS;

// A file stored before this was uploaded while the privacy page promised to keep it, and a replaced
// proof from before the attempt history may be named by no row. A deletion cannot be undone, so the
// clean-up leaves such a file. This day must stand after the day the privacy sentence goes live, and
// the privacy page names it.
export const PAYMENT_PROOF_PURGE_START = new Date("2027-01-18T00:00:00+07:00");
