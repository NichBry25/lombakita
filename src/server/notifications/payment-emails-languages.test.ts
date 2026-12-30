// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { serverEnv, sendEmailMock } = vi.hoisted(() => ({
  serverEnv: {
    resendApiKey: "re_test_key",
    authEmailFrom: "noreply@seed.lombakita.local",
    authUrl: "https://lombakita.local",
    appBaseUrl: undefined as string | undefined,
    emailDeliveryEnabled: true,
    appEnv: "test",
  },
  sendEmailMock: vi.fn(),
}));

vi.mock("@/config/env.server", () => ({ serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.local" } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// The fee job words the notice of a fee change and is loaded without a database.
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: sendEmailMock },
  })),
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import {
  wordCanceledFeeChangeNotice,
  wordScheduledNotice,
} from "@/server/async/jobs/fee-rule-change-notice";
import type { FinanceFeeRuleRecord } from "@/server/db/schema";
import {
  sendFeeRuleChangeEmail,
  sendPaymentOutcomeEmail,
  sendPaymentProofSubmittedEmail,
} from "@/server/notifications/notification-email";

type SentEmail = { subject: string; lines: string[] };

type EmailCase = {
  name: string;
  send: (language: AppLanguage) => Promise<void>;
  expected: Record<AppLanguage, SentEmail>;
};

const recipient = { toEmail: "delivered@resend.dev", recipientId: "user_1" };
const base = "https://lombakita.local";
const amounts = { id: "Rp\u00a0150.000", en: "Rp\u00a0150,000" };

const reviewUrl = `${base}/institution/lk-univ/competitions/robot/payments`;

const proofCases: EmailCase[] = [
  {
    name: "a new proof",
    send: (language) =>
      sendPaymentProofSubmittedEmail({
        ...recipient,
        competitionTitle: "Robot",
        institutionSlug: "lk-univ",
        competitionSlug: "robot",
        senderDisplayName: "Sari",
        amount: amounts[language],
        language,
      }),
    expected: {
      id: {
        subject: "Bukti transfer baru untuk Robot",
        lines: [
          `Sari mengirim bukti transfer sebesar ${amounts.id} untuk Robot.`,
          "",
          "Cocokkan dengan mutasi rekening lembaga Anda sebelum memberi keputusan. Dana peserta masuk langsung ke rekening Anda, bukan ke Lombakita.",
          "",
          `Tinjau di ${reviewUrl}.`,
        ],
      },
      en: {
        subject: "New proof of transfer for Robot",
        lines: [
          `Sari sent a proof of transfer of ${amounts.en} for Robot.`,
          "",
          "Compare it with your institution's account statement before you decide. Participants' money goes straight into your institution's account, not to Lombakita.",
          "",
          `Review it at ${reviewUrl}.`,
        ],
      },
    },
  },
];

type OutcomeOptions = Parameters<typeof sendPaymentOutcomeEmail>[0];

const outcomeCase = (
  name: string,
  options: Pick<OutcomeOptions, "outcome"> & Partial<OutcomeOptions>,
  expected: Record<AppLanguage, SentEmail>,
): EmailCase => ({
  name,
  send: (language) =>
    sendPaymentOutcomeEmail({
      ...recipient,
      competitionTitle: "Robot",
      rejectionReason: null,
      resubmissionAllowed: null,
      amount: amounts[language],
      ...options,
      language,
    }),
  expected,
});

const lastLine = {
  id: `Buka pendaftaran Anda di ${base}/candidate-dashboard/registrations.`,
  en: `Open your registrations at ${base}/candidate-dashboard/registrations.`,
};

const outcomeEmail = (
  subjects: Record<AppLanguage, string>,
  bodies: Record<AppLanguage, string[]>,
): Record<AppLanguage, SentEmail> => ({
  id: { subject: subjects.id, lines: [...bodies.id, "", lastLine.id] },
  en: { subject: subjects.en, lines: [...bodies.en, "", lastLine.en] },
});

const verifiedSubjects = {
  id: "Pembayaran diverifikasi untuk Robot",
  en: "Payment verified for Robot",
};
const rejectedSubjects = {
  id: "Bukti transfer ditolak untuk Robot",
  en: "Proof of transfer rejected for Robot",
};
const voidedSubjects = {
  id: "Bukti transfer dibatalkan untuk Robot",
  en: "Proof of transfer canceled for Robot",
};
const expiredSubjects = {
  id: "Pendaftaran dibatalkan otomatis untuk Robot",
  en: "Registration canceled automatically for Robot",
};

