// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/env.server", () => ({
  serverEnv: { appBaseUrl: "https://lombakita.local", appEnv: "test" },
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
const { mockGetDb, mockWriteInbox, emailSpies } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockWriteInbox: vi.fn(),
  emailSpies: {
    sendHostTrustRemovedEmail: vi.fn(),
    sendInstitutionTickNoticeEmail: vi.fn(),
    sendRecruiterVerificationApprovedEmail: vi.fn(),
    sendRecruiterVerificationRejectedEmail: vi.fn(),
    sendRepostNoticeEmail: vi.fn(),
  },
}));

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/notifications/inbox-write", () => ({
  writeInboxNotificationSafely: mockWriteInbox,
}));
vi.mock("@/server/notifications/notification-email", () => emailSpies);

import type { AppLanguage } from "@/lib/language/app-languages";
import type {
  InstitutionTickNoticeKind,
  OrganizerActivityKind,
  RepostNoticeKind,
} from "@/server/async/contracts";
import type { Database } from "@/server/db/client";
import {
  organizerActivityBody,
  organizerActivityTitle,
} from "@/server/notifications/organizer-activity-text";
import { makeSequencedSelect, type SelectRows } from "@/server/testing/operator-writer-stubs";
import { processHostTrustRemovedJob, wordTrustRemovedNotice } from "./host-trust-removed";
import { noticeWordsOf, processInstitutionTickNoticeJob } from "./institution-tick-notice";
import {
  buildHostCheckApprovalNotice,
  buildTrustRaiseNotice,
  processRecruiterVerificationApprovedJob,
} from "./recruiter-verification-approved";
import {
  buildHostCheckTurnDownNotice,
  buildRequestRejectedNotice,
  processRecruiterVerificationRejectedJob,
} from "./recruiter-verification-rejected";
import { processRepostNoticeJob, wordRepostNotice } from "./repost-notice";

const LANGUAGES = ["id", "en"] as const;

type Notice = { title: string; body: string };

type NoticeCase = {
  name: string;
  build: (language: AppLanguage) => Notice | Promise<Notice>;
  expected: Record<AppLanguage, Notice>;
};

const tickFor =
  (kind: InstitutionTickNoticeKind, reason?: string) =>
  (language: AppLanguage): Notice =>
    noticeWordsOf(
      kind,
      {
        name: "Kampus Uji",
        // 10.00 WIB on 5 January 2027.
        dueAt: "2027-01-05T03:00:00.000Z",
        reason,
        institutionSlug: "kampus-uji",
      },
      language,
    );

const revokedTitles = { id: "Centang institusi dicabut", en: "Institution checkmark removed" };
const paidBlocked = {
  id: "Lomba berbayar baru tidak dapat diterbitkan sampai centang didapat lagi.",
  en: "New paid competitions cannot be published until the checkmark is earned again.",
};
const turnedDownTitles = {
  id: "Permintaan centang belum disetujui",
  en: "Checkmark request not approved yet",
};

