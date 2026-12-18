// The audit log's search and filters, read from the address so a filtered page can be shared and
// reloaded. A value the page cannot use is dropped, never guessed at.

export type AuditLogFilters = {
  q: string;
  event: string;
  actor: string;
  from: string;
  to: string;
};

export const NO_AUDIT_LOG_FILTERS: AuditLogFilters = {
  q: "",
  event: "",
  actor: "",
  from: "",
  to: "",
};

type RawParams = Record<string, string | string[] | undefined>;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const WIB_OFFSET = "+07:00";
const DAY_MS = 24 * 60 * 60 * 1000;

const firstValue = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

const dayOrEmpty = (value: string): string => (ISO_DAY.test(value) ? value : "");

export function readAuditLogFilters(params: RawParams): AuditLogFilters {
  return {
    q: firstValue(params.q),
    event: firstValue(params.peristiwa),
    actor: firstValue(params.aktor),
    from: dayOrEmpty(firstValue(params.dari)),
    to: dayOrEmpty(firstValue(params.sampai)),
  };
}

export const hasAuditLogFilters = (filters: AuditLogFilters): boolean =>
  Object.values(filters).some((value) => value !== "");

/** The address of a page of the log under these filters. Page 1 is left out of the address. */
export function auditLogHref(path: string, filters: AuditLogFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.event) params.set("peristiwa", filters.event);
  if (filters.actor) params.set("aktor", filters.actor);
  if (filters.from) params.set("dari", filters.from);
  if (filters.to) params.set("sampai", filters.to);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** The start of the `from` day in Jakarta time, the first moment the range keeps. */
export const startOfWibDay = (day: string): Date => new Date(`${day}T00:00:00${WIB_OFFSET}`);

/** The start of the day after `to` in Jakarta time, the first moment the range leaves out. */
export const endOfWibDayExclusive = (day: string): Date =>
  new Date(startOfWibDay(day).getTime() + DAY_MS);
