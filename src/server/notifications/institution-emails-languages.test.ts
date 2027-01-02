// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { serverEnv, sendEmailMock } = vi.hoisted(() => ({
  serverEnv: {
    resendApiKey: "re_test_key",
    authEmailFrom: "noreply@seed.lombakita.local",
    authUrl: "https://lombakita.local",
    appBaseUrl: "https://lombakita.local",
    emailDeliveryEnabled: true,
    appEnv: "test",
  },
  sendEmailMock: vi.fn(),
}));

vi.mock("@/config/env.server", () => ({ serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.local" } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// The jobs that word these notices are loaded without a database.
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return {
      emails: { send: sendEmailMock },
    };
  }),
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordTrustRemovedNotice } from "@/server/async/jobs/host-trust-removed";
import { noticeWordsOf } from "@/server/async/jobs/institution-tick-notice";
import { buildHostCheckTurnDownNotice } from "@/server/async/jobs/recruiter-verification-rejected";
import { wordRepostNotice } from "@/server/async/jobs/repost-notice";
import type { InstitutionTickNoticeKind } from "@/server/async/contracts";
import {
  sendHostTrustRemovedEmail,
  sendInstitutionTickNoticeEmail,
  sendRecruiterVerificationApprovedEmail,
  sendRecruiterVerificationRejectedEmail,
  sendRepostNoticeEmail,
} from "@/server/notifications/notification-email";

type SentEmail = { subject: string; lines: string[] };

type EmailCase = {
  name: string;
  send: (language: AppLanguage) => Promise<void>;
  expected: Record<AppLanguage, SentEmail>;
};

const recipient = { toEmail: "delivered@resend.dev", recipientId: "user_1" };
const base = "https://lombakita.local";

const sendTick = (kind: InstitutionTickNoticeKind, reason?: string) => (language: AppLanguage) => {
  const fillers = { name: "Kampus Uji", dueAt: undefined, reason, institutionSlug: "kampus-uji" };
  const { title, body } = noticeWordsOf(kind, fillers, language);
  return sendInstitutionTickNoticeEmail({
    ...recipient,
    title,
    body,
    institutionSlug: "kampus-uji",
    language,
  });
};

const tickLines = {
  id: `Buka halaman centang di ${base}/institution/kampus-uji/verification.`,
  en: `Open the checkmark page at ${base}/institution/kampus-uji/verification.`,
};

const tickCases: EmailCase[] = [
  {
    name: "a checkmark turned down with a note",
    send: sendTick("tick_request_turned_down", "Berkas buram"),
    expected: {
      id: {
        subject: "Permintaan centang belum disetujui",
        lines: ["Catatan staf: Berkas buram. Perbaiki lalu kirim lagi.", "", tickLines.id],
      },
      en: {
        subject: "Checkmark request not approved yet",
        lines: [
          "Staff note: Berkas buram. Fix your request, then send it again.",
          "",
          tickLines.en,
        ],
      },
    },
  },
  {
    name: "a checkmark turned down with no note",
    send: sendTick("tick_request_turned_down"),
    expected: {
      id: {
        subject: "Permintaan centang belum disetujui",
        lines: ["Periksa lagi syarat jalur yang Anda pilih lalu kirim lagi.", "", tickLines.id],
      },
      en: {
        subject: "Checkmark request not approved yet",
        lines: [
          "Check the requirements of the route you chose, then send it again.",
          "",
          tickLines.en,
        ],
      },
    },
  },
  {
    name: "a rename by staff",
    send: sendTick("renamed_by_staff", "Salah eja"),
    expected: {
      id: {
        subject: "Nama institusi diubah staf",
        lines: [
          `Nama: Kampus Uji. Alamat: ${base}/institution/kampus-uji. Alasan: Salah eja.`,
          "",
          tickLines.id,
        ],
      },
      en: {
        subject: "Institution name changed by Lombakita staff",
        lines: [
          `Name: Kampus Uji. Address: ${base}/en/institution/kampus-uji. Reason: Salah eja.`,
          "",
          tickLines.en,
        ],
      },
    },
  },
];

const dashboardLines = {
  id: `Buka dasbor Anda di ${base}/recruiter-dashboard.`,
  en: `Open your dashboard at ${base}/recruiter-dashboard.`,
};

const sendRejection =
  (resubmissionAllowed: boolean, guidelineItem?: string) => (language: AppLanguage) =>
    sendRecruiterVerificationRejectedEmail({
      ...recipient,
      rejectionReason: "Dokumen tidak jelas",
      resubmissionAllowed,
      ...(guidelineItem === undefined
        ? {}
        : {
            hostCheckTurnDown: buildHostCheckTurnDownNotice(guidelineItem, "Ada taruhan", language),
          }),
      language,
    });

const sendApproval = (path: string) => (language: AppLanguage) =>
  sendRecruiterVerificationApprovedEmail({
    ...recipient,
    title: "T",
    body: "B",
    path,
    language,
  });

const approvalCase = (name: string, path: string, addresses: Record<AppLanguage, string>) => ({
  name,
  send: sendApproval(path),
  expected: {
    id: { subject: "T", lines: ["B", "", addresses.id] },
    en: { subject: "T", lines: ["B", "", addresses.en] },
  },
});

const LAST_STEP_PATH = "/institution/kampus-uji/competitions/lomba-esai/edit?langkah=5";

