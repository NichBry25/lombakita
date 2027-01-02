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
  sendRegistrationCancelledEmail,
  sendRegistrationConfirmedEmail,
  sendRegistrationDocumentRequestedEmail,
  sendRegistrationDocumentReviewedEmail,
  sendRegistrationDocumentsRequestedEmail,
  sendResultPublishedEmail,
  sendSubmissionReceivedEmail,
} from "@/server/notifications/notification-email";
import {
  buildParticipantRemovalUndoneNotice,
  buildParticipantRemovedNotice,
} from "@/server/participants/participant-removal-core";
import { sendParticipantRemovalNoticeEmail } from "@/server/participants/participant-removal-notices";

type SentEmail = { subject: string; lines: string[] };

type EmailCase = {
  name: string;
  send: (language: AppLanguage) => Promise<void>;
  expected: Record<AppLanguage, SentEmail>;
};

const recipient = { toEmail: "delivered@resend.dev", recipientId: "user_1" };
const competition = { ...recipient, competitionTitle: "Lomba Uji" };
const moment = "2026-12-20T10:00:00.000Z";
const registrationsUrl = "https://lombakita.local/candidate-dashboard/registrations";

const groupLinks = [
  { url: "https://chat.whatsapp.com/ABC123", description: "Grup WhatsApp" },
  { url: "https://t.me/Pengumuman", description: null },
];
const groupLinkRows = [
  "Grup WhatsApp: https://chat.whatsapp.com/ABC123",
  "https://t.me/Pengumuman",
];

const confirmedCases: EmailCase[] = [
  {
    name: "a confirmed individual registration without group links",
    send: (language) =>
      sendRegistrationConfirmedEmail({
        ...competition,
        registrationType: "individual",
        registeredAt: new Date(moment),
        language,
      }),
    expected: {
      id: {
        subject: "Pendaftaran Anda berhasil — Lomba Uji",
        lines: [
          'Pendaftaran Anda untuk lomba "Lomba Uji" telah berhasil.',
          "",
          "Jenis pendaftaran: Individu",
          "Tanggal daftar: 20 Desember 2026",
          "",
          "Pantau perkembangan lomba Anda di https://lombakita.local.",
        ],
      },
      en: {
        subject: "Your registration was successful — Lomba Uji",
        lines: [
          'Your registration for the competition "Lomba Uji" was successful.',
          "",
          "Registration type: Individual",
          "Registration date: 20 December 2026",
          "",
          "Sign in at https://lombakita.local/en to follow the competition.",
        ],
      },
    },
  },
  {
    name: "a confirmed team registration with group links",
    send: (language) =>
      sendRegistrationConfirmedEmail({
        ...competition,
        registrationType: "team",
        registeredAt: new Date(moment),
        groupLinks,
        language,
      }),
    expected: {
      id: {
        subject: "Pendaftaran Anda berhasil — Lomba Uji",
        lines: [
          'Pendaftaran Anda untuk lomba "Lomba Uji" telah berhasil.',
          "",
          "Jenis pendaftaran: Tim",
          "Tanggal daftar: 20 Desember 2026",
          "Gabung grup peserta:",
          ...groupLinkRows,
          "",
          "Pantau perkembangan lomba Anda di https://lombakita.local.",
        ],
      },
      en: {
        subject: "Your registration was successful — Lomba Uji",
        lines: [
          'Your registration for the competition "Lomba Uji" was successful.',
          "",
          "Registration type: Team",
          "Registration date: 20 December 2026",
          "Join the participant group:",
          ...groupLinkRows,
          "",
          "Sign in at https://lombakita.local/en to follow the competition.",
        ],
      },
    },
  },
];

const canceledCases: EmailCase[] = [
  {
    name: "a canceled individual registration",
    send: (language) =>
      sendRegistrationCancelledEmail({
        ...competition,
        registrationType: "individual",
        language,
      }),
    expected: {
      id: {
        subject: "Pendaftaran Anda dibatalkan — Lomba Uji",
        lines: [
          'Pendaftaran individu Anda untuk lomba "Lomba Uji" telah dibatalkan.',
          "",
          "Kunjungi https://lombakita.local untuk melihat lomba lainnya.",
        ],
      },
      en: {
        subject: "Your registration was canceled — Lomba Uji",
        lines: [
          'Your individual registration for the competition "Lomba Uji" has been canceled.',
          "",
          "Visit https://lombakita.local/en to see other competitions.",
        ],
      },
    },
  },
  {
    name: "a canceled team registration",
    send: (language) =>
      sendRegistrationCancelledEmail({ ...competition, registrationType: "team", language }),
    expected: {
      id: {
        subject: "Pendaftaran Anda dibatalkan — Lomba Uji",
        lines: [
          'Pendaftaran tim Anda untuk lomba "Lomba Uji" telah dibatalkan.',
          "",
          "Kunjungi https://lombakita.local untuk melihat lomba lainnya.",
        ],
      },
      en: {
        subject: "Your registration was canceled — Lomba Uji",
        lines: [
          'Your team registration for the competition "Lomba Uji" has been canceled.',
          "",
          "Visit https://lombakita.local/en to see other competitions.",
        ],
      },
    },
  },
];

