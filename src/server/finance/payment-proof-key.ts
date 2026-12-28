import { isUuidShaped } from "@/lib/text/uuid-shape";

// The one shape of a transfer proof key: the payment's prefix, then one lower-case UUID. The send and
// the daily clean-up both ask here, because the clean-up compares rows and stored keys as exact text.
export const isProofKeyShaped = (fileKey: string, paymentPrefix: string): boolean => {
  if (!fileKey.startsWith(paymentPrefix)) return false;
  const fileName = fileKey.slice(paymentPrefix.length);
  return isUuidShaped(fileName) && fileName === fileName.toLowerCase();
};
