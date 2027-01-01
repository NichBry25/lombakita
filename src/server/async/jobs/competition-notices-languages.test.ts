// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteInbox, mockWriteLinkedInbox, mockPayerIds, emailSpies } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteInbox: vi.fn(),
    mockWriteLinkedInbox: vi.fn(),
    mockPayerIds: vi.fn(),
    emailSpies: {
      sendCompetitionEditedEmail: vi.fn(),
      sendCompetitionEventStartMovedEmail: vi.fn(),
      sendCompetitionCancelledEmail: vi.fn(),
      sendCompetitionCategoryCancelledEmail: vi.fn(),
      sendCompetitionFreezeNoticeEmail: vi.fn(),
      sendSavedListingReminderEmail: vi.fn(),
      sendRegistrantReminderEmail: vi.fn(),
    },
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/notifications/inbox-write", () => ({
  writeInboxNotificationSafely: mockWriteInbox,
  writeRegistrationLinkedInboxNotificationSafely: mockWriteLinkedInbox,
}));
vi.mock("@/server/notifications/inbox-duplicate-check", () => ({
  hasInboxNoticeSince: vi.fn(async () => false),
}));
vi.mock("@/server/notifications/notification-email", () => emailSpies);
vi.mock("@/server/finance/paid-registration", () => ({
  loadCompetitionPaymentGroupUserIds: mockPayerIds,
}));

import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import type {
  CompetitionFreezeNoticePayload,
  RegistrantReminderKind,
  SavedListingDeadlineKind,
  SavedListingReminderKind,
} from "@/server/async/contracts";
import { buildCabangEditNoticeBody } from "@/server/notifications/competition-change-summary";
import {
  registrantReminderBody,
  registrantReminderSubject,
  registrantReminderTitle,
} from "@/server/registrant-reminders/registrant-reminder-text";
import {
  processCompetitionCancelledJob,
  wordCancelledNoticeBody,
  wordFraudCancelledNoticeBody,
} from "./competition-cancelled";
import {
  processCompetitionCategoryCancelledJob,
  wordCabangCancelledNotice,
} from "./competition-category-cancelled";
import { processCompetitionEditedJob } from "./competition-edited";
import {
  processCompetitionEventStartMovedJob,
  wordEventStartMovedNotice,
} from "./competition-event-start-moved";
import {
  noticeWriterOf,
  processCompetitionFreezeNoticeJob,
  wordPaymentDeadlineSentence,
} from "./competition-freeze-notice";
import { processRegistrantReminderJob } from "./registrant-reminder";
import {
  processSavedListingReminderJob,
  reminderBodyOf,
  reminderTitleOf,
} from "./saved-listing-reminder";

type Notice = { title: string; body: string };
type WordedCase = [
  name: string,
  word: (language: AppLanguage) => Notice,
  indonesian: Notice,
  english: Notice,
];

const START = "2027-01-10T03:00:00.000Z";
const CLOSE = new Date("2027-01-10T03:00:00.000Z");
const EPOCH = new Date("2027-01-05T03:00:00.000Z").getTime();

const wordsOf = (language: AppLanguage) => wordsIn(COMPETITION_NOTICE_WORDS, language);

const wordEdit =
  (changedFields: string[], cabangTitle: string | null = null) =>
  (language: AppLanguage): Notice => ({
    title: wordsOf(language).edited.title,
    body: buildCabangEditNoticeBody({
      competitionTitle: "Robot",
      cabangTitle,
      changedFields,
      language,
    }),
  });

const editCase = (
  name: string,
  changedFields: string[],
  indonesianList: string,
  englishList: string,
): WordedCase => [
  name,
  wordEdit(changedFields),
  {
    title: "Lomba diperbarui",
    body: `"Robot" diperbarui oleh penyelenggara. Bagian yang berubah: ${indonesianList}.`,
  },
  {
    title: "Competition updated",
    body: `"Robot" was updated by the organizer. What changed: ${englishList}.`,
  },
];

