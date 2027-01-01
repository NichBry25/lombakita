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

import type { GroupLink } from "@/lib/competitions/group-links";
import {
  sendCompetitionCancelledEmail,
  sendCompetitionCategoryCancelledEmail,
  sendRegistrationConfirmedEmail,
  sendRegistrationCancelledEmail,
  sendSubmissionReceivedEmail,
  sendResultPublishedEmail,
  sendPaymentProofSubmittedEmail,
  sendPaymentOutcomeEmail,
  sendRecruiterVerificationApprovedEmail,
  sendRecruiterVerificationRejectedEmail,
  sendHostTrustRemovedEmail,
  sendRepostNoticeEmail,
  sendInstagramWorkerAlertEmail,
  sendCompetitionFreezeNoticeEmail,
  sendRegistrantReminderEmail,
} from "@/server/notifications/notification-email";

describe("sendRegistrationConfirmedEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it("sends email to correct recipient with competition title in subject", async () => {
    await sendRegistrationConfirmedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Lomba Teknologi 2026",
      registrationType: "individual",
      registeredAt: new Date("2026-06-01T10:00:00Z"),
      language: "id",
    });

    expect(sendEmailMock).toHaveBeenCalledOnce();
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.from).toBe("noreply@seed.lombakita.local");
    expect(call.subject).toContain("Lomba Teknologi 2026");
    expect(call.subject).toContain("Pendaftaran Anda berhasil");
    expect(call.text).toContain("Individu");
  });

  it("includes team type label for team registration", async () => {
    await sendRegistrationConfirmedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_2",
      competitionTitle: "Lomba Tim 2026",
      registrationType: "team",
      registeredAt: new Date("2026-06-01T10:00:00Z"),
      language: "id",
    });

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toContain("Tim");
  });

  it("throws on Resend error", async () => {
    sendEmailMock.mockResolvedValue({ data: null, error: { message: "rate_limit" } });

    await expect(
      sendRegistrationConfirmedEmail({
        toEmail: "delivered@resend.dev",
        recipientId: "user_1",
        competitionTitle: "Lomba X",
        registrationType: "individual",
        registeredAt: new Date(),
        language: "id",
      }),
    ).rejects.toThrow("rate_limit");
  });

  it("throws when Resend is not configured", async () => {
    serverEnv.resendApiKey = undefined as unknown as string;

    await expect(
      sendRegistrationConfirmedEmail({
        toEmail: "delivered@resend.dev",
        recipientId: "user_1",
        competitionTitle: "Lomba X",
        registrationType: "individual",
        registeredAt: new Date(),
        language: "id",
      }),
    ).rejects.toThrow("not fully configured");

    serverEnv.resendApiKey = "re_test_key";
  });

  const sendWith = (extra: { groupLinks?: GroupLink[] }) =>
    sendRegistrationConfirmedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Lomba Teknologi 2026",
      registrationType: "individual",
      registeredAt: new Date("2026-06-01T10:00:00Z"),
      language: "id",
      ...extra,
    });

  it("the registration confirmation email lists the group links under one line when given", async () => {
    await sendWith({
      groupLinks: [
        { url: "https://chat.whatsapp.com/ABC123", description: "Grup WhatsApp" },
        { url: "https://t.me/Pengumuman", description: null },
      ],
    });

    const call = sendEmailMock.mock.calls[0]![0] as { text: string };
    const lines = call.text.split("\n");
    const headingAt = lines.indexOf("Gabung grup peserta:");
    expect(headingAt).toBeGreaterThan(-1);
    expect(lines.slice(headingAt, headingAt + 3)).toEqual([
      "Gabung grup peserta:",
      "Grup WhatsApp: https://chat.whatsapp.com/ABC123",
      "https://t.me/Pengumuman",
    ]);
  });

  it("the registration confirmation email has no group line when the list is absent or empty", async () => {
    await sendWith({});
    await sendWith({ groupLinks: [] });

    const [absent, emptied] = sendEmailMock.mock.calls.map(
      (call) => (call[0] as Record<string, string>).text,
    );
    expect(absent).not.toContain("Gabung grup peserta");
    expect(emptied).toBe(absent);
  });
});

