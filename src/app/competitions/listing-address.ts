// The listing address with its filters, kept for this browser tab so the back arrow on a
// competition page returns to the filtered list instead of a reset one.
const LISTING_ADDRESS_KEY = "lk:competitions-listing-address";

export function rememberListingAddress(href: string): void {
  try {
    window.sessionStorage.setItem(LISTING_ADDRESS_KEY, href);
  } catch {
    // Storage can be blocked (private mode, quota). The back arrow then opens the plain listing.
  }
}

export function readListingAddress(): string | null {
  try {
    const href = window.sessionStorage.getItem(LISTING_ADDRESS_KEY);
    return href?.startsWith("/competitions") ? href : null;
  } catch {
    return null;
  }
}