const editCases: WordedCase[] = [
  editCase("a changed schedule", ["eventStartAt"], "jadwal", "schedule"),
  editCase("a changed fee", ["feeAmount"], "biaya", "fee"),
  editCase("a changed format", ["mode"], "format peserta", "participant format"),
  editCase("a changed location", ["location"], "lokasi", "location"),
  editCase("a changed title", ["title"], "judul", "title"),
  editCase("a changed link", ["slug"], "tautan", "link"),
  editCase(
    "a changed cancellation policy",
    ["allowCancellation"],
    "kebijakan pembatalan",
    "cancellation policy",
  ),
  editCase("a changed description", ["description"], "deskripsi", "description"),
  editCase(
    "a changed minimum",
    ["minimumParticipantEntries"],
    "minimum peserta",
    "minimum participants",
  ),
  editCase("changed prizes", ["prizes"], "hadiah", "prizes"),
  editCase("a changed city", ["locationCity"], "kota", "city"),
  editCase("a changed result date", ["resultAnnouncementAt"], "tanggal hasil", "result date"),
  editCase("changed group links", ["groupLinks"], "tautan grup", "group links"),
  editCase("a change of an unknown field", ["notAField"], "lainnya", "other details"),
  editCase("two changes", ["eventEndAt", "feeAmount"], "jadwal, biaya", "schedule and fee"),
  editCase(
    "three changes, one of them twice",
    ["registrationEndAt", "feeAmount", "eventStartAt", "prizes"],
    "jadwal, biaya, hadiah",
    "schedule, fee and prizes",
  ),
  editCase("no listed change", [], "detail", "details"),
  [
    "a change of one branch",
    wordEdit(["feeAmount"], "Biologi"),
    {
      title: "Lomba diperbarui",
      body: '"Robot" · Biologi diperbarui oleh penyelenggara. Bagian yang berubah: biaya.',
    },
    {
      title: "Competition updated",
      body: '"Robot" · Biologi was updated by the organizer. What changed: fee.',
    },
  ],
];

const wordCanceled =
  (reason: Record<AppLanguage, string> | null, isPayer: boolean) =>
  (language: AppLanguage): Notice => ({
    title: wordsOf(language).canceled.title,
    body: wordCancelledNoticeBody("Robot", reason?.[language] ?? null, isPayer, language),
  });

const wordFraudCanceled =
  (isPayer: boolean) =>
  (language: AppLanguage): Notice => ({
    title: wordsOf(language).canceled.title,
    body: wordFraudCancelledNoticeBody("Robot", isPayer, language),
  });

const minimumReason = {
  id: "Minimum peserta tidak tercapai.",
  en: "The minimum number of participants was not reached.",
};
const transferSentence = {
  id: "Jika Anda sudah melakukan transfer, dana tersebut ada di rekening penyelenggara. Hubungi penyelenggara secara langsung untuk pengembaliannya. Ketentuan lengkapnya ada di Syarat & Ketentuan Lombakita. /syarat-ketentuan#pembatalan-kompetisi",
  en: "If you already made a transfer, the money is in the organizer's account. Contact the organizer directly to get it back. The full terms are in the Lombakita Terms and Conditions. /en/syarat-ketentuan#pembatalan-kompetisi",
};
const fraudMoneySentence = {
  id: "Uang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.",
  en: "If you transferred money, it went into the organizer's account and is not handled by Lombakita. Keep your proof of transfer and report the transfer to your bank. If you need help, contact Lombakita staff through the Contact page.",
};
const withReason = {
  id: `"Robot" dibatalkan oleh penyelenggara. Alasan: ${minimumReason.id}`,
  en: `"Robot" was canceled by the organizer. Reason: ${minimumReason.en}`,
};
const withoutReason = {
  id: '"Robot" yang Anda daftarkan telah dibatalkan oleh penyelenggara.',
  en: '"Robot", which you registered for, was canceled by the organizer.',
};
const staffActorSentence = {
  id: '"Robot" dibatalkan oleh Lombakita karena melanggar pedoman lomba.',
  en: '"Robot" was canceled by Lombakita for breaking the competition guidelines.',
};

const canceledCase = (
  name: string,
  word: (language: AppLanguage) => Notice,
  indonesianBody: string,
  englishBody: string,
): WordedCase => [
  name,
  word,
  { title: "Lomba dibatalkan", body: indonesianBody },
  { title: "Competition canceled", body: englishBody },
];

const canceledCases: WordedCase[] = [
  canceledCase(
    "a cancellation with a reason to a payer",
    wordCanceled(minimumReason, true),
    `${withReason.id} ${transferSentence.id}`,
    `${withReason.en} ${transferSentence.en}`,
  ),
  canceledCase(
    "a cancellation with a reason to another participant",
    wordCanceled(minimumReason, false),
    withReason.id,
    withReason.en,
  ),
  canceledCase(
    "a cancellation without a reason to a payer",
    wordCanceled(null, true),
    `${withoutReason.id} ${transferSentence.id}`,
    `${withoutReason.en} ${transferSentence.en}`,
  ),
  canceledCase(
    "a cancellation without a reason to another participant",
    wordCanceled(null, false),
    withoutReason.id,
    withoutReason.en,
  ),
  canceledCase(
    "a fraud cancellation to a payer",
    wordFraudCanceled(true),
    `${staffActorSentence.id} ${fraudMoneySentence.id}`,
    `${staffActorSentence.en} ${fraudMoneySentence.en}`,
  ),
  canceledCase(
    "a fraud cancellation to another participant",
    wordFraudCanceled(false),
    staffActorSentence.id,
    staffActorSentence.en,
  ),
];

