// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteInbox, mockWriteLinkedInbox, mockGroupLinks, emailSpies } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteInbox: vi.fn(),
    mockWriteLinkedInbox: vi.fn(),
    mockGroupLinks: vi.fn(),
    emailSpies: {
      sendRegistrationConfirmedEmail: vi.fn(),
      sendRegistrationCancelledEmail: vi.fn(),
      sendSubmissionReceivedEmail: vi.fn(),
      sendResultPublishedEmail: vi.fn(),
      sendRegistrationDocumentRequestedEmail: vi.fn(),
      sendRegistrationDocumentsRequestedEmail: vi.fn(),
      sendRegistrationDocumentReviewedEmail: vi.fn(),
      sendParticipantRemovalNoticeEmail: vi.fn(),
    },
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/notifications/inbox-write", () => ({
  writeInboxNotificationSafely: mockWriteInbox,
  writeRegistrationLinkedInboxNotificationSafely: mockWriteLinkedInbox,
}));
vi.mock("@/server/notifications/notification-email", () => emailSpies);
vi.mock("@/server/participants/participant-removal-notices", () => ({
  sendParticipantRemovalNoticeEmail: emailSpies.sendParticipantRemovalNoticeEmail,
}));
vi.mock("@/server/registrations/group-link-service", () => ({
  getGroupLinksForUserInCabang: mockGroupLinks,
}));

import { groupLinksInboxText } from "@/lib/competitions/group-links";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REGISTRATION_NOTICE_WORDS } from "@/lib/language/words/registration-notice-words";
import {
  buildParticipantRemovalUndoneNotice,
  buildParticipantRemovedNotice,
} from "@/server/participants/participant-removal-core";
import { processParticipantRemovalUndoneJob } from "./participant-removal-undone";
import { processParticipantRemovedJob } from "./participant-removed";
import { processRegistrationCancelledJob } from "./registration-cancelled";
import { processRegistrationConfirmedJob } from "./registration-confirmed";
import { processRegistrationDocumentRequestedJob } from "./registration-document-requested";
import { processRegistrationDocumentReviewedJob } from "./registration-document-reviewed";
import { processRegistrationDocumentsRequestedJob } from "./registration-documents-requested";
import { processResultPublishedJob } from "./result-published";
import { processSubmissionReceivedJob } from "./submission-received";

const groupLinks = [
  { url: "https://chat.whatsapp.com/ABC123", description: "Grup WhatsApp" },
  { url: "https://t.me/Pengumuman", description: null },
];
const linksLine = "Grup WhatsApp: https://chat.whatsapp.com/ABC123 · https://t.me/Pengumuman";

const inboxIn = (language: AppLanguage) => wordsIn(REGISTRATION_NOTICE_WORDS, language).inbox;

type WordedCase = [
  name: string,
  word: (language: AppLanguage) => { title: string; body: string },
  indonesian: { title: string; body: string },
  english: { title: string; body: string },
];

const confirmed = (language: AppLanguage) => inboxIn(language).confirmed;
const received = (language: AppLanguage) => inboxIn(language).submissionReceived;
const documentRequest = (language: AppLanguage) => inboxIn(language).documentRequest;

const wordVerdict = (
  language: AppLanguage,
  outcome: "rejected" | "revision_requested",
  reviewNote: string | null,
) => {
  const words = inboxIn(language).documentVerdict;
  return {
    title: words.titles[outcome]("Robot"),
    body: words.notAcceptedBody({
      documentTitle: "KTP",
      reviewNote,
      mayUploadAgain: outcome === "revision_requested",
    }),
  };
};

const wordDocumentList = (language: AppLanguage, titleList: string, documentCount: number) => ({
  title: documentRequest(language).title("Robot", documentCount),
  body: documentRequest(language).listBody({
    institutionName: "Kampus Uji",
    titleList,
    documentCount,
    due: "BESOK",
  }),
});

const wordRemoval = (language: AppLanguage, includePaymentSentence: boolean) => {
  const notice = buildParticipantRemovedNotice({
    competitionTitle: "Robot",
    reason: "Curang",
    includePaymentSentence,
    language,
  });
  return { title: notice.inboxTitle, body: notice.body };
};