const tickCases: NoticeCase[] = [
  {
    name: "a granted checkmark",
    build: tickFor("tick_granted"),
    expected: {
      id: {
        title: "Institusi Anda terverifikasi",
        body: "Kampus Uji kini memiliki centang terverifikasi.",
      },
      en: {
        title: "Your institution is verified",
        body: "Kampus Uji now has the verified checkmark.",
      },
    },
  },
  {
    name: "a request turned down with a note",
    build: tickFor("tick_request_turned_down", "Berkas buram"),
    expected: {
      id: {
        title: turnedDownTitles.id,
        body: "Catatan staf: Berkas buram. Perbaiki lalu kirim lagi.",
      },
      en: {
        title: turnedDownTitles.en,
        body: "Staff note: Berkas buram. Fix your request, then send it again.",
      },
    },
  },
  {
    name: "a request turned down with no note",
    build: tickFor("tick_request_turned_down"),
    expected: {
      id: {
        title: turnedDownTitles.id,
        body: "Periksa lagi syarat jalur yang Anda pilih lalu kirim lagi.",
      },
      en: {
        title: turnedDownTitles.en,
        body: "Check the requirements of the route you chose, then send it again.",
      },
    },
  },
  {
    name: "a revoked checkmark",
    build: tickFor("tick_revoked", "Nama tidak cocok"),
    expected: {
      id: { title: revokedTitles.id, body: `Alasan: Nama tidak cocok. ${paidBlocked.id}` },
      en: { title: revokedTitles.en, body: `Reason: Nama tidak cocok. ${paidBlocked.en}` },
    },
  },
  {
    name: "a name proof that never came",
    build: tickFor("tick_removed_name_proof"),
    expected: {
      id: {
        title: revokedTitles.id,
        body: `Bukti nama Kampus Uji tidak kami terima dalam 28 hari. ${paidBlocked.id}`,
      },
      en: {
        title: revokedTitles.en,
        body: `We did not receive a name proof for Kampus Uji within 28 days. ${paidBlocked.en}`,
      },
    },
  },
  {
    name: "a checked name",
    build: tickFor("name_checked"),
    expected: {
      id: {
        title: "Nama institusi sudah diperiksa",
        body: "Lomba berbayar Kampus Uji kini dapat diterbitkan. Buka drafnya, lanjutkan ke langkah terakhir, lalu tekan Terbitkan.",
      },
      en: {
        title: "Institution name checked",
        body: "Paid competitions of Kampus Uji can now be published. If you have a paid draft, open it, go to the last step, then press Publish.",
      },
    },
  },
  {
    name: "a requested name proof",
    build: tickFor("name_proof_requested", "Nama mirip"),
    expected: {
      id: {
        title: "Buktikan nama institusi Anda",
        body: "Staf meminta bukti bahwa Kampus Uji berhak memakai nama ini. Catatan staf: Nama mirip. Kirim dokumen sebagai bukti sebelum 5 Januari 2027. Tanpa bukti, centang dicabut otomatis.",
      },
      en: {
        title: "Prove the name of your institution",
        body: "Lombakita staff asked for proof that Kampus Uji has the right to use this name. Staff note: Nama mirip. Send documents as proof before 5 January 2027. Without proof, the checkmark is removed automatically.",
      },
    },
  },
  {
    name: "a name proof reminder",
    build: tickFor("name_proof_reminder"),
    expected: {
      id: {
        title: "Sisa 7 hari untuk bukti nama",
        body: "Kirim dokumen sebagai bukti nama Kampus Uji sebelum 5 Januari 2027. Tanpa bukti, centang dicabut otomatis.",
      },
      en: {
        title: "7 days left for the name proof",
        body: "Send documents as proof of the name Kampus Uji before 5 January 2027. Without proof, the checkmark is removed automatically.",
      },
    },
  },
  {
    name: "a rename by staff",
    build: tickFor("renamed_by_staff", "Salah eja"),
    expected: {
      id: {
        title: "Nama institusi diubah staf",
        body: "Nama: Kampus Uji. Alamat: https://lombakita.local/institution/kampus-uji. Alasan: Salah eja.",
      },
      en: {
        title: "Institution name changed by Lombakita staff",
        body: "Name: Kampus Uji. Address: https://lombakita.local/en/institution/kampus-uji. Reason: Salah eja.",
      },
    },
  },
];

const stubDb = (rows: SelectRows) =>
  ({ select: makeSequencedSelect([rows]) }) as unknown as Database;

const draftRow = { title: "Lomba Esai", slug: "lomba-esai", institutionSlug: "budi" };

const competitionRow = (status: string, hasPaidCabang: boolean) => ({
  ...draftRow,
  status,
  hasPaidCabang,
});

const approvalFor = (rows: SelectRows) => (language: AppLanguage) =>
  buildHostCheckApprovalNotice(stubDb(rows), "u_1", "comp_1", language);

const raisedTitles = {
  id: "Akun Anda kini penyelenggara tepercaya",
  en: "Your account is now a trusted organizer",
};
const approvedTitles = {
  id: "Lomba Anda lolos pemeriksaan",
  en: "Your competition passed the check",
};
const turnDownTitles = {
  id: "Lomba Anda belum dapat tayang",
  en: "Your competition cannot go live yet",
};
const requestTitles = {
  id: "Permohonan penyelenggara terverifikasi ditolak",
  en: "Verified organizer request rejected",
};

