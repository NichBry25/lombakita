// The tabs of one registration's page, kept in the address as ?tab=.
export const REGISTRATION_TAB_QUERY_KEY = "tab";

export const REGISTRATION_TAB_IDS = [
  "pendaftaran",
  "pembayaran-dokumen",
  "karya",
  "hasil",
] as const;

export type RegistrationTabId = (typeof REGISTRATION_TAB_IDS)[number];

/** The address of one tab of a registration's page. */
export const registrationTabHrefOf = (registrationId: string, tabId: RegistrationTabId): string =>
  `/candidate-dashboard/registrations/${registrationId}?${REGISTRATION_TAB_QUERY_KEY}=${tabId}`;
