import { formatWibDateStamp } from "@/lib/dates/date-format";

export const FEE_RULE_NOTICE_DAYS = 14;

export const FEE_RULE_START_TOO_EARLY_MESSAGE =
  "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.";

const DAY_MS = 24 * 60 * 60 * 1000;

// The WIB calendar date of the first day a rule saved at `now` may start. It is 15 days out because
// a save at any hour of today still has to leave 14 full days before 00:00 WIB of the start date.
export const earliestFeeRuleStartDate = (now: Date): string =>
  formatWibDateStamp(new Date(now.getTime() + (FEE_RULE_NOTICE_DAYS + 1) * DAY_MS));