const wordedCases: WordedCase[] = [
  [
    "a confirmation",
    (language) => ({
      title: confirmed(language).title,
      body: confirmed(language).body("Robot"),
    }),
    {
      title: "Pendaftaran dikonfirmasi",
      body: 'Pendaftaran Anda untuk lomba "Robot" telah dikonfirmasi.',
    },
    {
      title: "Registration confirmed",
      body: 'Your registration for the competition "Robot" has been confirmed.',
    },
  ],
  [
    "a confirmation with group links",
    (language) => ({
      title: confirmed(language).title,
      body: confirmed(language).bodyWithGroupLinks("SENTENCE", groupLinksInboxText(groupLinks)),
    }),
    { title: "Pendaftaran dikonfirmasi", body: `SENTENCE Gabung grup peserta: ${linksLine}` },
    { title: "Registration confirmed", body: `SENTENCE Join the participant group: ${linksLine}` },
  ],
  [
    "a cancellation",
    (language) => ({
      title: inboxIn(language).canceled.title,
      body: inboxIn(language).canceled.body("Robot"),
    }),
    {
      title: "Pendaftaran dibatalkan",
      body: 'Pendaftaran Anda untuk lomba "Robot" telah dibatalkan.',
    },
    {
      title: "Registration canceled",
      body: 'Your registration for the competition "Robot" has been canceled.',
    },
  ],
  [
    "a submission of an individual",
    (language) => ({
      title: received(language).title,
      body: received(language).individualBody("karya.pdf", "Robot"),
    }),
    { title: "Karya diterima", body: 'Karya Anda diterima: karya.pdf untuk lomba "Robot".' },
    {
      title: "Submission received",
      body: 'Your submission was received: karya.pdf for the competition "Robot".',
    },
  ],
  [
    "a submission of a team",
    (language) => ({
      title: received(language).title,
      body: received(language).teamBody({
        teamName: "Elang",
        fileName: "karya.pdf",
        uploaderName: "Andi",
        competitionTitle: "Robot",
      }),
    }),
    {
      title: "Karya diterima",
      body: 'Karya Elang diterima: karya.pdf (diunggah Andi) untuk lomba "Robot".',
    },
    {
      title: "Submission received",
      body: 'The submission of the team Elang was received: karya.pdf (uploaded by Andi) for the competition "Robot".',
    },
  ],
  [
    "announced results",
    (language) => ({
      title: inboxIn(language).resultAnnounced.title,
      body: inboxIn(language).resultAnnounced.body("Robot"),
    }),
    { title: "Hasil diumumkan", body: 'Hasil lomba "Robot" telah diumumkan.' },
    {
      title: "Results announced",
      body: 'The results of the competition "Robot" have been announced.',
    },
  ],
  [
    "updated results",
    (language) => ({
      title: inboxIn(language).resultUpdated.title,
      body: inboxIn(language).resultUpdated.body("Robot"),
    }),
    { title: "Hasil diperbarui", body: 'Hasil lomba "Robot" diperbarui.' },
    { title: "Results updated", body: 'The results of the competition "Robot" have been updated.' },
  ],
  [
    "one requested document",
    (language) => ({
      title: documentRequest(language).title("Robot", 1),
      body: documentRequest(language).body({
        institutionName: "Kampus Uji",
        documentTitle: "KTP",
        due: "BESOK",
      }),
    }),
    {
      title: "Dokumen diminta untuk Robot",
      body: 'Kampus Uji meminta "KTP" paling lambat BESOK. Pendaftaran Anda tetap aktif.',
    },
    {
      title: "Document requested for Robot",
      body: 'Kampus Uji asks for "KTP" by BESOK. Your registration stays active.',
    },
  ],
  [
    "a list of one document",
    (language) => wordDocumentList(language, '"KTP"', 1),
    {
      title: "Dokumen diminta untuk Robot",
      body: 'Kampus Uji meminta dokumen berikut: "KTP". Batas unggah: BESOK.',
    },
    {
      title: "Document requested for Robot",
      body: 'Kampus Uji asks for this document: "KTP". Upload deadline: BESOK.',
    },
  ],
  [
    "a list of two documents",
    (language) => wordDocumentList(language, '"KTP", "Rapor"', 2),
    {
      title: "Dokumen diminta untuk Robot",
      body: 'Kampus Uji meminta dokumen berikut: "KTP", "Rapor". Batas unggah: BESOK.',
    },
    {
      title: "Documents requested for Robot",
      body: 'Kampus Uji asks for these documents: "KTP", "Rapor". Upload deadline: BESOK.',
    },
  ],
  [
    "an accepted document",
    (language) => ({
      title: inboxIn(language).documentVerdict.titles.accepted("Robot"),
      body: inboxIn(language).documentVerdict.acceptedBody("KTP"),
    }),
    { title: "Dokumen diterima untuk Robot", body: 'Dokumen "KTP" Anda telah diterima.' },
    { title: "Document accepted for Robot", body: 'Your document "KTP" has been accepted.' },
  ],
  [
    "a document to upload again with a note",
    (language) => wordVerdict(language, "revision_requested", "Buram."),
    {
      title: "Dokumen perlu diunggah ulang untuk Robot",
      body: 'Dokumen "KTP" belum diterima. Alasan: Buram. Anda dapat mengunggah ulang.',
    },
    {
      title: "Upload your document again for Robot",
      body: 'Your document "KTP" has not been accepted. Reason: Buram. You can upload it again.',
    },
  ],
  [
    "a document to upload again without a note",
    (language) => wordVerdict(language, "revision_requested", null),
    {
      title: "Dokumen perlu diunggah ulang untuk Robot",
      body: 'Dokumen "KTP" belum diterima. Anda dapat mengunggah ulang.',
    },
    {
      title: "Upload your document again for Robot",
      body: 'Your document "KTP" has not been accepted. You can upload it again.',
    },
  ],
  [
    "a rejected document with a note",
    (language) => wordVerdict(language, "rejected", "Buram."),
    {
      title: "Dokumen ditolak untuk Robot",
      body: 'Dokumen "KTP" belum diterima. Alasan: Buram.',
    },
    {
      title: "Document rejected for Robot",
      body: 'Your document "KTP" has not been accepted. Reason: Buram.',
    },
  ],
  [
    "a rejected document without a note",
    (language) => wordVerdict(language, "rejected", null),
    { title: "Dokumen ditolak untuk Robot", body: 'Dokumen "KTP" belum diterima.' },
    { title: "Document rejected for Robot", body: 'Your document "KTP" has not been accepted.' },
  ],
  [
    "a removal of a person who did not pay",
    (language) => wordRemoval(language, false),
    {
      title: "Anda dihapus dari lomba",
      body: "Penyelenggara menghapus Anda dari Robot. Alasan: Curang",
    },
    {
      title: "You were removed from the competition",
      body: "The organizer removed you from Robot. Reason: Curang",
    },
  ],
  [
    "a removal of a payer",
    (language) => wordRemoval(language, true),
    {
      title: "Anda dihapus dari lomba",
      body: "Penyelenggara menghapus Anda dari Robot. Alasan: Curang\n\nPembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
    },
    {
      title: "You were removed from the competition",
      body: "The organizer removed you from Robot. Reason: Curang\n\nIf you transferred money, it is with the organizer, not with Lombakita, so contact the organizer for a refund.",
    },
  ],
  [
    "an undone removal",
    (language) => {
      const notice = buildParticipantRemovalUndoneNotice({ competitionTitle: "Robot", language });
      return { title: notice.inboxTitle, body: notice.body };
    },
    {
      title: "Penghapusan dibatalkan",
      body: "Penghapusan Anda dari Robot dibatalkan oleh penyelenggara.",
    },
    { title: "Removal undone", body: "The organizer undid your removal from Robot." },
  ],
];