const submissionAndResultCases: EmailCase[] = [
  {
    name: "a received submission",
    send: (language) =>
      sendSubmissionReceivedEmail({ ...competition, body: "THE NOTICE SENTENCE", language }),
    expected: {
      id: {
        subject: "Karya diterima - Lomba Uji",
        lines: ["THE NOTICE SENTENCE", "", `Lihat pendaftaran Anda di ${registrationsUrl}.`],
      },
      en: {
        subject: "Submission received - Lomba Uji",
        lines: ["THE NOTICE SENTENCE", "", `See your registrations at ${registrationsUrl}.`],
      },
    },
  },
  {
    name: "published results to a named person",
    send: (language) => sendResultPublishedEmail({ ...competition, displayName: "Budi", language }),
    expected: {
      id: {
        subject: "Hasil lomba telah diumumkan — Lomba Uji",
        lines: [
          "Hai Budi,",
          "",
          'Hasil lomba "Lomba Uji" telah diumumkan.',
          "",
          "Cek hasil Anda di https://lombakita.local.",
        ],
      },
      en: {
        subject: "Competition results announced — Lomba Uji",
        lines: [
          "Hi Budi,",
          "",
          'The results of the competition "Lomba Uji" have been announced.',
          "",
          "Check your results at https://lombakita.local/en.",
        ],
      },
    },
  },
  {
    name: "published results to a person without a name",
    send: (language) => sendResultPublishedEmail({ ...competition, displayName: null, language }),
    expected: {
      id: {
        subject: "Hasil lomba telah diumumkan — Lomba Uji",
        lines: [
          "Hai,",
          "",
          'Hasil lomba "Lomba Uji" telah diumumkan.',
          "",
          "Cek hasil Anda di https://lombakita.local.",
        ],
      },
      en: {
        subject: "Competition results announced — Lomba Uji",
        lines: [
          "Hi,",
          "",
          'The results of the competition "Lomba Uji" have been announced.',
          "",
          "Check your results at https://lombakita.local/en.",
        ],
      },
    },
  },
];

const sendDocumentRequest = (instructions: string | null) => (language: AppLanguage) =>
  sendRegistrationDocumentRequestedEmail({
    ...competition,
    institutionName: "Kampus Uji",
    title: "KTP",
    instructions,
    dueAtIso: moment,
    language,
  });

const sendDocumentList = (titles: string[]) => (language: AppLanguage) =>
  sendRegistrationDocumentsRequestedEmail({
    ...competition,
    institutionName: "Kampus Uji",
    titles,
    dueAtIso: moment,
    language,
  });