const hostCases: NoticeCase[] = [
  {
    name: "a removed trust",
    build: (language) => wordTrustRemovedNotice("Laporan palsu", language),
    expected: {
      id: {
        title: "Status tepercaya Anda dicabut",
        body: "Alasan: Laporan palsu. Lomba yang sudah tayang tetap tayang. Lomba berikutnya diperiksa staf sebelum tayang.",
      },
      en: {
        title: "Your trusted status was removed",
        body: "Reason: Laporan palsu. Competitions that are live stay live. Lombakita staff check your next competition before it goes live.",
      },
    },
  },
  {
    name: "a trust raise with a draft",
    build: (language) => buildTrustRaiseNotice(stubDb([draftRow]), "u_1", language),
    expected: {
      id: {
        title: raisedTitles.id,
        body: 'Anda sekarang dapat menerbitkan lomba. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
      },
      en: {
        title: raisedTitles.en,
        body: 'You can now publish competitions. Open the draft "Lomba Esai", then press Publish.',
      },
    },
  },
  {
    name: "a trust raise with no draft",
    build: (language) => buildTrustRaiseNotice(stubDb([]), "u_1", language),
    expected: {
      id: {
        title: raisedTitles.id,
        body: "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.",
      },
      en: {
        title: raisedTitles.en,
        body: "You can now publish competitions from the Organizer Dashboard.",
      },
    },
  },
  {
    name: "an approval that went live",
    build: approvalFor([competitionRow("published", false)]),
    expected: {
      id: {
        title: approvedTitles.id,
        body: 'Akun Anda kini tepercaya dan "Lomba Esai" sudah tayang.',
      },
      en: {
        title: approvedTitles.en,
        body: 'Your account is now trusted and "Lomba Esai" is live.',
      },
    },
  },
  {
    name: "an approval of a paid draft",
    build: approvalFor([competitionRow("draft", true)]),
    expected: {
      id: {
        title: approvedTitles.id,
        body: 'Akun Anda kini tepercaya. Biaya pendaftaran perlu Anda setujui lagi. Buka draf "Lomba Esai", periksa rincian biayanya, lalu tekan Terbitkan.',
      },
      en: {
        title: approvedTitles.en,
        body: 'Your account is now trusted. You need to approve the Lombakita service fee again. Open the draft "Lomba Esai", check the fee details, then press Publish.',
      },
    },
  },
  {
    name: "an approval of a free draft",
    build: approvalFor([competitionRow("draft", false)]),
    expected: {
      id: {
        title: approvedTitles.id,
        body: 'Akun Anda kini tepercaya. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
      },
      en: {
        title: approvedTitles.en,
        body: 'Your account is now trusted. Open the draft "Lomba Esai", then press Publish.',
      },
    },
  },
  {
    name: "an approval whose competition is gone",
    build: approvalFor([]),
    expected: {
      id: {
        title: approvedTitles.id,
        body: "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.",
      },
      en: {
        title: approvedTitles.en,
        body: "Your account is now trusted. The competitions you publish go live right away.",
      },
    },
  },
  {
    name: "a turned down check of a known guideline",
    build: (language) => buildHostCheckTurnDownNotice("tanpa-judi", "Ada taruhan", language),
    expected: {
      id: {
        title: turnDownTitles.id,
        body: "Pedoman: Tidak ada taruhan atau perjudian dalam bentuk apa pun. Catatan staf: Ada taruhan. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.",
      },
      en: {
        title: turnDownTitles.en,
        body: "Guideline: There is no betting or gambling in any form. Staff note: Ada taruhan. Fix the draft, then send it again in the step “Review and publish”.",
      },
    },
  },
  {
    name: "a turned down check of an unknown guideline",
    build: (language) => buildHostCheckTurnDownNotice("butir-lama", "Ada taruhan", language),
    expected: {
      id: {
        title: turnDownTitles.id,
        body: "Pedoman: butir-lama Catatan staf: Ada taruhan. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.",
      },
      en: {
        title: turnDownTitles.en,
        body: "Guideline: butir-lama Staff note: Ada taruhan. Fix the draft, then send it again in the step “Review and publish”.",
      },
    },
  },
  {
    name: "a rejected request that may be sent again",
    build: (language) => buildRequestRejectedNotice("Dokumen buram.", true, language),
    expected: {
      id: {
        title: requestTitles.id,
        body: "Alasan: Dokumen buram. Perbarui data dan dokumen Anda, lalu ajukan ulang.",
      },
      en: {
        title: requestTitles.en,
        body: "Reason: Dokumen buram. Update your details and documents, then send a new request.",
      },
    },
  },
  {
    name: "a rejected request that is final",
    build: (language) => buildRequestRejectedNotice("Dokumen buram.", false, language),
    expected: {
      id: {
        title: requestTitles.id,
        body: "Alasan: Dokumen buram. Akun Anda tidak dapat mengirim permohonan baru.",
      },
      en: {
        title: requestTitles.en,
        body: "Reason: Dokumen buram. Your account cannot send a new request.",
      },
    },
  },
];