describe("the title and body of each notice about a registration", () => {
  it.each(wordedCases)("words %s in both languages", (_name, word, indonesian, english) => {
    expect(word("id")).toEqual(indonesian);
    expect(word("en")).toEqual(english);
  });
});

// Each select() shifts the next canned result, whichever way the query is chained.
const makeDb = (results: unknown[][]) => ({
  select: () => {
    const rows = results.shift() ?? [];
    const chain: Record<string, unknown> = {
      from: () => chain,
      where: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      limit: () => Promise.resolve(rows),
    };
    return chain;
  },
});

const jobWith = <Job>(data: Record<string, unknown>): Job => ({ id: "job_1", data }) as Job;

const RECIPIENT = [{ email: "peserta@seed.lombakita.local", language: "id", displayName: "Andi" }];
const COMPETITION = [{ title: "Robot" }];

type JobCase = {
  name: string;
  rows: unknown[][];
  links?: typeof groupLinks;
  run: () => Promise<void>;
  writer: typeof mockWriteInbox;
  email: keyof typeof emailSpies;
  row: { title: string; body: string };
  english: { row: { title: string; body: string }; sent: Record<string, unknown> };
};

const confirmationCase = (
  name: string,
  links: typeof groupLinks,
  body: string,
  englishBody: string,
): JobCase => ({
  name,
  rows: [RECIPIENT, COMPETITION, [{ registeredAt: new Date(0), categoryId: "cat_1" }]],
  links,
  run: () =>
    processRegistrationConfirmedJob(
      jobWith({
        registrationId: "reg_1",
        studentId: "u_1",
        competitionId: "comp_1",
        registrationType: "individual",
      }),
    ),
  writer: mockWriteInbox,
  email: "sendRegistrationConfirmedEmail",
  row: { title: "Pendaftaran dikonfirmasi", body },
  english: {
    row: { title: "Registration confirmed", body: englishBody },
    sent: {
      recipientId: "u_1",
      competitionTitle: "Robot",
      registrationType: "individual",
      registeredAt: new Date(0),
      groupLinks: links,
    },
  },
});