const documentRequestCases: EmailCase[] = [
  {
    name: "one requested document with instructions",
    send: sendDocumentRequest("Foto yang jelas"),
    expected: {
      id: {
        subject: "Dokumen diminta untuk Lomba Uji",
        lines: [
          "Kampus Uji meminta dokumen untuk pendaftaran Anda di Lomba Uji.",
          "",
          "Dokumen yang diminta: KTP",
          "",
          "Foto yang jelas",
          "",
          "Batas waktu: 20 Desember 2026 pukul 17.00",
          "",
          "Pendaftaran Anda tetap aktif selama proses ini.",
          "",
          `Unggah dokumen Anda di ${registrationsUrl}.`,
        ],
      },
      en: {
        subject: "Document requested for Lomba Uji",
        lines: [
          "Kampus Uji asks for a document for your registration in Lomba Uji.",
          "",
          "Requested document: KTP",
          "",
          "Foto yang jelas",
          "",
          "Deadline: 20 December 2026 at 17:00",
          "",
          "Your registration stays active during this process.",
          "",
          `Upload your document at ${registrationsUrl}.`,
        ],
      },
    },
  },
  {
    name: "one requested document without instructions",
    send: sendDocumentRequest(null),
    expected: {
      id: {
        subject: "Dokumen diminta untuk Lomba Uji",
        lines: [
          "Kampus Uji meminta dokumen untuk pendaftaran Anda di Lomba Uji.",
          "",
          "Dokumen yang diminta: KTP",
          "",
          "Batas waktu: 20 Desember 2026 pukul 17.00",
          "",
          "Pendaftaran Anda tetap aktif selama proses ini.",
          "",
          `Unggah dokumen Anda di ${registrationsUrl}.`,
        ],
      },
      en: {
        subject: "Document requested for Lomba Uji",
        lines: [
          "Kampus Uji asks for a document for your registration in Lomba Uji.",
          "",
          "Requested document: KTP",
          "",
          "Deadline: 20 December 2026 at 17:00",
          "",
          "Your registration stays active during this process.",
          "",
          `Upload your document at ${registrationsUrl}.`,
        ],
      },
    },
  },
  {
    name: "a list of one requested document",
    send: sendDocumentList(["KTP"]),
    expected: {
      id: {
        subject: "Dokumen diminta untuk Lomba Uji",
        lines: [
          "Kampus Uji meminta dokumen untuk pendaftaran Anda di Lomba Uji.",
          "",
          "Dokumen yang diminta:",
          "- KTP",
          "",
          "Batas unggah: 20 Desember 2026 pukul 17.00",
          "",
          `Unggah dokumen Anda di ${registrationsUrl}.`,
        ],
      },
      en: {
        subject: "Document requested for Lomba Uji",
        lines: [
          "Kampus Uji asks for a document for your registration in Lomba Uji.",
          "",
          "Requested document:",
          "- KTP",
          "",
          "Upload deadline: 20 December 2026 at 17:00",
          "",
          `Upload your document at ${registrationsUrl}.`,
        ],
      },
    },
  },
  {
    name: "a list of two requested documents",
    send: sendDocumentList(["KTP", "Kartu pelajar"]),
    expected: {
      id: {
        subject: "Dokumen diminta untuk Lomba Uji",
        lines: [
          "Kampus Uji meminta dokumen untuk pendaftaran Anda di Lomba Uji.",
          "",
          "Dokumen yang diminta:",
          "- KTP",
          "- Kartu pelajar",
          "",
          "Batas unggah: 20 Desember 2026 pukul 17.00",
          "",
          `Unggah dokumen Anda di ${registrationsUrl}.`,
        ],
      },
      en: {
        subject: "Documents requested for Lomba Uji",
        lines: [
          "Kampus Uji asks for documents for your registration in Lomba Uji.",
          "",
          "Requested documents:",
          "- KTP",
          "- Kartu pelajar",
          "",
          "Upload deadline: 20 December 2026 at 17:00",
          "",
          `Upload your documents at ${registrationsUrl}.`,
        ],
      },
    },
  },
];

const sendVerdict =
  (
    outcome: "accepted" | "rejected" | "revision_requested",
    reviewNote: string | null,
    dueAtIso: string | null,
  ) =>
  (language: AppLanguage) =>
    sendRegistrationDocumentReviewedEmail({
      ...competition,
      title: "KTP",
      outcome,
      reviewNote,
      dueAtIso,
      language,
    });

const openIn = {
  id: `Buka pendaftaran Anda di ${registrationsUrl}.`,
  en: `Open your registrations at ${registrationsUrl}.`,
};

