const HELD_PAYMENTS_PATH = "/finance/payments/tertahan";

// The rows each of the two lists shows, as address pairs. Only a choice the address holds is in it.
export type ChosenRows = readonly (readonly [string, string])[];

/** The held payments address for a search, with the rows of both lists kept and both pages at 1. */
export const heldPaymentsHref = (query: string, chosenRows: ChosenRows): string => {
  const params = new URLSearchParams(query === "" ? [] : [["q", query]]);
  for (const [key, value] of chosenRows) params.append(key, value);
  const text = params.toString();
  return text ? `${HELD_PAYMENTS_PATH}?${text}` : HELD_PAYMENTS_PATH;
};