const CABANG = { categoryTitle: "Biologi", competitionTitle: "Robot" };
const branchOpening = {
  id: `Cabang "Biologi" di "Robot" dibatalkan oleh penyelenggara. Alasan: ${minimumReason.id}`,
  en: `The branch "Biologi" of "Robot" was canceled by the organizer. Reason: ${minimumReason.en}`,
};

const branchCases: WordedCase[] = [
  [
    "a canceled branch to a payer",
    (language) => wordCabangCancelledNotice(CABANG, true, language),
    {
      title: "Cabang lomba dibatalkan",
      body: `${branchOpening.id} Hubungi penyelenggara untuk pengembalian dana.`,
    },
    {
      title: "Competition branch canceled",
      body: `${branchOpening.en} If you already made a transfer, contact the organizer for a refund.`,
    },
  ],
  [
    "a canceled branch to another participant",
    (language) => wordCabangCancelledNotice(CABANG, false, language),
    { title: "Cabang lomba dibatalkan", body: branchOpening.id },
    { title: "Competition branch canceled", body: branchOpening.en },
  ],
  [
    "a moved start",
    (language) => wordEventStartMovedNotice("Robot", START, language),
    {
      title: "Jadwal acara berubah",
      body: "Acara Robot sekarang dimulai 10 Januari 2027 pukul 10.00.",
    },
    {
      title: "Event schedule changed",
      body: "Robot now starts on 10 January 2027 at 10:00.",
    },
  ],
];

const wordFreeze =
  (payload: Partial<CompetitionFreezeNoticePayload>) =>
  (language: AppLanguage): Notice => {
    const writeNotice = noticeWriterOf(
      {
        competitionId: "comp_1",
        note: "Catatan",
        guidelineItem: "tanpa-kata-sandi",
        epoch: EPOCH,
        ...payload,
      } as CompetitionFreezeNoticePayload,
      "Robot",
    );
    return writeNotice!(language);
  };

const freezeCases: WordedCase[] = [
  [
    "a freeze to the participants",
    wordFreeze({ kind: "frozen", audience: "participants" }),
    {
      title: "Lomba sedang diperiksa",
      body: '"Robot" sedang diperiksa staf Lombakita. Disarankan untuk tidak transfer terlebih dahulu. Pendaftaran Anda tetap tersimpan.',
    },
    {
      title: "Competition being checked",
      body: '"Robot" is being checked by Lombakita staff. If you still have a payment to make, we recommend that you do not transfer yet. Your registration or team stays saved.',
    },
  ],
  [
    "a lift to the participants",
    wordFreeze({ kind: "lifted", audience: "participants", dateCheckRequired: false }),
    {
      title: "Pemeriksaan selesai",
      body: '"Robot" selesai diperiksa. Pendaftaran Anda tetap tersimpan.',
    },
    {
      title: "Check finished",
      body: 'The check of "Robot" is finished. Your registration or team stays saved.',
    },
  ],
  [
    "a lift with a date check to the participants",
    wordFreeze({ kind: "lifted", audience: "participants", dateCheckRequired: true }),
    {
      title: "Pemeriksaan selesai",
      body: '"Robot" selesai diperiksa. Penyelenggara akan memperbarui jadwalnya sebelum pendaftaran dibuka kembali.',
    },
    {
      title: "Check finished",
      body: 'The check of "Robot" is finished. The organizer will update the schedule before registration opens again.',
    },
  ],
  [
    "a lift to the organizer",
    wordFreeze({ kind: "lifted", audience: "organizer", dateCheckRequired: false }),
    {
      title: "Pemeriksaan selesai",
      body: '"Robot" tidak lagi dibekukan. Catatan staf: Catatan.',
    },
    { title: "Check finished", body: '"Robot" is no longer frozen. Staff note: Catatan.' },
  ],
  [
    "a lift with a date check to the organizer",
    wordFreeze({ kind: "lifted", audience: "organizer", dateCheckRequired: true }),
    {
      title: "Pemeriksaan selesai",
      body: '"Robot" tidak lagi dibekukan. Catatan staf: Catatan. Batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan Tampilkan lagi.',
    },
    {
      title: "Check finished",
      body: '"Robot" is no longer frozen. Staff note: Catatan. The registration deadline passed during the check. Move the registration deadline later, then press “Show again”.',
    },
  ],
];