const submissionCase = (
  name: string,
  rows: unknown[][],
  body: string,
  englishBody: string,
): JobCase => ({
  name,
  rows,
  run: () =>
    processSubmissionReceivedJob(
      jobWith({
        submissionId: "sub_1",
        registrationId: "reg_1",
        competitionId: "comp_1",
        uploaderUserId: "u_1",
        recipientUserId: "u_2",
        version: 1,
        fileName: "karya.pdf",
      }),
    ),
  writer: mockWriteInbox,
  email: "sendSubmissionReceivedEmail",
  row: { title: "Karya diterima", body },
  english: {
    row: { title: "Submission received", body: englishBody },
    sent: { recipientId: "u_2", competitionTitle: "Robot", body: englishBody },
  },
});

const resultCase = (
  name: string,
  firstPublishedAt: Date,
  row: { title: string; body: string },
  englishRow: { title: string; body: string },
): JobCase => ({
  name,
  rows: [
    COMPETITION,
    [{ id: "res_1", publishedAt: new Date(1000), firstPublishedAt }],
    [{ userId: "u_1", email: "peserta@seed.lombakita.local", language: "id", displayName: "Andi" }],
  ],
  run: () =>
    processResultPublishedJob(jobWith({ registrationId: "reg_1", competitionId: "comp_1" })),
  writer: mockWriteLinkedInbox,
  email: "sendResultPublishedEmail",
  row,
  english: {
    row: englishRow,
    sent: { recipientId: "u_1", displayName: "Andi", competitionTitle: "Robot" },
  },
});

const verdictCase = (
  outcome: "accepted" | "rejected" | "revision_requested",
  reviewNote: string | null,
  row: { title: string; body: string },
  englishRow: { title: string; body: string },
): JobCase => ({
  name: `a document with the outcome ${outcome}`,
  rows: [RECIPIENT],
  run: () =>
    processRegistrationDocumentReviewedJob(
      jobWith({
        requestId: "req_1",
        userId: "u_1",
        competitionTitle: "Robot",
        title: "KTP",
        outcome,
        reviewNote,
        dueAtIso: null,
        epoch: 1,
      }),
    ),
  writer: mockWriteLinkedInbox,
  email: "sendRegistrationDocumentReviewedEmail",
  row,
  english: {
    row: englishRow,
    sent: {
      recipientId: "u_1",
      competitionTitle: "Robot",
      title: "KTP",
      outcome,
      reviewNote,
      dueAtIso: null,
    },
  },
});

const removedInEnglish = {
  title: "You were removed from the competition",
  body: "The organizer removed you from Robot. Reason: Curang",
};
const undoneInEnglish = {
  title: "Removal undone",
  body: "The organizer undid your removal from Robot.",
};