describe("sendRegistrationCancelledEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_2" }, error: null });
  });

  it("sends email with cancellation subject containing competition title", async () => {
    await sendRegistrationCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Lomba Sains 2026",
      registrationType: "individual",
      language: "id",
    });

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.subject).toContain("Lomba Sains 2026");
    expect(call.subject).toContain("dibatalkan");
  });
});

describe("sendSubmissionReceivedEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_3" }, error: null });
  });

  it("sends the received subject, the notice sentence and a link to the registrations", async () => {
    const body = 'Karya Anda diterima: karya.pdf untuk lomba "Hackathon 2026".';
    await sendSubmissionReceivedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Hackathon 2026",
      body,
      language: "id",
    });

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.subject).toBe("Karya diterima - Hackathon 2026");
    expect(call.text).toContain(body);
    expect(call.text).toContain("/candidate-dashboard/registrations");
  });
});

describe("sendResultPublishedEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_4" }, error: null });
  });

  it("personalizes greeting with displayName when provided", async () => {
    await sendResultPublishedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      displayName: "Budi Santoso",
      competitionTitle: "Lomba Desain 2026",
      language: "id",
    });

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toContain("Hai Budi Santoso");
    expect(call.subject).toContain("Lomba Desain 2026");
    expect(call.subject).toContain("diumumkan");
  });

  it("uses fallback greeting when displayName is null", async () => {
    await sendResultPublishedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      displayName: null,
      competitionTitle: "Lomba Desain 2026",
      language: "id",
    });

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toContain("Hai,");
  });
});

describe("sendPaymentProofSubmittedEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it("links to the review queue itself, not to a chooser", async () => {
    await sendPaymentProofSubmittedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      institutionSlug: "seed-academy",
      competitionSlug: "seed-coding-league",
      senderDisplayName: "Sari Melati",
      amount: "Rp 150.000",
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Bukti transfer baru untuk Seed Coding League");
    expect(call.text).toContain("Sari Melati");
    expect(call.text).toContain("Rp 150.000");
    // An organiser who administers two institutions cannot act on a link to /institution.
    expect(call.text).toContain(
      "https://lombakita.local/institution/seed-academy/competitions/seed-coding-league/payments",
    );
  });

  it("repeats that the money never reached Lombakita", async () => {
    await sendPaymentProofSubmittedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      institutionSlug: "seed-academy",
      competitionSlug: "seed-coding-league",
      senderDisplayName: "Sari Melati",
      amount: "Rp 150.000",
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    // The platform cannot confirm this transfer arrived. Only the organiser's own bank statement
    // can, so the instruction to check it travels with every notice that invites a verdict.
    expect(call.text).toContain("mutasi rekening");
    expect(call.text).toContain("bukan ke Lombakita");
  });
});