const guidelineText = {
  id: "Penyelenggara tidak meminta kata sandi, kode OTP, PIN, atau data rekening selain untuk pembayaran yang tertulis di halaman lomba.",
  en: "The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.",
};

const frozenOrganizerCase: WordedCase = [
  "a freeze to the organizer",
  wordFreeze({ kind: "frozen", audience: "organizer" }),
  {
    title: "Lomba Anda sedang diperiksa",
    body: `"Robot" dibekukan untuk diperiksa. Pedoman: ${guidelineText.id} Catatan staf: Catatan. Staf memutuskan paling lambat 12 Januari 2027. Selama pemeriksaan Anda tetap dapat memverifikasi atau menolak bukti transfer.`,
  },
  {
    title: "Your competition is being checked",
    body: `"Robot" was frozen for a check. Guideline: ${guidelineText.en} Staff note: Catatan. Staff will decide by 12 January 2027. If the competition is paid, you can still verify or reject proofs of transfer during the check.`,
  },
];

const fraudOrganizerCase = (
  frozenCompetitionTitles: string[],
  indonesianOthers: string,
  englishOthers: string,
): WordedCase => [
  `a fraud notice to the organizer with ${frozenCompetitionTitles.length} frozen with it`,
  wordFreeze({ kind: "cancelled_for_fraud", audience: "organizer", frozenCompetitionTitles }),
  {
    title: "Lomba Anda dibatalkan",
    body: `"Robot" dibatalkan oleh staf Lombakita karena penipuan. Pedoman: ${guidelineText.id} Catatan staf: Catatan. Institusi Anda ditangguhkan.${indonesianOthers} Jika keberatan, hubungi staf Lombakita lewat halaman kontak.`,
  },
  {
    title: "Your competition was canceled",
    body: `"Robot" was canceled by Lombakita staff because of fraud. Guideline: ${guidelineText.en} Staff note: Catatan. Your institution is suspended.${englishOthers} If you disagree, contact Lombakita staff through the Contact page.`,
  },
];

const organizerGuidelineCases: WordedCase[] = [
  frozenOrganizerCase,
  fraudOrganizerCase([], "", ""),
  fraudOrganizerCase(
    ["Puisi"],
    ' Lomba Anda yang lain ikut dibekukan sampai staf memutuskan: "Puisi".',
    ' Your other competition is also frozen until staff decide: "Puisi".',
  ),
  fraudOrganizerCase(
    ["Puisi", "Cerpen"],
    ' Lomba Anda yang lain ikut dibekukan sampai staf memutuskan: "Puisi", "Cerpen".',
    ' Your other competitions are also frozen until staff decide: "Puisi", "Cerpen".',
  ),
];

const wordedCases: WordedCase[] = [
  ...editCases,
  ...canceledCases,
  ...branchCases,
  ...freezeCases,
  ...organizerGuidelineCases,
];

describe("the title and body of each notice about a competition", () => {
  it.each(wordedCases)("words %s in both languages", (_name, word, indonesian, english) => {
    expect(word("id")).toEqual(indonesian);
    expect(word("en")).toEqual(english);
  });

  it("words the new payment deadline in both languages", () => {
    expect(wordPaymentDeadlineSentence(CLOSE, "id")).toBe(
      "Anda bisa melanjutkan pembayaran sampai 10 Januari 2027 pukul 10.00 WIB.",
    );
    expect(wordPaymentDeadlineSentence(CLOSE, "en")).toBe(
      "You can continue your payment until 10 January 2027 at 10:00 WIB.",
    );
  });
});