const verifiedBody = {
  id: [
    `Penyelenggara telah memverifikasi pembayaran sebesar ${amounts.id} untuk Robot.`,
    "",
    "Pendaftaran Anda aktif. Tidak ada tindakan lain yang diperlukan.",
  ],
  en: [
    `The organizer has verified the payment of ${amounts.en} for Robot.`,
    "",
    "Your registration is active. You do not need to do anything else.",
  ],
};

const rejectedOpening = {
  id: "Bukti transfer Anda untuk Robot ditolak oleh penyelenggara.",
  en: "The organizer rejected the proof of transfer for your registration in Robot.",
};
const newProofLine = {
  id: "Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
  en: "Upload a new proof of transfer before the payment deadline.",
};
const noNewProofLine = {
  id: "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
  en: "You cannot send a new proof. Contact the organizer before the deadline. If it passes, the registration is canceled automatically.",
};

const rejectedCase = (
  name: string,
  rejectionReason: string | null,
  resubmissionAllowed: boolean,
): EmailCase => {
  const reasonLines = {
    id: rejectionReason ? ["", "Alasan: Buram."] : [],
    en: rejectionReason ? ["", "Reason: Buram."] : [],
  };
  const nextLine = resubmissionAllowed ? newProofLine : noNewProofLine;
  return outcomeCase(
    name,
    { outcome: "rejected", rejectionReason, resubmissionAllowed },
    outcomeEmail(rejectedSubjects, {
      id: [rejectedOpening.id, ...reasonLines.id, "", nextLine.id],
      en: [rejectedOpening.en, ...reasonLines.en, "", nextLine.en],
    }),
  );
};

const voidedCase = (name: string, rejectionReason: string | null): EmailCase =>
  outcomeCase(
    name,
    { outcome: "voided", rejectionReason },
    outcomeEmail(voidedSubjects, {
      id: [
        "Tim Lombakita membatalkan bukti transfer Anda untuk Robot. Pembatalan ini bukan keputusan penyelenggara.",
        ...(rejectionReason ? ["", "Alasan: Buram."] : []),
        "",
        "Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru. Batas waktunya tertera di halaman pendaftaran Anda.",
      ],
      en: [
        "Lombakita staff canceled the proof of transfer for your registration in Robot. This was not a decision by the organizer.",
        ...(rejectionReason ? ["", "Reason: Buram."] : []),
        "",
        "As long as your registration is active, you have at least 24 hours to send a new proof of transfer. The deadline is shown on your registration page.",
      ],
    }),
  );

const expiredBody = {
  id: [
    "Batas waktu pembayaran untuk Robot telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis.",
    "",
    "Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
  ],
  en: [
    "The payment deadline for Robot has passed, so your registration was canceled automatically.",
    "",
    "The organizer did not cancel it, and it was not canceled at your request. If you already made the transfer, contact the organizer.",
  ],
};

const groupLinks = [{ url: "https://discord.gg/robot", description: null }];

const outcomeCases: EmailCase[] = [
  outcomeCase(
    "a verified payment",
    { outcome: "verified" },
    outcomeEmail(verifiedSubjects, verifiedBody),
  ),
  outcomeCase(
    "a verified payment with a group link",
    { outcome: "verified", groupLinks },
    outcomeEmail(verifiedSubjects, {
      id: [...verifiedBody.id, "Gabung grup peserta:", "https://discord.gg/robot"],
      en: [...verifiedBody.en, "Join the participant group:", "https://discord.gg/robot"],
    }),
  ),
  rejectedCase("a rejection with a reason and a new proof allowed", "Buram", true),
  rejectedCase("a rejection with a reason and no new proof", "Buram", false),
  rejectedCase("a rejection with no reason and a new proof allowed", null, true),
  rejectedCase("a rejection with no reason and no new proof", null, false),
  voidedCase("a void with a reason", "Buram"),
  voidedCase("a void with no reason", null),
  outcomeCase("an expiry", { outcome: "expired" }, outcomeEmail(expiredSubjects, expiredBody)),
  outcomeCase(
    "an expiry of a team that may register again",
    { outcome: "expired", teamMayRegisterAgain: true },
    outcomeEmail(expiredSubjects, {
      id: [...expiredBody.id, "", "Tim dapat mendaftar lagi selama pendaftaran masih dibuka."],
      en: [...expiredBody.en, "", "The team can register again while registration is still open."],
    }),
  ),
];