describe("sendPaymentOutcomeEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  const send = (
    outcome: "verified" | "rejected" | "expired" | "voided",
    extra: { rejectionReason?: string | null; resubmissionAllowed?: boolean | null } = {},
  ) =>
    sendPaymentOutcomeEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      outcome,
      rejectionReason: extra.rejectionReason ?? null,
      resubmissionAllowed: extra.resubmissionAllowed ?? null,
      amount: "Rp 150.000",
      language: "id",
    });

  it("confirms a verified payment and asks for nothing further", async () => {
    await send("verified");

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Pembayaran diverifikasi untuk Seed Coding League");
    expect(call.text).toContain("Rp 150.000");
    expect(call.text).toContain("Tidak ada tindakan lain yang diperlukan.");
  });

  it("carries the organiser's reason on a rejection", async () => {
    await send("rejected", { rejectionReason: "Nominal tidak sesuai", resubmissionAllowed: true });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Bukti transfer ditolak untuk Seed Coding League");
    expect(call.text).toContain("Alasan: Nominal tidak sesuai");
    expect(call.text).toContain("Unggah bukti transfer yang baru");
  });

  it("warns a barred payer about the deadline instead of inviting a resubmission", async () => {
    await send("rejected", {
      rejectionReason: "Bukan transfer ke rekening kami",
      resubmissionAllowed: false,
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toContain("Anda tidak dapat mengirim bukti baru.");
    expect(call.text).toContain("sebelum batas waktu");
    expect(call.text).not.toContain("Unggah bukti transfer yang baru");
  });

  it("attributes a void to Lombakita, and offers the resend to an active registration", async () => {
    await send("voided", { rejectionReason: "Bukti milik peserta lain" });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Bukti transfer dibatalkan untuk Seed Coding League");
    expect(call.text).toContain("Tim Lombakita membatalkan");
    expect(call.text).toContain("bukan keputusan penyelenggara");
    expect(call.text).toContain("Alasan: Bukti milik peserta lain");
    expect(call.text).toContain("Selama pendaftaran Anda masih aktif");
    expect(call.text).toContain("untuk mengirim bukti transfer baru");
  });

  it("blames the deadline for an expiry, and nobody else", async () => {
    await send("expired");

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Pendaftaran dibatalkan otomatis untuk Seed Coding League");
    expect(call.text).toContain("secara otomatis");
    expect(call.text).toContain("tidak dilakukan oleh penyelenggara");
    // No amount either: an expiry is not a statement about money that moved.
    expect(call.text).not.toContain("ditolak");
  });

  it("says that a team can register again only when the sender says so", async () => {
    const sentence = "Tim dapat mendaftar lagi selama pendaftaran masih dibuka.";
    await send("expired");
    await sendPaymentOutcomeEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      outcome: "expired",
      rejectionReason: null,
      resubmissionAllowed: null,
      amount: "Rp 150.000",
      teamMayRegisterAgain: true,
      language: "id",
    });

    const texts = sendEmailMock.mock.calls.map(([mail]) => (mail as { text: string }).text);
    expect(texts[0]).not.toContain(sentence);
    expect(texts[1]).toContain(sentence);
  });

  it("the verified payment email lists the group links under one line when given", async () => {
    await sendPaymentOutcomeEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      outcome: "verified",
      rejectionReason: null,
      resubmissionAllowed: null,
      amount: "Rp 150.000",
      groupLinks: [{ url: "https://discord.gg/ekonomi1", description: null }],
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as { text: string };
    const lines = call.text.split("\n");
    const headingAt = lines.indexOf("Gabung grup peserta:");
    expect(headingAt).toBeGreaterThan(-1);
    expect(lines.slice(headingAt, headingAt + 2)).toEqual([
      "Gabung grup peserta:",
      "https://discord.gg/ekonomi1",
    ]);
  });

  it("the verified payment email has no group line when the list is absent or empty", async () => {
    await send("verified");
    await sendPaymentOutcomeEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      outcome: "verified",
      rejectionReason: null,
      resubmissionAllowed: null,
      amount: "Rp 150.000",
      groupLinks: [],
      language: "id",
    });

    const [absent, emptied] = sendEmailMock.mock.calls.map(
      (call) => (call[0] as Record<string, string>).text,
    );
    expect(absent).not.toContain("Gabung grup peserta");
    expect(emptied).toBe(absent);
  });
});

describe("sendCompetitionCancelledEmail: the refund sentence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it("tells a payer where their money actually is", async () => {
    await sendCompetitionCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      transferRefundNotice: true,
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    // DEC-0130: the funds are in the organiser's account and always were. Naming the holder is the
    // only useful thing this notice can do.
    expect(call.text).toContain("rekening penyelenggara");
    expect(call.text).toContain("Ketentuan lengkapnya ada di Syarat & Ketentuan Lombakita.");
    // And no promise the platform cannot keep.
    expect(call.text).not.toContain("akan kami kembalikan");
    expect(call.text).not.toContain("pengembalian dana otomatis");
  });

  it("says nothing about refunds to somebody who never paid", async () => {
    // Paired with the case above. A free registrant told to chase a refund is being invented a
    // transfer they never made.
    await sendCompetitionCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_2",
      competitionTitle: "Seed Coding League",
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).not.toContain("rekening penyelenggara");
  });
});