const repostFor =
  (kind: RepostNoticeKind, note?: string) =>
  (language: AppLanguage): Notice => {
    const facts = { competitionTitle: "Lomba Esai", takenDownReason: "Duplikat", note };
    const { title, body } = wordRepostNotice(kind, facts, language);
    return { title, body };
  };

const claimApprovedTitles = {
  id: "Klaim lomba Anda disetujui",
  en: "Your competition claim was approved",
};
const claimRefusedNotice = {
  id: { title: "Klaim lomba Anda ditolak", body: "Staf menolak klaim atas Lomba Esai." },
  en: {
    title: "Your competition claim was rejected",
    body: "Lombakita staff rejected your claim to Lomba Esai.",
  },
};

const repostCases: NoticeCase[] = [
  {
    name: "a takedown",
    build: repostFor("poster_taken_down"),
    expected: {
      id: {
        title: "Repost Anda sudah diturunkan",
        body: "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat.",
      },
      en: {
        title: "Your repost has been taken down",
        body: "Lomba Esai is no longer shown on Lombakita. Reason: Duplikat.",
      },
    },
  },
  {
    name: "a takedown that became final",
    build: repostFor("poster_takedown_final"),
    expected: {
      id: {
        title: "Penurunan repost Anda sekarang final",
        body: "Lomba Esai sudah diturunkan sebelumnya. Penyelenggaranya meminta info ini diturunkan, jadi repost ini tidak bisa dipulihkan. Alasan: Duplikat.",
      },
      en: {
        title: "The takedown of your repost is now final",
        body: "Lombakita staff took down Lomba Esai earlier. Its organizer has now also asked for the takedown, so this repost cannot be restored. Reason: Duplikat.",
      },
    },
  },
  {
    name: "a repost taken over by its organizer",
    build: repostFor("poster_claimed"),
    expected: {
      id: {
        title: "Repost Anda sudah diambil alih penyelenggara",
        body: "Lomba Esai sekarang dikelola penyelenggaranya. Anda tidak bisa mengubahnya lagi.",
      },
      en: {
        title: "The organizer has taken over your repost",
        body: "Lomba Esai is now managed by its organizer. You can no longer change it.",
      },
    },
  },
  {
    name: "an approved claim that moves",
    build: repostFor("claimant_approved_move"),
    expected: {
      id: { title: claimApprovedTitles.id, body: "Lomba Esai sekarang ada di institusi Anda." },
      en: { title: claimApprovedTitles.en, body: "Lomba Esai is now in your institution." },
    },
  },
  {
    name: "an approved claim that takes down",
    build: repostFor("claimant_approved_take_down"),
    expected: {
      id: {
        title: claimApprovedTitles.id,
        body: "Lomba Esai sudah diturunkan dari Lombakita.",
      },
      en: {
        title: claimApprovedTitles.en,
        body: "Lomba Esai has been taken down from Lombakita.",
      },
    },
  },
  {
    name: "a refused claim with no note",
    build: repostFor("claimant_refused"),
    expected: claimRefusedNotice,
  },
  {
    name: "a refused claim with a note",
    build: repostFor("claimant_refused", "Bukti kurang"),
    expected: {
      id: {
        title: claimRefusedNotice.id.title,
        body: `${claimRefusedNotice.id.body} Catatan staf: Bukti kurang.`,
      },
      en: {
        title: claimRefusedNotice.en.title,
        body: `${claimRefusedNotice.en.body} Staff note: Bukti kurang.`,
      },
    },
  },
  {
    name: "a disputed claim",
    build: repostFor("claimant_disputed"),
    expected: {
      id: {
        title: "Klaim lomba Anda sedang diperiksa",
        body: "Lomba Esai juga diklaim pihak lain. Staf akan memeriksa klaim Anda.",
      },
      en: {
        title: "Your competition claim is being checked",
        body: "Lomba Esai is also claimed by another party. Lombakita staff will check your claim.",
      },
    },
  },
  {
    name: "an overturned claim",
    build: repostFor("claimant_overturned"),
    expected: {
      id: {
        title: "Klaim lomba Anda dibatalkan",
        body: "Staf memutuskan Lomba Esai milik pihak lain.",
      },
      en: {
        title: "Your competition claim was canceled",
        body: "Lombakita staff decided that Lomba Esai belongs to another party.",
      },
    },
  },
];

