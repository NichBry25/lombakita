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
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return {
      emails: { send: sendEmailMock },
    };
  }),
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import {
  sendCompetitionCancelledEmail,
  sendCompetitionCategoryCancelledEmail,
  sendCompetitionEditedEmail,
  sendCompetitionEventStartMovedEmail,
  sendCompetitionFreezeNoticeEmail,
  sendRegistrantReminderEmail,
  sendSavedListingReminderEmail,
} from "@/server/notifications/notification-email";

type SentEmail = { subject: string; lines: string[] };

type EmailCase = {
  name: string;
  send: (language: AppLanguage) => Promise<void>;
  expected: Record<AppLanguage, SentEmail>;
};

const recipient = { toEmail: "delivered@resend.dev", recipientId: "user_1" };
const competition = { ...recipient, competitionTitle: "Lomba Uji" };
const page = { institutionSlug: "lk-univ", competitionSlug: "lomba-uji" };
const base = "https://lombakita.local";
const pageUrl = `${base}/competitions/lk-univ/lomba-uji`;
const englishPageUrl = `${base}/en/competitions/lk-univ/lomba-uji`;
const termsUrl = `${base}/syarat-ketentuan#pembatalan-kompetisi`;
const englishTermsUrl = `${base}/en/syarat-ketentuan#pembatalan-kompetisi`;

const editedCases: EmailCase[] = [
  {
    name: "a change with its names",
    send: (language) =>
      sendCompetitionEditedEmail({
        ...competition,
        changeCategories: language === "id" ? ["jadwal", "biaya"] : ["schedule", "fee"],
        language,
      }),
    expected: {
      id: {
        subject: "Lomba diperbarui — Lomba Uji",
        lines: [
          'Lomba "Lomba Uji" yang Anda daftarkan diperbarui oleh penyelenggara.',
          "",
          "Bagian yang berubah: jadwal, biaya.",
          "",
          `Cek perubahannya di ${base}.`,
        ],
      },
      en: {
        subject: "Competition updated — Lomba Uji",
        lines: [
          'The competition "Lomba Uji", which you registered for, was updated by the organizer.',
          "",
          "What changed: schedule and fee.",
          "",
          `Check the changes at ${base}/en.`,
        ],
      },
    },
  },
  {
    name: "a change with no names",
    send: (language) => sendCompetitionEditedEmail({ ...competition, language }),
    expected: {
      id: {
        subject: "Lomba diperbarui — Lomba Uji",
        lines: [
          'Lomba "Lomba Uji" yang Anda daftarkan diperbarui oleh penyelenggara.',
          "",
          "Beberapa detail lomba diperbarui.",
          "",
          `Cek perubahannya di ${base}.`,
        ],
      },
      en: {
        subject: "Competition updated — Lomba Uji",
        lines: [
          'The competition "Lomba Uji", which you registered for, was updated by the organizer.',
          "",
          "Some details of the competition were updated.",
          "",
          `Check the changes at ${base}/en.`,
        ],
      },
    },
  },
];

const startMovedCases: EmailCase[] = [
  {
    name: "a moved start",
    send: (language) =>
      sendCompetitionEventStartMovedEmail({
        ...competition,
        newEventStartAtIso: "2027-01-10T03:00:00.000Z",
        language,
      }),
    expected: {
      id: {
        subject: "Jadwal acara berubah: Lomba Uji",
        lines: [
          "Acara Lomba Uji sekarang dimulai 10 Januari 2027 pukul 10.00.",
          "",
          `Cek jadwalnya di ${base}.`,
        ],
      },
      en: {
        subject: "Event schedule changed: Lomba Uji",
        lines: [
          "Lomba Uji now starts on 10 January 2027 at 10:00.",
          "",
          `Check the schedule at ${base}/en.`,
        ],
      },
    },
  },
];