describe("the reminder of a saved competition in both languages", () => {
  it.each<[SavedListingDeadlineKind, SavedListingReminderKind, string, string]>([
    [
      "registration_close",
      "three_days",
      "Pendaftaran Robot ditutup dalam 3 hari",
      "Registration for Robot closes in 3 days",
    ],
    [
      "registration_close",
      "one_day",
      "Pendaftaran Robot ditutup besok",
      "Registration for Robot closes tomorrow",
    ],
    [
      "submission_deadline",
      "three_days",
      "Pengumpulan karya Robot ditutup dalam 3 hari",
      "Submissions for Robot close in 3 days",
    ],
    [
      "submission_deadline",
      "one_day",
      "Pengumpulan karya Robot ditutup besok",
      "Submissions for Robot close tomorrow",
    ],
  ])("titles %s %s", (deadlineKind, reminderKind, indonesian, english) => {
    expect(reminderTitleOf(deadlineKind, reminderKind, "Robot", "id")).toBe(indonesian);
    expect(reminderTitleOf(deadlineKind, reminderKind, "Robot", "en")).toBe(english);
  });

  const cabang = (title: string) => ({ title, closeAt: CLOSE, hasTime: true, cancelled: false });
  const listing = {
    title: "Robot",
    slug: "robot",
    institutionSlug: "kampus",
    isHosted: true,
  };

  it.each([
    [
      "a date and a time",
      listing,
      [],
      ["Ditutup 10 Januari 2027 pukul 10.00."],
      ["Closes on 10 January 2027 at 10:00."],
    ],
    [
      "one branch of two",
      listing,
      [cabang("Biologi"), { ...cabang("Kimia"), closeAt: null }],
      ["Ditutup 10 Januari 2027 pukul 10.00.", "Cabang: Biologi."],
      ["Closes on 10 January 2027 at 10:00.", "Branch: Biologi."],
    ],
    [
      "two branches",
      listing,
      [cabang("Biologi"), cabang("Kimia")],
      ["Ditutup 10 Januari 2027 pukul 10.00.", "Cabang: Biologi, Kimia."],
      ["Closes on 10 January 2027 at 10:00.", "Branches: Biologi, Kimia."],
    ],
    [
      "a repost",
      { ...listing, isHosted: false },
      [],
      ["Ditutup 10 Januari 2027.", "Daftar lewat tautan penyelenggara."],
      ["Closes on 10 January 2027.", "Register through the organizer's link."],
    ],
  ])("words the body with %s", (_name, facts, cabangCloses, indonesian, english) => {
    const input = {
      listing: facts,
      deadlineKind: "registration_close" as const,
      closeAt: CLOSE,
      cabangCloses,
    };

    expect(reminderBodyOf({ ...input, language: "id" }).split("\n")).toEqual(indonesian);
    expect(reminderBodyOf({ ...input, language: "en" }).split("\n")).toEqual(english);
  });
});

describe("the reminder of a registration in both languages", () => {
  it.each<[RegistrantReminderKind, string, string]>([
    [
      "submission_three_days",
      "Batas pengumpulan karya 3 hari lagi",
      "Submission deadline in 3 days",
    ],
    ["submission_one_day", "Batas pengumpulan karya besok", "Submission deadline tomorrow"],
    ["event_start_one_day", "Lomba dimulai besok", "Competition starts tomorrow"],
  ])("words %s", (reminderKind, indonesian, english) => {
    expect(registrantReminderTitle(reminderKind, "id")).toBe(indonesian);
    expect(registrantReminderTitle(reminderKind, "en")).toBe(english);
    expect(registrantReminderSubject(reminderKind, "Robot", "id")).toBe(`${indonesian} · Robot`);
    expect(registrantReminderSubject(reminderKind, "Robot", "en")).toBe(`${english} · Robot`);
  });

  it("writes the date in the language of the reader", () => {
    const input = { competitionTitle: "Robot", cabangTitle: "Biologi", dueFor: CLOSE };

    expect(registrantReminderBody({ ...input, hasTime: true, language: "id" })).toBe(
      "Robot · Biologi: 10 Januari 2027 pukul 10.00.",
    );
    expect(registrantReminderBody({ ...input, hasTime: true, language: "en" })).toBe(
      "Robot · Biologi: 10 January 2027 at 10:00.",
    );
  });
});

describe("the money sentences and the fraud notice", () => {
  const everyBody = (language: AppLanguage) => wordedCases.map(([, word]) => word(language).body);

  it.each(["id", "en"] as const)(
    "name no organizer as the one who canceled for fraud (%s)",
    (language) => {
      const bodies = [true, false].map((isPayer) => wordFraudCanceled(isPayer)(language).body);

      for (const body of bodies) {
        expect(body).not.toMatch(/dibatalkan oleh penyelenggara|canceled by the organizer/);
      }
    },
  );

  it.each(["id", "en"] as const)("promise no money from Lombakita (%s)", (language) => {
    const promise =
      /Lombakita[^.]*(mengembalikan|pengembalian|kembalikan|refund|return|pay[s]? (you )?back)/i;

    for (const body of everyBody(language)) {
      expect(body).not.toMatch(promise);
    }
  });
});

// Each select() shifts the next canned result, whichever way the query is chained.
const stageReads = (reads: unknown[][]): void => {
  const queue = [...reads];
  mockGetDb.mockReturnValue({
    select: () => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {
        limit: () => Promise.resolve(rows),
        then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      for (const step of ["from", "innerJoin", "leftJoin", "where", "orderBy"]) {
        chain[step] = () => chain;
      }
      return chain;
    },
  });
};