const activityFor =
  (activityKind: OrganizerActivityKind, count: number) =>
  (language: AppLanguage): Notice => ({
    title: organizerActivityTitle("Biologi", activityKind, count, language),
    body: organizerActivityBody("Olimpiade", language),
  });

const activityBodies = {
  id: '"Olimpiade". Buka halaman peserta untuk melihatnya.',
  en: '"Olimpiade". Open the participants page to take a look.',
};

const activityCase = (
  activityKind: OrganizerActivityKind,
  count: number,
  titles: Record<AppLanguage, string>,
): NoticeCase => ({
  name: `${count} of the kind ${activityKind}`,
  build: activityFor(activityKind, count),
  expected: {
    id: { title: titles.id, body: activityBodies.id },
    en: { title: titles.en, body: activityBodies.en },
  },
});

const activityCases: NoticeCase[] = [
  activityCase("registration", 1, {
    id: "Biologi: 1 pendaftar baru",
    en: "Biologi: 1 new registered participant",
  }),
  activityCase("registration", 3, {
    id: "Biologi: 3 pendaftar baru",
    en: "Biologi: 3 new registered participants",
  }),
  activityCase("document", 1, {
    id: "Biologi: 1 dokumen baru",
    en: "Biologi: 1 new document",
  }),
  activityCase("document", 2, {
    id: "Biologi: 2 dokumen baru",
    en: "Biologi: 2 new documents",
  }),
  activityCase("submission", 1, {
    id: "Biologi: 1 karya baru",
    en: "Biologi: 1 new submission",
  }),
  activityCase("submission", 12, {
    id: "Biologi: 12 karya baru",
    en: "Biologi: 12 new submissions",
  }),
];

describe.each(LANGUAGES)("a notice to an organizer or a poster in %s", (language) => {
  it.each([...tickCases, ...hostCases, ...repostCases, ...activityCases])(
    "words $name",
    async ({ build, expected }) => {
      const { title, body } = await build(language);

      expect({ title, body }).toEqual(expected[language]);
    },
  );
});

// The notices whose text says who decided.
const STAFF_DECISIONS: [string, (language: AppLanguage) => Notice][] = [
  ["a requested name proof", tickFor("name_proof_requested", "Nama mirip")],
  ["a removed trust", (language) => wordTrustRemovedNotice("Laporan palsu", language)],
  ["a refused claim", repostFor("claimant_refused")],
  ["a disputed claim", repostFor("claimant_disputed")],
  ["an overturned claim", repostFor("claimant_overturned")],
];

const STAFF: Record<AppLanguage, { named: RegExp; organizerActs: RegExp }> = {
  id: { named: /staf/i, organizerActs: /penyelenggara (menolak|meminta|memutuskan|mencabut)/i },
  en: { named: /Lombakita staff/, organizerActs: /organizer (rejected|asked|decided|removed)/i },
};

describe.each(LANGUAGES)("the actor of a staff decision in %s", (language) => {
  it.each(STAFF_DECISIONS)("names staff for %s", (_name, build) => {
    const { body } = build(language);

    expect(body).toMatch(STAFF[language].named);
    expect(body).not.toMatch(STAFF[language].organizerActs);
  });

  it("names staff in the title of a rename", () => {
    const { title } = tickFor("renamed_by_staff", "Salah eja")(language);

    expect(title).toMatch(STAFF[language].named);
  });
});

// Each select() serves the next result, whether the job awaits it after limit or after orderBy.
const databaseServing = (reads: unknown[][]) => ({
  select: () => {
    const rows = reads.shift() ?? [];
    const chain: Record<string, unknown> = {
      limit: () => Promise.resolve(rows),
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve, reject),
    };
    for (const step of ["from", "innerJoin", "where", "orderBy"]) chain[step] = () => chain;
    return chain;
  },
});

const jobWith = <Job>(data: Record<string, unknown>): Job =>
  ({ id: "job_1", data, updateData: async () => undefined }) as unknown as Job;

const englishAccount = { email: "host@seed.lombakita.local", language: "en" };

type HandOverCase = {
  name: string;
  reads: unknown[][];
  run: () => Promise<void>;
  email: keyof typeof emailSpies;
  rows: { userId: string; title: string; body: string }[];
  sent: Record<string, unknown>[];
};