const canceledCases: EmailCase[] = [
  {
    name: "an organizer cancellation with a reason, to a payer, with a public page",
    send: (language) =>
      sendCompetitionCancelledEmail({
        ...competition,
        cancellationReason: "ALASAN",
        transferRefundNotice: true,
        publicCompetition: page,
        language,
      }),
    expected: {
      id: {
        subject: "Lomba dibatalkan — Lomba Uji",
        lines: [
          'Lomba "Lomba Uji" yang Anda daftarkan telah dibatalkan oleh penyelenggara.',
          "",
          "Alasan: ALASAN",
          "",
          "Jika Anda sudah melakukan transfer, dana tersebut ada di rekening penyelenggara. Hubungi penyelenggara secara langsung untuk pengembaliannya. Ketentuan lengkapnya ada di Syarat & Ketentuan Lombakita.",
          termsUrl,
          "",
          `Lihat status lomba di ${pageUrl}.`,
        ],
      },
      en: {
        subject: "Competition canceled — Lomba Uji",
        lines: [
          'The competition "Lomba Uji", which you registered for, was canceled by the organizer.',
          "",
          "Reason: ALASAN",
          "",
          "If you already made a transfer, the money is in the organizer's account. Contact the organizer directly to get it back. The full terms are in the Lombakita Terms and Conditions.",
          englishTermsUrl,
          "",
          `See the status of the competition at ${englishPageUrl}.`,
        ],
      },
    },
  },
  {
    name: "an organizer cancellation with no reason, payment or public page",
    send: (language) => sendCompetitionCancelledEmail({ ...competition, language }),
    expected: {
      id: {
        subject: "Lomba dibatalkan — Lomba Uji",
        lines: [
          'Lomba "Lomba Uji" yang Anda daftarkan telah dibatalkan oleh penyelenggara.',
          "",
          `Lihat lomba lainnya di ${base}.`,
        ],
      },
      en: {
        subject: "Competition canceled — Lomba Uji",
        lines: [
          'The competition "Lomba Uji", which you registered for, was canceled by the organizer.',
          "",
          `See other competitions at ${base}/en.`,
        ],
      },
    },
  },
  {
    name: "a fraud cancellation to a payer",
    send: (language) =>
      sendCompetitionCancelledEmail({
        ...competition,
        cancelledForFraud: true,
        transferRefundNotice: true,
        publicCompetition: page,
        language,
      }),
    expected: {
      id: {
        subject: "Lomba dibatalkan — Lomba Uji",
        lines: [
          '"Lomba Uji" dibatalkan oleh Lombakita karena melanggar pedoman lomba.',
          "",
          "Uang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.",
          `${base}/kontak`,
          "",
          `Lihat lomba lainnya di ${base}.`,
        ],
      },
      en: {
        subject: "Competition canceled — Lomba Uji",
        lines: [
          '"Lomba Uji" was canceled by Lombakita for breaking the competition guidelines.',
          "",
          "If you transferred money, it went into the organizer's account and is not handled by Lombakita. Keep your proof of transfer and report the transfer to your bank. If you need help, contact Lombakita staff through the Contact page.",
          `${base}/en/kontak`,
          "",
          `See other competitions at ${base}/en.`,
        ],
      },
    },
  },
  {
    name: "a fraud cancellation to a person who did not pay",
    send: (language) =>
      sendCompetitionCancelledEmail({ ...competition, cancelledForFraud: true, language }),
    expected: {
      id: {
        subject: "Lomba dibatalkan — Lomba Uji",
        lines: [
          '"Lomba Uji" dibatalkan oleh Lombakita karena melanggar pedoman lomba.',
          "",
          `Lihat lomba lainnya di ${base}.`,
        ],
      },
      en: {
        subject: "Competition canceled — Lomba Uji",
        lines: [
          '"Lomba Uji" was canceled by Lombakita for breaking the competition guidelines.',
          "",
          `See other competitions at ${base}/en.`,
        ],
      },
    },
  },
];