const jobWith = <Job>(data: Record<string, unknown>): Job => ({ id: "job_1", data }) as Job;

const person = { userId: "u_1", email: "peserta@seed.lombakita.local", language: "id" };
const emailTo = { toEmail: person.email, recipientId: person.userId };

type JobCase = {
  name: string;
  run: () => Promise<void>;
  reads: unknown[][];
  writer: typeof mockWriteInbox;
  email: keyof typeof emailSpies;
  row: Notice;
  sent: Record<string, unknown>;
};

const runEventStartMoved = () =>
  processCompetitionEventStartMovedJob(
    jobWith({ competitionId: "comp_1", newEventStartAtIso: START }),
  );
const runCategoryCancelled = () =>
  processCompetitionCategoryCancelledJob(
    jobWith({ competitionId: "comp_1", categoryId: "cat_1", epoch: EPOCH }),
  );
const runFreezeLift = () =>
  processCompetitionFreezeNoticeJob(
    jobWith({
      competitionId: "comp_1",
      kind: "lifted",
      audience: "participants",
      dateCheckRequired: false,
      epoch: EPOCH,
    }),
    new Date("2027-01-06T03:00:00.000Z"),
  );
const runSavedReminder = () =>
  processSavedListingReminderJob(
    jobWith({
      userId: "u_1",
      competitionId: "comp_1",
      deadlineKind: "registration_close",
      reminderKind: "one_day",
      closeAt: CLOSE.toISOString(),
    }),
  );

const categoryRead = [
  {
    competitionTitle: "Robot",
    competitionSlug: "robot",
    institutionSlug: "kampus",
    categoryTitle: "Biologi",
  },
];
const freezeCompetitionRead = [
  { title: "Robot", slug: "robot", institutionId: "inst_1", institutionSlug: "kampus" },
];
const repostListingRead = [
  { title: "Robot", slug: "robot", channel: "repost", institutionSlug: "kampus" },
];