const feeRule = (basisPoints: number): FinanceFeeRuleRecord =>
  ({
    basisPoints,
    flatAmount: 0,
    minimumFeeAmount: null,
    maximumFeeAmount: null,
    currency: "IDR",
    effectiveFrom: new Date("2027-03-21T03:00:00.000Z"),
  }) as FinanceFeeRuleRecord;

const institution = { displayName: "Kampus Uji", slug: "kampus-uji" };
const lombaLink = `${base}/institution/kampus-uji/competitions/puisi`;

const sendScheduled = (language: AppLanguage, previousRule: FinanceFeeRuleRecord | null) => {
  const notice = wordScheduledNotice(
    {
      rule: feeRule(250),
      previousRule,
      institution,
      lombaTitles: ["Puisi"],
      firstLomba: { title: "Puisi", slug: "puisi" },
    },
    language,
  );
  return sendFeeRuleChangeEmail({ ...recipient, ...notice });
};

const sendCanceled = (language: AppLanguage, currentRule: FinanceFeeRuleRecord | null) => {
  const notice = wordCanceledFeeChangeNotice(
    { rule: feeRule(250), currentRule, institution },
    language,
  );
  return sendFeeRuleChangeEmail({ ...recipient, ...notice });
};

const scheduledEmail = (currentFee: Record<AppLanguage, string>) => ({
  id: {
    subject: "Biaya layanan Lombakita berubah mulai 21 Maret 2027 pukul 10.00 WIB",
    lines: [
      `${currentFee.id}Biaya baru 2,5%. Setujui sebelum 21 Maret 2027 pukul 10.00 WIB agar pendaftaran berbayar tetap dibuka. Persetujuan berlaku untuk semua lomba Kampus Uji. Lomba yang terdampak: Puisi.`,
      "",
      `Buka lomba Puisi untuk menyetujui: ${lombaLink}`,
    ],
  },
  en: {
    subject: "The Lombakita service fee changes on 21 March 2027 at 10:00 WIB",
    lines: [
      `${currentFee.en}New fee: 2.5%. Approve it before 21 March 2027 at 10:00 WIB to keep paid registration open. The approval covers all competitions of Kampus Uji. Affected competition: Puisi.`,
      "",
      `Open the competition Puisi to approve the new fee: ${lombaLink}`,
    ],
  },
});

const canceledEmail = (feeStays: Record<AppLanguage, string>) => ({
  id: {
    subject: "Perubahan biaya layanan Lombakita dibatalkan",
    lines: [
      `Biaya baru yang dijadwalkan mulai 21 Maret 2027 pukul 10.00 WIB tidak jadi berlaku.${feeStays.id}`,
      "",
      `Buka halaman lembaga di ${base}/institution/kampus-uji.`,
    ],
  },
  en: {
    subject: "The change of the Lombakita service fee was canceled",
    lines: [
      `The new fee scheduled to start on 21 March 2027 at 10:00 WIB will not take effect.${feeStays.en}`,
      "",
      `Open the institution page at ${base}/en/institution/kampus-uji.`,
    ],
  },
});

const feeCases: EmailCase[] = [
  {
    name: "a scheduled fee change with a present fee",
    send: (language) => sendScheduled(language, feeRule(0)),
    expected: scheduledEmail({ id: "Biaya saat ini 0%. ", en: "Current fee: 0%. " }),
  },
  {
    name: "a scheduled fee change with no present fee",
    send: (language) => sendScheduled(language, null),
    expected: scheduledEmail({ id: "", en: "" }),
  },
  {
    name: "a canceled fee change with a present fee",
    send: (language) => sendCanceled(language, feeRule(0)),
    expected: canceledEmail({ id: " Biaya tetap 0%.", en: " The fee stays at 0%." }),
  },
  {
    name: "a canceled fee change with no present fee",
    send: (language) => sendCanceled(language, null),
    expected: canceledEmail({ id: "", en: "" }),
  },
];

const emailCases = [...proofCases, ...outcomeCases, ...feeCases];

describe.each(["id", "en"] as const)("the emails about money in %s", (language) => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it.each(emailCases)("words $name", async ({ send, expected }) => {
    await send(language);

    expect(sendEmailMock).toHaveBeenCalledOnce();
    const sent = sendEmailMock.mock.calls[0]![0] as { subject: string; text: string };
    expect({ subject: sent.subject, lines: sent.text.split("\n") }).toEqual(expected[language]);
  });
});