describe("sendCompetitionCategoryCancelledEmail: the refund line", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  const OPENING =
    'Cabang "Biologi" di "Seed Coding League" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai.';
  const STATUS_LINE =
    "Lihat status lomba di https://lombakita.local/competitions/lk-univ/seed-coding-league.";

  it("tells a member of the cabang's payment group to ask the organizer for the refund", async () => {
    await sendCompetitionCategoryCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Seed Coding League",
      categoryTitle: "Biologi",
      transferRefundNotice: true,
      publicCompetition: { institutionSlug: "lk-univ", competitionSlug: "seed-coding-league" },
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.subject).toBe("Cabang lomba dibatalkan: Seed Coding League");
    expect(call.text).toBe(
      [OPENING, "", "Hubungi penyelenggara untuk pengembalian dana.", "", STATUS_LINE].join("\n"),
    );
  });

  it("says nothing about refunds to an entrant outside the payment group", async () => {
    await sendCompetitionCategoryCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_2",
      competitionTitle: "Seed Coding League",
      categoryTitle: "Biologi",
      transferRefundNotice: false,
      publicCompetition: { institutionSlug: "lk-univ", competitionSlug: "seed-coding-league" },
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toBe([OPENING, "", STATUS_LINE].join("\n"));
  });
});

describe("sendCompetitionCancelledEmail: a fraud cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it("names Lombakita and tells a payer where the money went", async () => {
    await sendCompetitionCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_1",
      competitionTitle: "Lomba Esai Nasional 2027",
      transferRefundNotice: true,
      cancelledForFraud: true,
      cancellationReason: "Minimum peserta tidak tercapai.",
      publicCompetition: { institutionSlug: "komunitas-pena", competitionSlug: "lomba-esai" },
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toBe(
      '"Lomba Esai Nasional 2027" dibatalkan oleh Lombakita karena melanggar pedoman lomba.\n\nUang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.\nhttps://lombakita.local/kontak\n\nLihat lomba lainnya di https://lombakita.local.',
    );
  });

  it("tells a registrant who never paid only that Lombakita cancelled it", async () => {
    await sendCompetitionCancelledEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "user_2",
      competitionTitle: "Lomba Esai Nasional 2027",
      cancelledForFraud: true,
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.text).toBe(
      '"Lomba Esai Nasional 2027" dibatalkan oleh Lombakita karena melanggar pedoman lomba.\n\nLihat lomba lainnya di https://lombakita.local.',
    );
  });
});

