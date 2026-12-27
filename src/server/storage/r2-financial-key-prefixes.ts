// Object-storage prefixes that hold payment evidence. They live apart from r2-key-prefixes.ts so that
// a purge path reaches one only by naming it. The only one that does is payment-proof-purge.ts, which
// deletes proof files that were never sent. DEC-0133.

/** Bukti transfer images, recorded on rows DEC-0133 forbids deleting. */
export const R2_PREFIX_PAYMENT_PROOFS = "payment-proofs/{competitionId}/{paymentId}/";

/** The institution's QRIS image, recorded on its payment-instructions row. */
export const R2_PREFIX_PAYMENT_INSTRUCTIONS = "payment-instructions/{institutionId}/";