const sendBranch = (language: AppLanguage, transferRefundNotice: boolean) =>
  sendCompetitionCategoryCancelledEmail({
    ...competition,
    categoryTitle: "Biologi",
    transferRefundNotice,
    publicCompetition: page,
    language,
  });

const branchOpening = {
  id: 'Cabang "Biologi" di "Lomba Uji" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai.',
  en: 'The branch "Biologi" of "Lomba Uji" was canceled by the organizer. Reason: The minimum number of participants was not reached.',
};

const branchCases: EmailCase[] = [
  {
    name: "a canceled branch to a payer",
    send: (language) => sendBranch(language, true),
    expected: {
      id: {
        subject: "Cabang lomba dibatalkan: Lomba Uji",
        lines: [
          branchOpening.id,
          "",
          "Hubungi penyelenggara untuk pengembalian dana.",
          "",
          `Lihat status lomba di ${pageUrl}.`,
        ],
      },
      en: {
        subject: "Competition branch canceled: Lomba Uji",
        lines: [
          branchOpening.en,
          "",
          "If you already made a transfer, contact the organizer for a refund.",
          "",
          `See the status of the competition at ${englishPageUrl}.`,
        ],
      },
    },
  },
  {
    name: "a canceled branch to a person who did not pay",
    send: (language) => sendBranch(language, false),
    expected: {
      id: {
        subject: "Cabang lomba dibatalkan: Lomba Uji",
        lines: [branchOpening.id, "", `Lihat status lomba di ${pageUrl}.`],
      },
      en: {
        subject: "Competition branch canceled: Lomba Uji",
        lines: [branchOpening.en, "", `See the status of the competition at ${englishPageUrl}.`],
      },
    },
  },
];

const reminderText = {
  id: {
    subject: "JUDUL",
    lines: ["ISI", "", `Lihat lombanya di ${pageUrl}.`],
  },
  en: {
    subject: "JUDUL",
    lines: ["ISI", "", `See the competition at ${englishPageUrl}.`],
  },
};

const sendFreeze = (language: AppLanguage, audience: "organizer" | "participants") =>
  sendCompetitionFreezeNoticeEmail({
    ...recipient,
    ...page,
    title: "JUDUL",
    body: "ISI",
    audience,
    language,
  });

const workspaceUrl = `${base}/institution/lk-univ/competitions/lomba-uji`;

const reminderAndFreezeCases: EmailCase[] = [
  {
    name: "a reminder of a saved competition",
    send: (language) =>
      sendSavedListingReminderEmail({
        ...recipient,
        ...page,
        title: "JUDUL",
        body: "ISI",
        language,
      }),
    expected: reminderText,
  },
  {
    name: "a reminder of a registration",
    send: (language) =>
      sendRegistrantReminderEmail({
        ...recipient,
        ...page,
        subject: "JUDUL",
        body: "ISI",
        language,
      }),
    expected: reminderText,
  },
  {
    name: "a freeze notice to the organizer",
    send: (language) => sendFreeze(language, "organizer"),
    expected: {
      id: { subject: "JUDUL", lines: ["ISI", "", `Buka lomba Anda di ${workspaceUrl}.`] },
      en: { subject: "JUDUL", lines: ["ISI", "", `Open your competition at ${workspaceUrl}.`] },
    },
  },
  {
    name: "a freeze notice to the participants",
    send: (language) => sendFreeze(language, "participants"),
    expected: {
      id: {
        subject: "JUDUL",
        lines: ["ISI", "", `Lihat pendaftaran Anda di ${base}/candidate-dashboard.`],
      },
      en: {
        subject: "JUDUL",
        lines: ["ISI", "", `See your registrations at ${base}/candidate-dashboard.`],
      },
    },
  },
];

const emailCases = [
  ...editedCases,
  ...startMovedCases,
  ...canceledCases,
  ...branchCases,
  ...reminderAndFreezeCases,
];

describe.each(["id", "en"] as const)("the emails about a competition in %s", (language) => {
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
