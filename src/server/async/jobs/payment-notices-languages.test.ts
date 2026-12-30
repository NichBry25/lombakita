// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteInbox, mockWriteLinkedInbox, mockRecipientIds, emailSpies } =
  vi.hoisted(() => ({
    mockGetDb: vi.fn(),
    mockWriteInbox: vi.fn(),
    mockWriteLinkedInbox: vi.fn(),
    mockRecipientIds: vi.fn(),
    emailSpies: {
      sendPaymentProofSubmittedEmail: vi.fn(),
      sendPaymentOutcomeEmail: vi.fn(),
    },
  }));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/notifications/inbox-write", () => ({
  writeInboxNotificationSafely: mockWriteInbox,
  writeRegistrationLinkedInboxNotificationSafely: mockWriteLinkedInbox,
}));
vi.mock("@/server/notifications/notification-email", () => ({
  ...emailSpies,
  resolveBaseUrl: () => "https://lombakita.local",
  sendFeeRuleChangeEmail: vi.fn(),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  listInstitutionAdminUserIds: mockRecipientIds,
}));
vi.mock("@/server/finance/paid-registration", () => ({
  resolvePaymentGroupMemberUserIds: mockRecipientIds,
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import type { PaymentOutcomePayload } from "@/server/async/contracts";
import type { FinanceFeeRuleRecord } from "@/server/db/schema";
import { wordCanceledFeeChangeNotice, wordScheduledNotice } from "./fee-rule-change-notice";
import {
  processPaymentOutcomeJob,
  wordOutcomeInboxNotice,
  type PaymentOutcomeJob,
} from "./payment-outcome";
import {
  processPaymentProofSubmittedJob,
  wordProofSubmittedNotice,
  type PaymentProofSubmittedJob,
} from "./payment-proof-submitted";

const LANGUAGES = ["id", "en"] as const;

type Notice = { title: string; body: string };
type Outcome = PaymentOutcomePayload["outcome"];

const outcomeData = (overrides: Partial<PaymentOutcomePayload>): PaymentOutcomeJob["data"] => ({
  paymentId: "pay_1",
  registrationId: "reg_1",
  attempt: 0,
  competitionTitle: "Robot",
  outcome: "verified",
  rejectionReason: null,
  resubmissionAllowed: null,
  owedAmount: 150_000,
  currency: "IDR",
  ...overrides,
});

type OutcomeCase = {
  name: string;
  data: Partial<PaymentOutcomePayload>;
  teamMayRegisterAgain?: boolean;
  withGroupLink?: boolean;
  expected: Record<AppLanguage, Notice>;
};

const rejectedTitles = {
  id: "Bukti transfer ditolak untuk Robot",
  en: "Proof of transfer rejected for Robot",
};
const voidedTitles = {
  id: "Bukti transfer dibatalkan untuk Robot",
  en: "Proof of transfer canceled for Robot",
};
const expiredNotice = {
  id: {
    title: "Pendaftaran dibatalkan otomatis untuk Robot",
    body: "Batas waktu pembayaran telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis. Ini bukan keputusan penyelenggara. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
  },
  en: {
    title: "Registration canceled automatically for Robot",
    body: "The payment deadline has passed, so your registration was canceled automatically. This is not a decision by the organizer. If you already made the transfer, contact the organizer.",
  },
};
const verifiedNotice = {
  id: {
    title: "Pembayaran diverifikasi untuk Robot",
    body: "Penyelenggara telah memverifikasi pembayaran sebesar Rp\u00a0150.000. Pendaftaran Anda aktif.",
  },
  en: {
    title: "Payment verified for Robot",
    body: "The organizer has verified the payment of Rp\u00a0150,000. Your registration is active.",
  },
};

const outcomeCases: OutcomeCase[] = [
  { name: "a verified payment", data: { outcome: "verified" }, expected: verifiedNotice },
  {
    name: "a verified payment with a group link",
    data: { outcome: "verified" },
    withGroupLink: true,
    expected: {
      id: {
        title: verifiedNotice.id.title,
        body: `${verifiedNotice.id.body} Gabung grup peserta: https://discord.gg/robot`,
      },
      en: {
        title: verifiedNotice.en.title,
        body: `${verifiedNotice.en.body} Join the participant group: https://discord.gg/robot`,
      },
    },
  },
  {
    name: "a rejection with a reason and a new proof allowed",
    data: { outcome: "rejected", rejectionReason: "Buram", resubmissionAllowed: true },
    expected: {
      id: {
        title: rejectedTitles.id,
        body: "Penyelenggara menolak bukti transfer Anda. Alasan: Buram. Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
      },
      en: {
        title: rejectedTitles.en,
        body: "The organizer rejected the proof of transfer for your registration. Reason: Buram. Upload a new proof of transfer before the payment deadline.",
      },
    },
  },
  {
    name: "a rejection with a reason and no new proof",
    data: { outcome: "rejected", rejectionReason: "Buram", resubmissionAllowed: false },
    expected: {
      id: {
        title: rejectedTitles.id,
        body: "Penyelenggara menolak bukti transfer Anda. Alasan: Buram. Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu.",
      },
      en: {
        title: rejectedTitles.en,
        body: "The organizer rejected the proof of transfer for your registration. Reason: Buram. You cannot send a new proof. Contact the organizer before the deadline.",
      },
    },
  },
  {
    name: "a rejection with no reason and a new proof allowed",
    data: { outcome: "rejected", resubmissionAllowed: true },
    expected: {
      id: {
        title: rejectedTitles.id,
        body: "Penyelenggara menolak bukti transfer Anda. Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
      },
      en: {
        title: rejectedTitles.en,
        body: "The organizer rejected the proof of transfer for your registration. Upload a new proof of transfer before the payment deadline.",
      },
    },
  },
  {
    name: "a rejection with no reason and no new proof",
    data: { outcome: "rejected", resubmissionAllowed: false },
    expected: {
      id: {
        title: rejectedTitles.id,
        body: "Penyelenggara menolak bukti transfer Anda. Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu.",
      },
      en: {
        title: rejectedTitles.en,
        body: "The organizer rejected the proof of transfer for your registration. You cannot send a new proof. Contact the organizer before the deadline.",
      },
    },
  },
  {
    name: "a void with a reason",
    data: { outcome: "voided", rejectionReason: "Milik orang lain" },
    expected: {
      id: {
        title: voidedTitles.id,
        body: "Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara. Alasan: Milik orang lain. Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru. Batas waktunya tertera di halaman pendaftaran Anda.",
      },
      en: {
        title: voidedTitles.en,
        body: "Lombakita staff, not the organizer, canceled the proof of transfer for your registration. Reason: Milik orang lain. As long as your registration is active, you have at least 24 hours to send a new proof of transfer. The deadline is shown on your registration page.",
      },
    },
  },
  {
    name: "a void with no reason",
    data: { outcome: "voided" },
    expected: {
      id: {
        title: voidedTitles.id,
        body: "Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara. Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru. Batas waktunya tertera di halaman pendaftaran Anda.",
      },
      en: {
        title: voidedTitles.en,
        body: "Lombakita staff, not the organizer, canceled the proof of transfer for your registration. As long as your registration is active, you have at least 24 hours to send a new proof of transfer. The deadline is shown on your registration page.",
      },
    },
  },
  { name: "an expiry", data: { outcome: "expired" }, expected: expiredNotice },
  {
    name: "an expiry of a team that may register again",
    data: { outcome: "expired" },
    teamMayRegisterAgain: true,
    expected: {
      id: {
        title: expiredNotice.id.title,
        body: `${expiredNotice.id.body} Tim dapat mendaftar lagi selama pendaftaran masih dibuka.`,
      },
      en: {
        title: expiredNotice.en.title,
        body: `${expiredNotice.en.body} The team can register again while registration is still open.`,
      },
    },
  },
];

describe.each(LANGUAGES)("the inbox notice of a payment outcome in %s", (language) => {
  it.each(outcomeCases)("words $name", (outcomeCase) => {
    const groupLinks = outcomeCase.withGroupLink
      ? [{ url: "https://discord.gg/robot", description: null }]
      : undefined;

    const notice = wordOutcomeInboxNotice(
      outcomeData(outcomeCase.data),
      groupLinks,
      outcomeCase.teamMayRegisterAgain === true,
      language,
    );

    expect(notice).toEqual(outcomeCase.expected[language]);
  });
});

// Who each outcome says acted. An expiry names the organizer only to deny them.
const ACTORS: Record<Outcome, Record<AppLanguage, { named: RegExp[]; unnamed: RegExp[] }>> = {
  verified: {
    id: { named: [/^Penyelenggara telah/], unnamed: [/Lombakita/] },
    en: { named: [/^The organizer has/], unnamed: [/Lombakita/] },
  },
  rejected: {
    id: { named: [/^Penyelenggara menolak/], unnamed: [/Lombakita/] },
    en: { named: [/^The organizer rejected/], unnamed: [/Lombakita/] },
  },
  voided: {
    id: { named: [/^Tim Lombakita membatalkan/, /bukan penyelenggara/], unnamed: [/menolak/] },
    en: { named: [/^Lombakita staff, not the organizer, canceled/], unnamed: [/rejected/] },
  },
  expired: {
    id: { named: [/Ini bukan keputusan penyelenggara/], unnamed: [/Lombakita/, /menolak/] },
    en: { named: [/This is not a decision by the organizer/], unnamed: [/Lombakita/, /rejected/] },
  },
};

describe.each(LANGUAGES)("the actor of a payment outcome in %s", (language) => {
  it.each(Object.keys(ACTORS) as Outcome[])("names the actor of %s and no other", (outcome) => {
    const { body } = wordOutcomeInboxNotice(outcomeData({ outcome }), undefined, false, language);

    const { named, unnamed } = ACTORS[outcome][language];
    for (const actor of named) expect(body).toMatch(actor);
    for (const actor of unnamed) expect(body).not.toMatch(actor);
  });
});

describe("the inbox notice of a new proof", () => {
  it.each([
    [
      "id",
      "Rp\u00a0150.000",
      {
        title: "Bukti transfer baru untuk Robot",
        body: "Sari mengirim bukti transfer sebesar Rp\u00a0150.000. Tinjau dan beri keputusan.",
      },
    ],
    [
      "en",
      "Rp\u00a0150,000",
      {
        title: "New proof of transfer for Robot",
        body: "Sari sent a proof of transfer of Rp\u00a0150,000. Review it, then verify or reject it.",
      },
    ],
  ] as const)("is worded in %s", (language, amount, expected) => {
    const notice = wordProofSubmittedNotice(
      { senderDisplayName: "Sari", competitionTitle: "Robot", amount },
      language,
    );

    expect(notice).toEqual(expected);
  });
});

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

const scheduledFacts = (previousRule: FinanceFeeRuleRecord | null, lombaTitles: string[]) => ({
  rule: feeRule(250),
  previousRule,
  institution,
  lombaTitles,
  firstLomba: { title: "Puisi", slug: "puisi" },
});

const lombaLink = "https://lombakita.local/institution/kampus-uji/competitions/puisi";

describe("the notice of a scheduled fee change", () => {
  it.each([
    [
      "id",
      {
        title: "Biaya layanan Lombakita berubah mulai 21 Maret 2027 pukul 10.00 WIB",
        body: "Biaya saat ini 0%. Biaya baru 2,5%. Setujui sebelum 21 Maret 2027 pukul 10.00 WIB agar pendaftaran berbayar tetap dibuka. Persetujuan berlaku untuk semua lomba Kampus Uji. Lomba yang terdampak: Puisi, Robot.",
        linkLine: `Buka lomba Puisi untuk menyetujui: ${lombaLink}`,
      },
    ],
    [
      "en",
      {
        title: "The Lombakita service fee changes on 21 March 2027 at 10:00 WIB",
        body: "Current fee: 0%. New fee: 2.5%. Approve it before 21 March 2027 at 10:00 WIB to keep paid registration open. The approval covers all competitions of Kampus Uji. Affected competitions: Puisi, Robot.",
        linkLine: `Open the competition Puisi to approve the new fee: ${lombaLink}`,
      },
    ],
  ] as const)("is worded in %s with a present fee", (language, expected) => {
    const facts = scheduledFacts(feeRule(0), ["Puisi", "Robot"]);

    expect(wordScheduledNotice(facts, language)).toEqual(expected);
  });

  it.each([
    [
      "id",
      "Biaya baru 2,5%. Setujui sebelum 21 Maret 2027 pukul 10.00 WIB agar pendaftaran berbayar tetap dibuka. Persetujuan berlaku untuk semua lomba Kampus Uji. Lomba yang terdampak: Puisi.",
    ],
    [
      "en",
      "New fee: 2.5%. Approve it before 21 March 2027 at 10:00 WIB to keep paid registration open. The approval covers all competitions of Kampus Uji. Affected competition: Puisi.",
    ],
  ] as const)("is worded in %s with no present fee and one competition", (language, body) => {
    const facts = scheduledFacts(null, ["Puisi"]);

    expect(wordScheduledNotice(facts, language).body).toBe(body);
  });
});

describe("the notice of a canceled fee change", () => {
  it.each([
    [
      "id",
      {
        title: "Perubahan biaya layanan Lombakita dibatalkan",
        body: "Biaya baru yang dijadwalkan mulai 21 Maret 2027 pukul 10.00 WIB tidak jadi berlaku. Biaya tetap 0%.",
        linkLine: "Buka halaman lembaga di https://lombakita.local/institution/kampus-uji.",
      },
    ],
    [
      "en",
      {
        title: "The change of the Lombakita service fee was canceled",
        body: "The new fee scheduled to start on 21 March 2027 at 10:00 WIB will not take effect. The fee stays at 0%.",
        linkLine: "Open the institution page at https://lombakita.local/en/institution/kampus-uji.",
      },
    ],
  ] as const)("is worded in %s with a present fee", (language, expected) => {
    const facts = { rule: feeRule(250), currentRule: feeRule(0), institution };

    expect(wordCanceledFeeChangeNotice(facts, language)).toEqual(expected);
  });

  it.each([
    ["id", "Biaya baru yang dijadwalkan mulai 21 Maret 2027 pukul 10.00 WIB tidak jadi berlaku."],
    ["en", "The new fee scheduled to start on 21 March 2027 at 10:00 WIB will not take effect."],
  ] as const)("is worded in %s with no present fee", (language, body) => {
    const facts = { rule: feeRule(250), currentRule: null, institution };

    expect(wordCanceledFeeChangeNotice(facts, language).body).toBe(body);
  });
});

const dbOfRecipients = (language: AppLanguage) => ({
  select: () => ({
    from: () => ({
      where: async () => [{ id: "user_1", email: "a@example.test", language }],
    }),
  }),
});

describe("the language a payment job names", () => {
  it("is the same for the inbox row and the email of a new proof", async () => {
    mockRecipientIds.mockResolvedValue(["user_1"]);
    mockGetDb.mockReturnValue(dbOfRecipients("id"));

    await processPaymentProofSubmittedJob({
      id: "job_sub",
      data: {
        competitionTitle: "Robot",
        senderDisplayName: "Sari",
        owedAmount: 150_000,
        currency: "IDR",
      },
    } as unknown as PaymentProofSubmittedJob);

    expect(mockWriteInbox.mock.calls[0]![1]).toMatchObject({
      title: "Bukti transfer baru untuk Robot",
    });
    expect(emailSpies.sendPaymentProofSubmittedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "Rp\u00a0150.000", language: "id" }),
    );
  });

  it("is the same for the inbox row and the email of an outcome", async () => {
    mockRecipientIds.mockResolvedValue(["user_1"]);
    mockGetDb.mockReturnValue(dbOfRecipients("id"));

    await processPaymentOutcomeJob({
      id: "job_out",
      data: outcomeData({ outcome: "voided" }),
    } as unknown as PaymentOutcomeJob);

    expect(mockWriteLinkedInbox.mock.calls[0]![1]).toMatchObject({ title: voidedTitles.id });
    expect(emailSpies.sendPaymentOutcomeEmail).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "Rp\u00a0150.000", language: "id" }),
    );
  });
});