const documentVerdictCases: EmailCase[] = [
  {
    name: "an accepted document",
    send: sendVerdict("accepted", null, null),
    expected: {
      id: {
        subject: "Dokumen diterima untuk Lomba Uji",
        lines: ['Dokumen "KTP" Anda telah diterima.', "", openIn.id],
      },
      en: {
        subject: "Document accepted for Lomba Uji",
        lines: ['Your document "KTP" has been accepted.', "", openIn.en],
      },
    },
  },
  {
    name: "a document to upload again with a note and a new deadline",
    send: sendVerdict("revision_requested", "Foto buram", moment),
    expected: {
      id: {
        subject: "Dokumen perlu diunggah ulang untuk Lomba Uji",
        lines: [
          'Dokumen "KTP" Anda belum dapat diterima dan perlu diunggah ulang.',
          "",
          "Alasan: Foto buram",
          "",
          "Batas waktu baru: 20 Desember 2026 pukul 17.00",
          "",
          openIn.id,
        ],
      },
      en: {
        subject: "Upload your document again for Lomba Uji",
        lines: [
          'Your document "KTP" cannot be accepted yet and needs to be uploaded again.',
          "",
          "Reason: Foto buram",
          "",
          "New deadline: 20 December 2026 at 17:00",
          "",
          openIn.en,
        ],
      },
    },
  },
  {
    name: "a document to upload again with no note and no new deadline",
    send: sendVerdict("revision_requested", null, null),
    expected: {
      id: {
        subject: "Dokumen perlu diunggah ulang untuk Lomba Uji",
        lines: ['Dokumen "KTP" Anda belum dapat diterima dan perlu diunggah ulang.', "", openIn.id],
      },
      en: {
        subject: "Upload your document again for Lomba Uji",
        lines: [
          'Your document "KTP" cannot be accepted yet and needs to be uploaded again.',
          "",
          openIn.en,
        ],
      },
    },
  },
  {
    name: "a rejected document with a note",
    send: sendVerdict("rejected", "Foto buram", null),
    expected: {
      id: {
        subject: "Dokumen ditolak untuk Lomba Uji",
        lines: ['Dokumen "KTP" Anda ditolak.', "", "Alasan: Foto buram", "", openIn.id],
      },
      en: {
        subject: "Document rejected for Lomba Uji",
        lines: ['Your document "KTP" was rejected.', "", "Reason: Foto buram", "", openIn.en],
      },
    },
  },
  {
    name: "a rejected document without a note",
    send: sendVerdict("rejected", null, null),
    expected: {
      id: {
        subject: "Dokumen ditolak untuk Lomba Uji",
        lines: ['Dokumen "KTP" Anda ditolak.', "", openIn.id],
      },
      en: {
        subject: "Document rejected for Lomba Uji",
        lines: ['Your document "KTP" was rejected.', "", openIn.en],
      },
    },
  },
];

const sendRemoval = (includePaymentSentence: boolean) => (language: AppLanguage) =>
  sendParticipantRemovalNoticeEmail({
    ...recipient,
    kind: "participant_removed",
    notice: buildParticipantRemovedNotice({
      competitionTitle: "Lomba Uji",
      reason: "Karya bukan buatan sendiri",
      includePaymentSentence,
      language,
    }),
    language,
  });

const removalCases: EmailCase[] = [
  {
    name: "a removal of a person who did not pay",
    send: sendRemoval(false),
    expected: {
      id: {
        subject: "Anda dihapus dari Lomba Uji",
        lines: [
          "Penyelenggara menghapus Anda dari Lomba Uji. Alasan: Karya bukan buatan sendiri",
          "",
          openIn.id,
        ],
      },
      en: {
        subject: "You were removed from Lomba Uji",
        lines: [
          "The organizer removed you from Lomba Uji. Reason: Karya bukan buatan sendiri",
          "",
          openIn.en,
        ],
      },
    },
  },
  {
    name: "a removal of a payer",
    send: sendRemoval(true),
    expected: {
      id: {
        subject: "Anda dihapus dari Lomba Uji",
        lines: [
          "Penyelenggara menghapus Anda dari Lomba Uji. Alasan: Karya bukan buatan sendiri",
          "",
          "Pembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
          "",
          openIn.id,
        ],
      },
      en: {
        subject: "You were removed from Lomba Uji",
        lines: [
          "The organizer removed you from Lomba Uji. Reason: Karya bukan buatan sendiri",
          "",
          "If you transferred money, it is with the organizer, not with Lombakita, so contact the organizer for a refund.",
          "",
          openIn.en,
        ],
      },
    },
  },
  {
    name: "an undone removal",
    send: (language) =>
      sendParticipantRemovalNoticeEmail({
        ...recipient,
        kind: "participant_removal_undone",
        notice: buildParticipantRemovalUndoneNotice({
          competitionTitle: "Lomba Uji",
          language,
        }),
        language,
      }),
    expected: {
      id: {
        subject: "Penghapusan Anda dari Lomba Uji dibatalkan",
        lines: ["Penghapusan Anda dari Lomba Uji dibatalkan oleh penyelenggara.", "", openIn.id],
      },
      en: {
        subject: "Your removal from Lomba Uji was undone",
        lines: ["The organizer undid your removal from Lomba Uji.", "", openIn.en],
      },
    },
  },
];

const emailCases = [
  ...confirmedCases,
  ...canceledCases,
  ...submissionAndResultCases,
  ...documentRequestCases,
  ...documentVerdictCases,
  ...removalCases,
];

describe.each<AppLanguage>(["id", "en"])("the emails about a registration in %s", (language) => {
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