const hostCases: EmailCase[] = [
  approvalCase("an approval that leads to the last step of a draft", LAST_STEP_PATH, {
    id: `${base}${LAST_STEP_PATH}`,
    en: `${base}${LAST_STEP_PATH}`,
  }),
  {
    name: "a removed trust",
    send: (language) =>
      sendHostTrustRemovedEmail({
        ...recipient,
        ...wordTrustRemovedNotice("Laporan palsu", language),
        language,
      }),
    expected: {
      id: {
        subject: "Status tepercaya Anda dicabut",
        lines: [
          "Alasan: Laporan palsu. Lomba yang sudah tayang tetap tayang. Lomba berikutnya diperiksa staf sebelum tayang.",
          "",
          dashboardLines.id,
        ],
      },
      en: {
        subject: "Your trusted status was removed",
        lines: [
          "Reason: Laporan palsu. Competitions that are live stay live. Lombakita staff check your next competition before it goes live.",
          "",
          dashboardLines.en,
        ],
      },
    },
  },
  {
    name: "a turned down check",
    send: sendRejection(false, "tanpa-judi"),
    expected: {
      id: {
        subject: "Lomba Anda belum dapat tayang",
        lines: [
          "Pedoman: Tidak ada taruhan atau perjudian dalam bentuk apa pun. Catatan staf: Ada taruhan. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.",
          "",
          dashboardLines.id,
        ],
      },
      en: {
        subject: "Your competition cannot go live yet",
        lines: [
          "Guideline: There is no betting or gambling in any form. Staff note: Ada taruhan. Fix the draft, then send it again in the step “Review and publish”.",
          "",
          dashboardLines.en,
        ],
      },
    },
  },
  {
    name: "a rejected request that may be sent again",
    send: sendRejection(true),
    expected: {
      id: {
        subject: "Permohonan penyelenggara terverifikasi ditolak",
        lines: [
          "Permohonan Anda untuk menjadi penyelenggara terverifikasi ditolak.",
          "",
          "Alasan: Dokumen tidak jelas",
          "",
          "Perbarui data dan dokumen Anda di dasbor penyelenggara, lalu ajukan ulang.",
          "",
          dashboardLines.id,
        ],
      },
      en: {
        subject: "Verified organizer request rejected",
        lines: [
          "Your request to become a verified organizer was rejected.",
          "",
          "Reason: Dokumen tidak jelas",
          "",
          "Update your details and documents in the Organizer Dashboard, then send a new request.",
          "",
          dashboardLines.en,
        ],
      },
    },
  },
  {
    name: "a rejected request that is final",
    send: sendRejection(false),
    expected: {
      id: {
        subject: "Permohonan penyelenggara terverifikasi ditolak",
        lines: [
          "Permohonan Anda untuk menjadi penyelenggara terverifikasi ditolak.",
          "",
          "Alasan: Dokumen tidak jelas",
          "",
          "Akun Anda tidak dapat mengirim permohonan baru. Hubungi tim dukungan jika Anda merasa keputusan ini keliru.",
          "",
          dashboardLines.id,
        ],
      },
      en: {
        subject: "Verified organizer request rejected",
        lines: [
          "Your request to become a verified organizer was rejected.",
          "",
          "Reason: Dokumen tidak jelas",
          "",
          "Your account cannot send a new request. Contact Lombakita staff through the Contact page if you think this decision is a mistake.",
          "",
          dashboardLines.en,
        ],
      },
    },
  },
  approvalCase("an approval that points to a live competition", "/competitions/budi/esai", {
    id: `${base}/competitions/budi/esai`,
    en: `${base}/en/competitions/budi/esai`,
  }),
  approvalCase("an approval that points to a draft", "/institution/budi/competitions/esai", {
    id: `${base}/institution/budi/competitions/esai`,
    en: `${base}/institution/budi/competitions/esai`,
  }),
  approvalCase("an approval that points to the dashboard", "/recruiter-dashboard", {
    id: `${base}/recruiter-dashboard`,
    en: `${base}/recruiter-dashboard`,
  }),
];

const sendRepost = (kind: "poster_taken_down" | "claimant_refused") => (language: AppLanguage) => {
  const facts = { competitionTitle: "Lomba Esai", takenDownReason: "Duplikat", note: undefined };
  return sendRepostNoticeEmail({
    ...recipient,
    ...wordRepostNotice(kind, facts, language),
    language,
  });
};

const repostCases: EmailCase[] = [
  {
    name: "a takedown to the poster",
    send: sendRepost("poster_taken_down"),
    expected: {
      id: {
        subject: "Repost Anda sudah diturunkan",
        lines: [
          "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat.",
          "",
          `Lihat repost Anda di ${base}/repost.`,
        ],
      },
      en: {
        subject: "Your repost has been taken down",
        lines: [
          "Lomba Esai is no longer shown on Lombakita. Reason: Duplikat.",
          "",
          `See your reposts at ${base}/repost.`,
        ],
      },
    },
  },
  {
    name: "a refusal to the claimant",
    send: sendRepost("claimant_refused"),
    expected: {
      id: {
        subject: "Klaim lomba Anda ditolak",
        lines: [
          "Staf menolak klaim atas Lomba Esai.",
          "",
          `Lihat pemberitahuan Anda di ${base}/inbox.`,
        ],
      },
      en: {
        subject: "Your competition claim was rejected",
        lines: [
          "Lombakita staff rejected your claim to Lomba Esai.",
          "",
          `See your notices at ${base}/inbox.`,
        ],
      },
    },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
});

describe.each(["id", "en"] as const)(
  "an email about an institution or a repost in %s",
  (language) => {
    it.each([...tickCases, ...hostCases, ...repostCases])(
      "words $name",
      async ({ send, expected }) => {
        await send(language);

        expect(sendEmailMock).toHaveBeenCalledTimes(1);
        const { subject, text } = sendEmailMock.mock.calls[0]![0] as {
          subject: string;
          text: string;
        };
        expect(subject).toBe(expected[language].subject);
        expect(text).toBe(expected[language].lines.join("\n"));
      },
    );
  },
);