const jobCases: JobCase[] = [
  {
    name: "a changed competition",
    run: () =>
      processCompetitionEditedJob(
        jobWith({
          competitionId: "comp_1",
          categoryId: "cat_1",
          changedFields: ["feeAmount"],
          epoch: EPOCH,
        }),
      ),
    reads: [[{ title: "Robot", cabangTitle: "Biologi", cabangCount: 1 }], [person]],
    writer: mockWriteInbox,
    email: "sendCompetitionEditedEmail",
    row: {
      title: "Lomba diperbarui",
      body: '"Robot" diperbarui oleh penyelenggara. Bagian yang berubah: biaya.',
    },
    sent: { ...emailTo, competitionTitle: "Robot", changeCategories: ["biaya"] },
  },
  {
    name: "a moved start",
    run: runEventStartMoved,
    reads: [[{ title: "Robot" }], [{ ...person, registrationId: "reg_1" }]],
    writer: mockWriteLinkedInbox,
    email: "sendCompetitionEventStartMovedEmail",
    row: {
      title: "Jadwal acara berubah",
      body: "Acara Robot sekarang dimulai 10 Januari 2027 pukul 10.00.",
    },
    sent: { ...emailTo, competitionTitle: "Robot", newEventStartAtIso: START },
  },
  {
    name: "a canceled competition",
    run: () => processCompetitionCancelledJob(jobWith({ competitionId: "comp_1", epoch: EPOCH })),
    reads: [
      [{ title: "Robot", slug: "robot", institutionSlug: "kampus", cancellationReason: null }],
      [{ ...person, registrationId: "reg_1", registrationCancellationReason: "institution" }],
    ],
    writer: mockWriteLinkedInbox,
    email: "sendCompetitionCancelledEmail",
    row: { title: "Lomba dibatalkan", body: withoutReason.id },
    sent: {
      ...emailTo,
      competitionTitle: "Robot",
      cancellationReason: undefined,
      transferRefundNotice: false,
      publicCompetition: undefined,
      cancelledForFraud: false,
    },
  },
  {
    name: "a canceled branch",
    run: runCategoryCancelled,
    reads: [categoryRead, [person]],
    writer: mockWriteInbox,
    email: "sendCompetitionCategoryCancelledEmail",
    row: { title: "Cabang lomba dibatalkan", body: branchOpening.id },
    sent: {
      ...emailTo,
      competitionTitle: "Robot",
      categoryTitle: "Biologi",
      transferRefundNotice: false,
      publicCompetition: { institutionSlug: "kampus", competitionSlug: "robot" },
    },
  },
  {
    name: "a lift with a running payment",
    run: runFreezeLift,
    reads: [
      freezeCompetitionRead,
      [person],
      [],
      [
        {
          id: "pay_1",
          payerUserId: "u_1",
          dueAt: CLOSE,
          anchorTeamId: null,
          proofStatus: null,
          resubmissionAllowed: null,
        },
      ],
      [],
    ],
    writer: mockWriteInbox,
    email: "sendCompetitionFreezeNoticeEmail",
    row: {
      title: "Pemeriksaan selesai",
      body: '"Robot" selesai diperiksa. Pendaftaran Anda tetap tersimpan. Anda bisa melanjutkan pembayaran sampai 10 Januari 2027 pukul 10.00 WIB.',
    },
    sent: {
      ...emailTo,
      title: "Pemeriksaan selesai",
      body: '"Robot" selesai diperiksa. Pendaftaran Anda tetap tersimpan. Anda bisa melanjutkan pembayaran sampai 10 Januari 2027 pukul 10.00 WIB.',
      audience: "participants",
      institutionSlug: "kampus",
      competitionSlug: "robot",
    },
  },
  {
    name: "a reminder of a saved competition",
    run: runSavedReminder,
    reads: [[{ email: person.email, language: "id" }], repostListingRead, []],
    writer: mockWriteInbox,
    email: "sendSavedListingReminderEmail",
    row: {
      title: "Pendaftaran Robot ditutup besok",
      body: "Ditutup 10 Januari 2027.\nDaftar lewat tautan penyelenggara.",
    },
    sent: {
      ...emailTo,
      title: "Pendaftaran Robot ditutup besok",
      body: "Ditutup 10 Januari 2027.\nDaftar lewat tautan penyelenggara.",
      institutionSlug: "kampus",
      competitionSlug: "robot",
    },
  },
  {
    name: "a reminder of a registration",
    run: () =>
      processRegistrantReminderJob(
        jobWith({
          userId: "u_1",
          categoryId: "cat_1",
          reminderKind: "event_start_one_day",
          dueFor: CLOSE.toISOString(),
          epoch: EPOCH,
        }),
      ),
    reads: [
      [
        {
          email: person.email,
          language: "id",
          competitionTitle: "Robot",
          competitionSlug: "robot",
          institutionSlug: "kampus",
          cabangTitle: "Biologi",
          cabangCount: 1,
          hasTime: false,
        },
      ],
    ],
    writer: mockWriteInbox,
    email: "sendRegistrantReminderEmail",
    row: { title: "Lomba dimulai besok", body: "Robot: 10 Januari 2027 pukul 10.00." },
    sent: {
      ...emailTo,
      subject: "Lomba dimulai besok · Robot",
      body: "Robot: 10 Januari 2027 pukul 10.00.",
      institutionSlug: "kampus",
      competitionSlug: "robot",
    },
  },
];

describe("the jobs word their notices in Indonesian", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(jobCases)(
    "for $name, in the inbox and in the email",
    async ({ run, reads, writer, email, row, sent }) => {
      stageReads(reads);
      mockPayerIds.mockResolvedValue(new Set<string>());

      await run();

      expect(writer).toHaveBeenCalledOnce();
      expect(writer.mock.calls[0]![1]).toMatchObject(row);
      expect(emailSpies[email]).toHaveBeenCalledOnce();
      expect(emailSpies[email].mock.calls[0]![0]).toEqual({ ...sent, language: "id" });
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

describe("the jobs hand the saved language to the email", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(jobCases)("for $name, to an account in English", async ({ run, reads, email }) => {
    stageReads(inEnglish(reads));
    mockPayerIds.mockResolvedValue(new Set<string>());

    await run();

    expect(emailSpies[email]).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ language: "en" }),
    );
  });
});

const englishPerson = { userId: "u_2", email: "participant@seed.lombakita.local", language: "en" };
const emailToEnglishPerson = { toEmail: englishPerson.email, recipientId: englishPerson.userId };

type ReaderCase = {
  name: string;
  run: () => Promise<void>;
  reads: unknown[][];
  writer: typeof mockWriteInbox;
  email: keyof typeof emailSpies;
  rows: (Notice & { userId: string })[];
  sent: Record<string, unknown>[];
};

