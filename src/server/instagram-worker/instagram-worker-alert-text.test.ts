// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

import { formatWib } from "@/lib/dates/date-format";
import {
  alertSince,
  instagramWorkerAlertEmail,
  type InstagramWorkerAlertDetails,
} from "@/server/instagram-worker/instagram-worker-alert-text";

const NOW = new Date("2026-12-22T02:00:00Z");
const BASE = "https://lombakita.local";
const STALE_NEWEST = new Date("2026-12-21T11:00:00Z");
const EMPTY_RUN_STARTS = [new Date("2026-12-21T02:00:00Z"), STALE_NEWEST, NOW] as const;

const T = (at: Date): string => `${formatWib(at, "longDateTime")} WIB`;
const STATUS = `Status ada di ${BASE}/admin/reposts.`;
const ACCOUNTS = "@lomba_mahasiswa, @infolomba, @info_beasiswa dan @info.lomba.beasiswa";

const EXPECTED: { details: InstagramWorkerAlertDetails; subject: string; body: string }[] = [
  {
    details: { cause: "token_refused", runStartedAt: NOW },
    subject: "Pembaca Instagram berhenti: token ditolak",
    body: `Putaran ${T(NOW)} tidak bisa membaca akun promo karena token Instagram ditolak. Draf baru tidak akan masuk sampai token diganti di Railway. ${STATUS}`,
  },
  {
    details: { cause: "key_refused", runStartedAt: NOW },
    subject: "Pembaca Instagram berhenti: kunci Isian AI ditolak",
    body: `Putaran ${T(NOW)} tidak bisa membaca akun promo karena kunci Isian AI ditolak. Draf baru tidak akan masuk sampai kuncinya diganti di Railway. ${STATUS}`,
  },
  {
    details: { cause: "readings_failed", runStartedAt: NOW },
    subject: "Pembaca Instagram berhenti: Isian AI menolak permintaan",
    body: `Putaran ${T(NOW)} berhenti karena Isian AI menolak membaca postingan. Draf baru tidak akan masuk sampai ini selesai. Rinciannya ada di Sentry. ${STATUS}`,
  },
  {
    details: {
      cause: "config_missing",
      runStartedAt: NOW,
      problemKeys: ["INSTAGRAM_DISCOVERY_TOKEN", "ANTHROPIC_API_KEY"],
    },
    subject: "Pembaca Instagram berhenti: pengaturan belum lengkap",
    body: `Putaran ${T(NOW)} tidak berjalan karena pengaturan INSTAGRAM_DISCOVERY_TOKEN dan ANTHROPIC_API_KEY di Railway kosong atau tidak valid. Draf baru tidak akan masuk sampai pengaturannya diperbaiki di Railway. ${STATUS}`,
  },
  {
    details: { cause: "stale_run", newestRunStartedAt: STALE_NEWEST },
    subject: "Pembaca Instagram tidak berjalan lebih dari 17 jam",
    body: `Putaran terakhir dimulai ${T(STALE_NEWEST)}. Sejak itu tidak ada putaran baru, jadi draf baru tidak masuk. Periksa layanan worker di Railway. ${STATUS}`,
  },
  {
    details: { cause: "empty_runs", runStartedAts: EMPTY_RUN_STARTS },
    subject: "Pembaca Instagram 3 kali tidak menemukan postingan baru",
    body: `Putaran ${T(EMPTY_RUN_STARTS[0])}, ${T(EMPTY_RUN_STARTS[1])} dan ${T(EMPTY_RUN_STARTS[2])} tidak menemukan postingan baru dari ${ACCOUNTS}. Periksa apakah akun itu masih aktif dan token masih berlaku.`,
  },
];

describe("instagramWorkerAlertEmail", () => {
  it("words each alert as its cause needs, with the time in WIB", () => {
    for (const { details, subject, body } of EXPECTED) {
      expect(instagramWorkerAlertEmail(details, BASE)).toEqual({ subject, body });
    }

    const oneKey = instagramWorkerAlertEmail(
      {
        cause: "config_missing",
        runStartedAt: NOW,
        problemKeys: ["INSTAGRAM_BUSINESS_ACCOUNT_ID"],
      },
      BASE,
    );
    expect(oneKey.body).toContain("pengaturan INSTAGRAM_BUSINESS_ACCOUNT_ID di Railway");
  });

  it("dates an alert from the run it is about", () => {
    expect(alertSince({ cause: "token_refused", runStartedAt: NOW })).toEqual(NOW);
    expect(alertSince({ cause: "stale_run", newestRunStartedAt: STALE_NEWEST })).toEqual(
      STALE_NEWEST,
    );
    expect(alertSince({ cause: "empty_runs", runStartedAts: EMPTY_RUN_STARTS })).toEqual(
      EMPTY_RUN_STARTS[0],
    );
  });

  it("writes no em dash and no en dash", () => {
    for (const { details } of EXPECTED) {
      const { subject, body } = instagramWorkerAlertEmail(details, BASE);

      expect(`${subject}${body}`).not.toMatch(/[\u2014\u2013]/);
    }
  });
});