const jobCases: JobCase[] = [
  confirmationCase(
    "a confirmation",
    [],
    'Pendaftaran Anda untuk lomba "Robot" telah dikonfirmasi.',
    'Your registration for the competition "Robot" has been confirmed.',
  ),
  confirmationCase(
    "a confirmation with group links",
    groupLinks,
    `Pendaftaran Anda untuk lomba "Robot" telah dikonfirmasi. Gabung grup peserta: ${linksLine}`,
    `Your registration for the competition "Robot" has been confirmed. Join the participant group: ${linksLine}`,
  ),
  {
    name: "a cancellation",
    rows: [RECIPIENT, COMPETITION],
    run: () =>
      processRegistrationCancelledJob(
        jobWith({
          registrationId: "reg_1",
          studentId: "u_1",
          competitionId: "comp_1",
          registrationType: "individual",
        }),
      ),
    writer: mockWriteInbox,
    email: "sendRegistrationCancelledEmail",
    row: {
      title: "Pendaftaran dibatalkan",
      body: 'Pendaftaran Anda untuk lomba "Robot" telah dibatalkan.',
    },
    english: {
      row: {
        title: "Registration canceled",
        body: 'Your registration for the competition "Robot" has been canceled.',
      },
      sent: { recipientId: "u_1", competitionTitle: "Robot", registrationType: "individual" },
    },
  },
  submissionCase(
    "a submission of an individual",
    [RECIPIENT, COMPETITION, [{ registrationType: "individual", teamId: null }]],
    'Karya Anda diterima: karya.pdf untuk lomba "Robot".',
    'Your submission was received: karya.pdf for the competition "Robot".',
  ),
  submissionCase(
    "a submission of a team",
    [
      RECIPIENT,
      COMPETITION,
      [{ registrationType: "team", teamId: "team_1" }],
      [{ name: "Elang" }],
      [{ displayName: "Andi", username: "andi" }],
    ],
    'Karya Elang diterima: karya.pdf (diunggah Andi) untuk lomba "Robot".',
    'The submission of the team Elang was received: karya.pdf (uploaded by Andi) for the competition "Robot".',
  ),
  resultCase(
    "announced results",
    new Date(1000),
    { title: "Hasil diumumkan", body: 'Hasil lomba "Robot" telah diumumkan.' },
    {
      title: "Results announced",
      body: 'The results of the competition "Robot" have been announced.',
    },
  ),
  resultCase(
    "updated results",
    new Date(0),
    { title: "Hasil diperbarui", body: 'Hasil lomba "Robot" diperbarui.' },
    { title: "Results updated", body: 'The results of the competition "Robot" have been updated.' },
  ),
  {
    name: "one requested document",
    rows: [RECIPIENT],
    run: () =>
      processRegistrationDocumentRequestedJob(
        jobWith({
          requestId: "req_1",
          userId: "u_1",
          competitionTitle: "Robot",
          institutionName: "Kampus Uji",
          title: "KTP",
          instructions: null,
          dueAtIso: "2026-12-20T10:00:00.000Z",
          epoch: 1,
        }),
      ),
    writer: mockWriteLinkedInbox,
    email: "sendRegistrationDocumentRequestedEmail",
    row: {
      title: "Dokumen diminta untuk Robot",
      body: 'Kampus Uji meminta "KTP" paling lambat 20 Desember 2026. Pendaftaran Anda tetap aktif.',
    },
    english: {
      row: {
        title: "Document requested for Robot",
        body: 'Kampus Uji asks for "KTP" by 20 December 2026. Your registration stays active.',
      },
      sent: {
        recipientId: "u_1",
        competitionTitle: "Robot",
        institutionName: "Kampus Uji",
        title: "KTP",
        instructions: null,
        dueAtIso: "2026-12-20T10:00:00.000Z",
      },
    },
  },
  {
    name: "a list of requested documents",
    rows: [RECIPIENT],
    run: () =>
      processRegistrationDocumentsRequestedJob(
        jobWith({
          registrationId: "reg_1",
          userId: "u_1",
          competitionTitle: "Robot",
          institutionName: "Kampus Uji",
          titles: ["KTP", "Rapor"],
          dueAtIso: "2026-12-20T10:00:00.000Z",
        }),
      ),
    writer: mockWriteLinkedInbox,
    email: "sendRegistrationDocumentsRequestedEmail",
    row: {
      title: "Dokumen diminta untuk Robot",
      body: 'Kampus Uji meminta dokumen berikut: "KTP", "Rapor". Batas unggah: 20 Desember 2026 pukul 17.00.',
    },
    english: {
      row: {
        title: "Documents requested for Robot",
        body: 'Kampus Uji asks for these documents: "KTP", "Rapor". Upload deadline: 20 December 2026 at 17:00.',
      },
      sent: {
        recipientId: "u_1",
        competitionTitle: "Robot",
        institutionName: "Kampus Uji",
        titles: ["KTP", "Rapor"],
        dueAtIso: "2026-12-20T10:00:00.000Z",
      },
    },
  },
  verdictCase(
    "accepted",
    null,
    { title: "Dokumen diterima untuk Robot", body: 'Dokumen "KTP" Anda telah diterima.' },
    { title: "Document accepted for Robot", body: 'Your document "KTP" has been accepted.' },
  ),
  verdictCase(
    "revision_requested",
    "Buram.",
    {
      title: "Dokumen perlu diunggah ulang untuk Robot",
      body: 'Dokumen "KTP" belum diterima. Alasan: Buram. Anda dapat mengunggah ulang.',
    },
    {
      title: "Upload your document again for Robot",
      body: 'Your document "KTP" has not been accepted. Reason: Buram. You can upload it again.',
    },
  ),
  verdictCase(
    "rejected",
    null,
    { title: "Dokumen ditolak untuk Robot", body: 'Dokumen "KTP" belum diterima.' },
    { title: "Document rejected for Robot", body: 'Your document "KTP" has not been accepted.' },
  ),
  {
    name: "a removal",
    rows: [
      [{ userId: "u_1", registrationId: "reg_1", reason: "Curang", competitionTitle: "Robot" }],
      RECIPIENT,
    ],
    run: () =>
      processParticipantRemovedJob(jobWith({ removalId: "rem_1", includePaymentSentence: false })),
    writer: mockWriteLinkedInbox,
    email: "sendParticipantRemovalNoticeEmail",
    row: {
      title: "Anda dihapus dari lomba",
      body: "Penyelenggara menghapus Anda dari Robot. Alasan: Curang",
    },
    english: {
      row: removedInEnglish,
      sent: {
        kind: "participant_removed",
        recipientId: "u_1",
        notice: {
          inboxTitle: removedInEnglish.title,
          emailSubject: "You were removed from Robot",
          body: removedInEnglish.body,
        },
      },
    },
  },
  {
    name: "an undone removal",
    rows: [[{ userId: "u_1", registrationId: "reg_1", competitionTitle: "Robot" }], RECIPIENT],
    run: () => processParticipantRemovalUndoneJob(jobWith({ removalId: "rem_1" })),
    writer: mockWriteLinkedInbox,
    email: "sendParticipantRemovalNoticeEmail",
    row: {
      title: "Penghapusan dibatalkan",
      body: "Penghapusan Anda dari Robot dibatalkan oleh penyelenggara.",
    },
    english: {
      row: undoneInEnglish,
      sent: {
        kind: "participant_removal_undone",
        recipientId: "u_1",
        notice: {
          inboxTitle: undoneInEnglish.title,
          emailSubject: "Your removal from Robot was undone",
          body: undoneInEnglish.body,
        },
      },
    },
  },
];