const movedInIndonesian = {
  title: "Jadwal acara berubah",
  body: "Acara Robot sekarang dimulai 10 Januari 2027 pukul 10.00.",
};
const movedInEnglish = {
  title: "Event schedule changed",
  body: "Robot now starts on 10 January 2027 at 10:00.",
};
const branchSent = {
  competitionTitle: "Robot",
  categoryTitle: "Biologi",
  transferRefundNotice: false,
  publicCompetition: { institutionSlug: "kampus", competitionSlug: "robot" },
};
const liftedInIndonesian = {
  title: "Pemeriksaan selesai",
  body: '"Robot" selesai diperiksa. Pendaftaran Anda tetap tersimpan. Anda bisa melanjutkan pembayaran sampai 10 Januari 2027 pukul 10.00 WIB.',
};
const liftedInEnglish = {
  title: "Check finished",
  body: 'The check of "Robot" is finished. Your registration or team stays saved. You can continue your payment until 10 January 2027 at 10:00 WIB.',
};
const liftedSent = {
  audience: "participants",
  institutionSlug: "kampus",
  competitionSlug: "robot",
};
const savedInEnglish = {
  title: "Registration for Robot closes tomorrow",
  body: "Closes on 10 January 2027.\nRegister through the organizer's link.",
};

const readerCases: ReaderCase[] = [
  {
    name: "a moved start",
    run: runEventStartMoved,
    reads: [
      [{ title: "Robot" }],
      [
        { ...person, registrationId: "reg_1" },
        { ...englishPerson, registrationId: "reg_2" },
      ],
    ],
    writer: mockWriteLinkedInbox,
    email: "sendCompetitionEventStartMovedEmail",
    rows: [
      { userId: "u_1", ...movedInIndonesian },
      { userId: "u_2", ...movedInEnglish },
    ],
    sent: [
      { ...emailTo, competitionTitle: "Robot", newEventStartAtIso: START, language: "id" },
      {
        ...emailToEnglishPerson,
        competitionTitle: "Robot",
        newEventStartAtIso: START,
        language: "en",
      },
    ],
  },
  {
    name: "a canceled branch",
    run: runCategoryCancelled,
    reads: [categoryRead, [person, englishPerson]],
    writer: mockWriteInbox,
    email: "sendCompetitionCategoryCancelledEmail",
    rows: [
      { userId: "u_1", title: "Cabang lomba dibatalkan", body: branchOpening.id },
      { userId: "u_2", title: "Competition branch canceled", body: branchOpening.en },
    ],
    sent: [
      { ...emailTo, ...branchSent, language: "id" },
      { ...emailToEnglishPerson, ...branchSent, language: "en" },
    ],
  },
  {
    name: "a lift with two running payments",
    run: runFreezeLift,
    reads: [
      freezeCompetitionRead,
      [person, englishPerson],
      [],
      [
        {
          id: "pay_1",
          payerUserId: "u_1",
          dueAt: CLOSE,
          anchorTeamId: null,
          proofStatus: null,
          resubmissionAllowed: null,
        },
        {
          id: "pay_2",
          payerUserId: "u_2",
          dueAt: CLOSE,
          anchorTeamId: null,
          proofStatus: null,
          resubmissionAllowed: null,
        },
      ],
      [],
    ],
    writer: mockWriteInbox,
    email: "sendCompetitionFreezeNoticeEmail",
    rows: [
      { userId: "u_1", ...liftedInIndonesian },
      { userId: "u_2", ...liftedInEnglish },
    ],
    sent: [
      { ...emailTo, ...liftedInIndonesian, ...liftedSent, language: "id" },
      { ...emailToEnglishPerson, ...liftedInEnglish, ...liftedSent, language: "en" },
    ],
  },
  {
    name: "a reminder of a saved competition",
    run: runSavedReminder,
    reads: [[{ email: englishPerson.email, language: "en" }], repostListingRead, []],
    writer: mockWriteInbox,
    email: "sendSavedListingReminderEmail",
    rows: [{ userId: "u_1", ...savedInEnglish }],
    sent: [
      {
        toEmail: englishPerson.email,
        recipientId: "u_1",
        ...savedInEnglish,
        institutionSlug: "kampus",
        competitionSlug: "robot",
        language: "en",
      },
    ],
  },
];

describe("the jobs write each inbox row in the language of its reader", () => {
  afterEach(() => vi.clearAllMocks());

  it.each(readerCases)(
    "for $name, in the inbox and in the email",
    async ({ run, reads, writer, email, rows, sent }) => {
      stageReads(reads);
      mockPayerIds.mockResolvedValue(new Set<string>());

      await run();

      const written = writer.mock.calls.map((call) => call[1]);
      expect(written).toMatchObject(rows);
      const handedToEmail = emailSpies[email].mock.calls.map((call) => call[0]);
      expect(handedToEmail).toEqual(sent);
    },
  );
});