describe("recruiter verification notices", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  it("approval email carries the notice's title, body and link", async () => {
    await sendRecruiterVerificationApprovedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      title: "Lomba Anda lolos pemeriksaan",
      body: 'Akun Anda kini tepercaya dan "Lomba Esai" sudah tayang.',
      path: "/competitions/budi/lomba-esai",
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Lomba Anda lolos pemeriksaan");
    expect(call.text).toBe(
      'Akun Anda kini tepercaya dan "Lomba Esai" sudah tayang.\n\nhttps://lombakita.local/competitions/budi/lomba-esai',
    );
  });

  it("rejection email names penyelenggara terverifikasi", async () => {
    await sendRecruiterVerificationRejectedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      rejectionReason: "Dokumen tidak jelas",
      resubmissionAllowed: true,
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Permohonan penyelenggara terverifikasi ditolak");
  });

  it("turn-down email carries the notice's title and body and the dashboard", async () => {
    await sendRecruiterVerificationRejectedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      rejectionReason: "Nomor kontak tidak aktif.",
      resubmissionAllowed: false,
      hostCheckTurnDown: {
        title: "Lomba Anda belum dapat tayang",
        body: "Pedoman: X Catatan staf: Y",
      },
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.subject).toBe("Lomba Anda belum dapat tayang");
    expect(call.text).toBe(
      "Pedoman: X Catatan staf: Y\n\nBuka dasbor Anda di https://lombakita.local/recruiter-dashboard.",
    );
  });

  it("trust removal email carries the notice's title and body and the dashboard", async () => {
    await sendHostTrustRemovedEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      title: "Status tepercaya Anda dicabut",
      body: "Alasan: X Lomba yang sudah tayang tetap tayang. Lomba berikutnya diperiksa staf sebelum tayang.",
      language: "id",
    });

    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.subject).toBe("Status tepercaya Anda dicabut");
    expect(call.text).toBe(
      "Alasan: X Lomba yang sudah tayang tetap tayang. Lomba berikutnya diperiksa staf sebelum tayang.\n\nBuka dasbor Anda di https://lombakita.local/recruiter-dashboard.",
    );
  });

  it("repost notice email carries the title, the body and its audience's link line", async () => {
    const notice = {
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      title: "Repost Anda sudah diturunkan",
      body: "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat.",
    };

    await sendRepostNoticeEmail({ ...notice, audience: "poster", language: "id" });
    await sendRepostNoticeEmail({ ...notice, audience: "claimant", language: "id" });

    const posterCall = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(posterCall.to).toBe("delivered@resend.dev");
    expect(posterCall.subject).toBe("Repost Anda sudah diturunkan");
    expect(posterCall.text).toBe(
      "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat.\n\nLihat repost Anda di https://lombakita.local/repost.",
    );
    const claimantCall = sendEmailMock.mock.calls[1]![0] as Record<string, string>;
    expect(claimantCall.text).toBe(
      "Lomba Esai tidak lagi tampil di Lombakita. Alasan: Duplikat.\n\nLihat pemberitahuan Anda di https://lombakita.local/inbox.",
    );
  });

  it("the Instagram worker alert email carries its subject and its body as given", async () => {
    await sendInstagramWorkerAlertEmail({
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      subject: "Pembaca Instagram berhenti: token ditolak",
      body: "Isi peringatan.",
    });

    expect(sendEmailMock).toHaveBeenCalledOnce();
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.from).toBe("noreply@seed.lombakita.local");
    expect(call.subject).toBe("Pembaca Instagram berhenti: token ditolak");
    expect(call.text).toBe("Isi peringatan.");
  });

  it("freeze notice email carries the title, the body and its audience's page", async () => {
    const notice = {
      toEmail: "delivered@resend.dev",
      recipientId: "u_1",
      title: "Lomba sedang diperiksa",
      body: "Isi pemberitahuan.",
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-esai",
      language: "id" as const,
    };

    await sendCompetitionFreezeNoticeEmail({ ...notice, audience: "organizer" });
    await sendCompetitionFreezeNoticeEmail({ ...notice, audience: "participants" });

    const organizerCall = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(organizerCall.subject).toBe("Lomba sedang diperiksa");
    expect(organizerCall.text).toBe(
      "Isi pemberitahuan.\n\nBuka lomba Anda di https://lombakita.local/institution/komunitas-pena/competitions/lomba-esai.",
    );
    const participantsCall = sendEmailMock.mock.calls[1]![0] as Record<string, string>;
    expect(participantsCall.subject).toBe("Lomba sedang diperiksa");
    expect(participantsCall.text).toBe(
      "Isi pemberitahuan.\n\nLihat pendaftaran Anda di https://lombakita.local/candidate-dashboard.",
    );
  });
});

describe("sendRegistrantReminderEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendEmailMock.mockResolvedValue({ data: { id: "email_1" }, error: null });
  });

  const reminder = {
    toEmail: "delivered@resend.dev",
    recipientId: "user_1",
    subject: "Lomba dimulai besok · Lomba Teknologi 2026",
    body: "Lomba Teknologi 2026: 10 Desember 2090 pukul 17.00.",
    institutionSlug: "inst-a",
    competitionSlug: "lomba-teknologi",
    language: "id" as const,
  };

  it("sends the given subject, the body and the public page of the competition", async () => {
    await sendRegistrantReminderEmail(reminder);

    expect(sendEmailMock).toHaveBeenCalledOnce();
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const call = sendEmailMock.mock.calls[0]![0] as Record<string, string>;
    expect(call.to).toBe("delivered@resend.dev");
    expect(call.from).toBe("noreply@seed.lombakita.local");
    expect(call.subject).toBe(reminder.subject);
    expect(call.text).toBe(
      [
        reminder.body,
        "",
        "Lihat lombanya di https://lombakita.local/competitions/inst-a/lomba-teknologi.",
      ].join("\n"),
    );
  });

  it("throws on a Resend error", async () => {
    sendEmailMock.mockResolvedValue({ data: null, error: { message: "rate_limit" } });

    await expect(sendRegistrantReminderEmail(reminder)).rejects.toThrow("rate_limit");
  });
});