const dbOfTwoManagers = {
  select: () => ({
    from: () => ({
      where: async () => [
        { id: "user_1", email: "a@example.test", language: "id" },
        { id: "user_2", email: "b@example.test", language: "en" },
      ],
    }),
  }),
};

describe("a payment job for an account in English", () => {
  it("writes each manager's inbox row and email of a new proof in their own language", async () => {
    vi.clearAllMocks();
    mockRecipientIds.mockResolvedValue(["user_1", "user_2"]);
    mockGetDb.mockReturnValue(dbOfTwoManagers);

    await processPaymentProofSubmittedJob({
      id: "job_sub",
      data: {
        competitionTitle: "Robot",
        institutionSlug: "kampus-uji",
        competitionSlug: "puisi",
        senderDisplayName: "Sari",
        owedAmount: 150_000,
        currency: "IDR",
      },
    } as unknown as PaymentProofSubmittedJob);

    const written = mockWriteInbox.mock.calls.map((call) => call[1]);
    expect(written).toMatchObject([
      {
        userId: "user_1",
        title: "Bukti transfer baru untuk Robot",
        body: "Sari mengirim bukti transfer sebesar Rp\u00a0150.000. Tinjau dan beri keputusan.",
      },
      {
        userId: "user_2",
        title: "New proof of transfer for Robot",
        body: "Sari sent a proof of transfer of Rp\u00a0150,000. Review it, then verify or reject it.",
      },
    ]);
    const sharedFacts = {
      competitionTitle: "Robot",
      institutionSlug: "kampus-uji",
      competitionSlug: "puisi",
      senderDisplayName: "Sari",
    };
    const handedToEmail = emailSpies.sendPaymentProofSubmittedEmail.mock.calls.map(
      (call) => call[0],
    );
    expect(handedToEmail).toEqual([
      {
        ...sharedFacts,
        toEmail: "a@example.test",
        recipientId: "user_1",
        amount: "Rp\u00a0150.000",
        language: "id",
      },
      {
        ...sharedFacts,
        toEmail: "b@example.test",
        recipientId: "user_2",
        amount: "Rp\u00a0150,000",
        language: "en",
      },
    ]);
  });

  it("hands the email of an outcome English", async () => {
    mockRecipientIds.mockResolvedValue(["user_1"]);
    mockGetDb.mockReturnValue(dbOfRecipients("en"));

    await processPaymentOutcomeJob({
      id: "job_out",
      data: outcomeData({ outcome: "voided" }),
    } as unknown as PaymentOutcomeJob);

    expect(emailSpies.sendPaymentOutcomeEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: "Rp\u00a0150,000", language: "en" }),
    );
  });
});
