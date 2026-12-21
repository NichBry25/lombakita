import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-alert-text");

import { formatWib } from "@/lib/dates/date-format";
import { PROMO_INSTAGRAM_ACCOUNTS } from "@/server/instagram-worker/instagram-promo-accounts";
import { STALE_RUN_AFTER_HOURS } from "@/server/instagram-worker/instagram-worker-run-store";

export type InstagramWorkerAlertDetails =
  | { cause: "token_refused" | "key_refused" | "readings_failed"; runStartedAt: Date }
  | { cause: "config_missing"; runStartedAt: Date; problemKeys: readonly string[] }
  | { cause: "stale_run"; newestRunStartedAt: Date }
  | { cause: "empty_runs"; runStartedAts: readonly [Date, Date, Date] };

export const alertSince = (details: InstagramWorkerAlertDetails): Date => {
  if (details.cause === "stale_run") return details.newestRunStartedAt;
  if (details.cause === "empty_runs") return details.runStartedAts[0];
  return details.runStartedAt;
};

const wibTime = (at: Date): string => `${formatWib(at, "longDateTime")} WIB`;

const joinWithDan = (items: readonly string[]): string => {
  const last = items.slice(-1).join("");
  const allButLast = items.slice(0, -1);
  if (allButLast.length === 0) return last;
  return `${allButLast.join(", ")} dan ${last}`;
};

const statusLine = (baseUrl: string): string => `Status ada di ${baseUrl}/admin/reposts.`;

const tokenRefusedEmail = (runStartedAt: Date, baseUrl: string) => ({
  subject: "Pembaca Instagram berhenti: token ditolak",
  body: `Putaran ${wibTime(runStartedAt)} tidak bisa membaca akun promo karena token Instagram ditolak. Draf baru tidak akan masuk sampai token diganti di Railway. ${statusLine(baseUrl)}`,
});

const keyRefusedEmail = (runStartedAt: Date, baseUrl: string) => ({
  subject: "Pembaca Instagram berhenti: kunci Isian AI ditolak",
  body: `Putaran ${wibTime(runStartedAt)} tidak bisa membaca akun promo karena kunci Isian AI ditolak. Draf baru tidak akan masuk sampai kuncinya diganti di Railway. ${statusLine(baseUrl)}`,
});

const readingsFailedEmail = (runStartedAt: Date, baseUrl: string) => ({
  subject: "Pembaca Instagram berhenti: Isian AI menolak permintaan",
  body: `Putaran ${wibTime(runStartedAt)} berhenti karena Isian AI menolak membaca postingan. Draf baru tidak akan masuk sampai ini selesai. Rinciannya ada di Sentry. ${statusLine(baseUrl)}`,
});

const configMissingEmail = (
  runStartedAt: Date,
  problemKeys: readonly string[],
  baseUrl: string,
) => ({
  subject: "Pembaca Instagram berhenti: pengaturan belum lengkap",
  body: `Putaran ${wibTime(runStartedAt)} tidak berjalan karena pengaturan ${joinWithDan(problemKeys)} di Railway kosong atau tidak valid. Draf baru tidak akan masuk sampai pengaturannya diperbaiki di Railway. ${statusLine(baseUrl)}`,
});

const staleRunEmail = (newestRunStartedAt: Date, baseUrl: string) => ({
  subject: `Pembaca Instagram tidak berjalan lebih dari ${STALE_RUN_AFTER_HOURS} jam`,
  body: `Putaran terakhir dimulai ${wibTime(newestRunStartedAt)}. Sejak itu tidak ada putaran baru, jadi draf baru tidak masuk. Periksa layanan worker di Railway. ${statusLine(baseUrl)}`,
});

const emptyRunsEmail = (runStartedAts: readonly [Date, Date, Date]) => {
  const [first, second, third] = runStartedAts;
  const times = `${wibTime(first)}, ${wibTime(second)} dan ${wibTime(third)}`;
  const accounts = joinWithDan(PROMO_INSTAGRAM_ACCOUNTS.map((account) => `@${account}`));
  return {
    subject: "Pembaca Instagram 3 kali tidak menemukan postingan baru",
    body: `Putaran ${times} tidak menemukan postingan baru dari ${accounts}. Periksa apakah akun itu masih aktif dan token masih berlaku.`,
  };
};

export const instagramWorkerAlertEmail = (
  details: InstagramWorkerAlertDetails,
  baseUrl: string,
): { subject: string; body: string } => {
  switch (details.cause) {
    case "token_refused":
      return tokenRefusedEmail(details.runStartedAt, baseUrl);
    case "key_refused":
      return keyRefusedEmail(details.runStartedAt, baseUrl);
    case "readings_failed":
      return readingsFailedEmail(details.runStartedAt, baseUrl);
    case "config_missing":
      return configMissingEmail(details.runStartedAt, details.problemKeys, baseUrl);
    case "stale_run":
      return staleRunEmail(details.newestRunStartedAt, baseUrl);
    case "empty_runs":
      return emptyRunsEmail(details.runStartedAts);
  }
};