const toEnglishHost = { toEmail: englishAccount.email, recipientId: "u_1", language: "en" };

const trustRemovedNotice = {
  title: "Your trusted status was removed",
  body: "Reason: Kontak palsu. Competitions that are live stay live. Lombakita staff check your next competition before it goes live.",
};
const grantedInEnglish = {
  title: "Your institution is verified",
  body: "Kampus Uji now has the verified checkmark.",
};
const grantedInIndonesian = {
  title: "Institusi Anda terverifikasi",
  body: "Kampus Uji kini memiliki centang terverifikasi.",
};
const trustRaisedNotice = {
  title: "Your account is now a trusted organizer",
  body: "You can now publish competitions from the Organizer Dashboard.",
};
const takenOverNotice = {
  title: "The organizer has taken over your repost",
  body: "Lomba Esai is now managed by its organizer. You can no longer change it.",
};

const handOverCases: HandOverCase[] = [
  {
    name: "a removed trust",
    reads: [[englishAccount]],
    run: () => processHostTrustRemovedJob(jobWith({ userId: "u_1", reason: "Kontak palsu." })),
    email: "sendHostTrustRemovedEmail",
    rows: [{ userId: "u_1", ...trustRemovedNotice }],
    sent: [{ ...toEnglishHost, ...trustRemovedNotice }],
  },
  {
    name: "a granted checkmark",
    reads: [
      [{ displayName: "Kampus Uji", slug: "kampus-uji" }],
      [
        { id: "u_1", ...englishAccount },
        { id: "u_2", email: "owner@seed.lombakita.local", language: "id" },
      ],
    ],
    run: () =>
      processInstitutionTickNoticeJob(jobWith({ institutionId: "inst_1", kind: "tick_granted" })),
    email: "sendInstitutionTickNoticeEmail",
    rows: [
      { userId: "u_1", ...grantedInEnglish },
      { userId: "u_2", ...grantedInIndonesian },
    ],
    sent: [
      { ...toEnglishHost, ...grantedInEnglish, institutionSlug: "kampus-uji" },
      {
        toEmail: "owner@seed.lombakita.local",
        recipientId: "u_2",
        language: "id",
        ...grantedInIndonesian,
        institutionSlug: "kampus-uji",
      },
    ],
  },
  {
    name: "a raise to trusted organizer",
    reads: [[englishAccount], []],
    run: () => processRecruiterVerificationApprovedJob(jobWith({ userId: "u_1" })),
    email: "sendRecruiterVerificationApprovedEmail",
    rows: [{ userId: "u_1", ...trustRaisedNotice }],
    sent: [{ ...toEnglishHost, ...trustRaisedNotice, path: "/recruiter-dashboard" }],
  },
  {
    name: "a rejected request",
    reads: [[englishAccount]],
    run: () =>
      processRecruiterVerificationRejectedJob(
        jobWith({ userId: "u_1", rejectionReason: "Buram.", resubmissionAllowed: true }),
      ),
    email: "sendRecruiterVerificationRejectedEmail",
    rows: [
      {
        userId: "u_1",
        title: "Verified organizer request rejected",
        body: "Reason: Buram. Update your details and documents, then send a new request.",
      },
    ],
    sent: [{ ...toEnglishHost, rejectionReason: "Buram.", resubmissionAllowed: true }],
  },
  {
    name: "a claimed repost",
    reads: [[englishAccount], [{ title: "Lomba Esai", takenDownReason: null }]],
    run: () =>
      processRepostNoticeJob(
        jobWith({ recipientUserId: "u_1", competitionId: "comp_1", kind: "poster_claimed" }),
      ),
    email: "sendRepostNoticeEmail",
    rows: [{ userId: "u_1", ...takenOverNotice }],
    sent: [{ ...toEnglishHost, ...takenOverNotice, audience: "poster" }],
  },
];

describe("each job about an institution or a repost", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(handOverCases)(
    "writes the inbox row and hands the email the language of each reader for $name",
    async ({ reads, run, email, rows, sent }) => {
      mockGetDb.mockReturnValue(databaseServing([...reads]));

      await run();

      const written = mockWriteInbox.mock.calls.map((call) => call[1]);
      expect(written).toMatchObject(rows);
      const handedToEmail = emailSpies[email].mock.calls.map((call) => call[0]);
      expect(handedToEmail).toEqual(sent);
    },
  );
});