describe("each job about a registration", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(jobCases)(
    "writes $name in Indonesian and hands the email that language",
    async ({ rows, links, run, writer, email, row }) => {
      mockGetDb.mockReturnValue(makeDb([...rows]));
      mockGroupLinks.mockResolvedValue(links ?? []);

      await run();

      expect(writer).toHaveBeenCalledOnce();
      const written = writer.mock.calls[0]![1] as { title: string; body: string };
      expect({ title: written.title, body: written.body }).toEqual(row);
      expect(emailSpies[email]).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ language: "id" }),
      );
    },
  );
});

// The same reads, for an account that has English saved.
const inEnglish = (reads: unknown[][]): unknown[][] =>
  reads.map((rows) =>
    rows.map((row) => {
      const columns = row as Record<string, unknown>;
      return "language" in columns ? { ...columns, language: "en" } : columns;
    }),
  );

describe("each job about a registration, for an account in English", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(jobCases)(
    "writes $name in English and hands the email that language",
    async ({ rows, links, run, writer, email, english }) => {
      mockGetDb.mockReturnValue(makeDb(inEnglish(rows)));
      mockGroupLinks.mockResolvedValue(links ?? []);

      await run();

      expect(writer).toHaveBeenCalledOnce();
      const written = writer.mock.calls[0]![1] as { title: string; body: string };
      expect({ title: written.title, body: written.body }).toEqual(english.row);
      expect(emailSpies[email]).toHaveBeenCalledExactlyOnceWith({
        ...english.sent,
        toEmail: "peserta@seed.lombakita.local",
        language: "en",
      });
    },
  );
});
