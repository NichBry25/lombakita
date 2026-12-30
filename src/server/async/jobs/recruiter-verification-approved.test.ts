// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetDb, mockWriteNotification, mockSendRecruiterVerificationApprovedEmail } = vi.hoisted(
  () => ({
    mockGetDb: vi.fn(),
    mockWriteNotification: vi.fn(),
    mockSendRecruiterVerificationApprovedEmail: vi.fn(),
  }),
);

vi.mock("@/server/db/client", () => ({ getDb: mockGetDb }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/notifications/notification-service", () => ({
  writeNotification: mockWriteNotification,
}));
vi.mock("@/server/notifications/notification-email", () => ({
  sendRecruiterVerificationApprovedEmail: mockSendRecruiterVerificationApprovedEmail,
}));

import { makeSequencedSelect } from "@/server/testing/operator-writer-stubs";
import {
  processRecruiterVerificationApprovedJob,
  type RecruiterVerificationApprovedJob,
} from "./recruiter-verification-approved";

const USER_ROW = { email: "host@seed.lombakita.local", language: "id" };
const DRAFT_ROW = { title: "Lomba Esai", slug: "lomba-esai", institutionSlug: "budi" };

const approvedJob = (): RecruiterVerificationApprovedJob =>
  ({
    id: "job_a",
    data: { userId: "u_1", epoch: 1_700_000_000_000 },
  }) as unknown as RecruiterVerificationApprovedJob;

const hostCheckApprovedJob = (): RecruiterVerificationApprovedJob =>
  ({
    id: "job_a",
    data: { userId: "u_1", competitionId: "comp_1", epoch: 1_700_000_000_000 },
  }) as unknown as RecruiterVerificationApprovedJob;

const COMPETITION_ROW = {
  title: "Lomba Esai",
  slug: "lomba-esai",
  status: "published",
  institutionSlug: "budi",
};

describe("processRecruiterVerificationApprovedJob", () => {
  afterEach(() => vi.clearAllMocks());

  it("writes the inbox notice and emails a link to the newest draft", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], [DRAFT_ROW]]) });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(approvedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Akun Anda kini penyelenggara tepercaya",
      'Anda sekarang dapat menerbitkan lomba. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
    );
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledWith({
      toEmail: "host@seed.lombakita.local",
      recipientId: "u_1",
      title: "Akun Anda kini penyelenggara tepercaya",
      body: 'Anda sekarang dapat menerbitkan lomba. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
      path: "/institution/budi/competitions/lomba-esai/edit?langkah=5",
      language: "id",
    });
  });

  it("points to the dashboard when the host has no draft", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], []]) });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(approvedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Akun Anda kini penyelenggara tepercaya",
      "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.",
    );
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledWith({
      toEmail: "host@seed.lombakita.local",
      recipientId: "u_1",
      title: "Akun Anda kini penyelenggara tepercaya",
      body: "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.",
      path: "/recruiter-dashboard",
      language: "id",
    });
  });

  it("tells a host check approval that the draft is live", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], [COMPETITION_ROW]]) });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(hostCheckApprovedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Lomba Anda lolos pemeriksaan",
      'Akun Anda kini tepercaya dan "Lomba Esai" sudah tayang.',
    );
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledWith({
      toEmail: "host@seed.lombakita.local",
      recipientId: "u_1",
      title: "Lomba Anda lolos pemeriksaan",
      body: 'Akun Anda kini tepercaya dan "Lomba Esai" sudah tayang.',
      path: "/competitions/budi/lomba-esai",
      language: "id",
    });
  });

  it("tells a host check approval whose publish was refused to press Terbitkan", async () => {
    mockGetDb.mockReturnValue({
      select: makeSequencedSelect([[USER_ROW], [{ ...COMPETITION_ROW, status: "draft" }]]),
    });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(hostCheckApprovedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Lomba Anda lolos pemeriksaan",
      'Akun Anda kini tepercaya. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
    );
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledWith({
      toEmail: "host@seed.lombakita.local",
      recipientId: "u_1",
      title: "Lomba Anda lolos pemeriksaan",
      body: 'Akun Anda kini tepercaya. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
      path: "/institution/budi/competitions/lomba-esai/edit?langkah=5",
      language: "id",
    });
  });

  it("tells a host check approval whose paid draft stayed a draft to agree to the fee again", async () => {
    mockGetDb.mockReturnValue({
      select: makeSequencedSelect([
        [USER_ROW],
        [{ ...COMPETITION_ROW, status: "draft", hasPaidCabang: true }],
      ]),
    });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(hostCheckApprovedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Lomba Anda lolos pemeriksaan",
      'Akun Anda kini tepercaya. Biaya pendaftaran perlu Anda setujui lagi. Buka draf "Lomba Esai", periksa rincian biayanya, lalu tekan Terbitkan.',
    );
  });

  it("keeps the free draft text for a draft with no paid cabang", async () => {
    mockGetDb.mockReturnValue({
      select: makeSequencedSelect([
        [USER_ROW],
        [{ ...COMPETITION_ROW, status: "draft", hasPaidCabang: false }],
      ]),
    });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(hostCheckApprovedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Lomba Anda lolos pemeriksaan",
      'Akun Anda kini tepercaya. Buka draf "Lomba Esai" lalu tekan Terbitkan.',
    );
  });

  it("tells a host check approval whose competition is gone that the account is trusted", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], []]) });
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);
    mockWriteNotification.mockResolvedValue(undefined);

    await processRecruiterVerificationApprovedJob(hostCheckApprovedJob());

    expect(mockWriteNotification).toHaveBeenCalledWith(
      expect.anything(),
      "u_1",
      "recruiter_verification_approved",
      "Lomba Anda lolos pemeriksaan",
      "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.",
    );
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledWith({
      toEmail: "host@seed.lombakita.local",
      recipientId: "u_1",
      title: "Lomba Anda lolos pemeriksaan",
      body: "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.",
      path: "/recruiter-dashboard",
      language: "id",
    });
  });

  it("warns and stops when the account is gone", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[]]) });

    await processRecruiterVerificationApprovedJob(approvedJob());

    expect(mockWriteNotification).not.toHaveBeenCalled();
    expect(mockSendRecruiterVerificationApprovedEmail).not.toHaveBeenCalled();
  });

  it("rethrows when the email fails, after the inbox row was written", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], [DRAFT_ROW]]) });
    mockWriteNotification.mockResolvedValue(undefined);
    mockSendRecruiterVerificationApprovedEmail.mockRejectedValueOnce(new Error("smtp down"));

    await expect(processRecruiterVerificationApprovedJob(approvedJob())).rejects.toThrow(
      "smtp down",
    );

    expect(mockWriteNotification).toHaveBeenCalledOnce();
  });

  it("does not rethrow when the inbox write fails, and still sends the email", async () => {
    mockGetDb.mockReturnValue({ select: makeSequencedSelect([[USER_ROW], [DRAFT_ROW]]) });
    mockWriteNotification.mockRejectedValueOnce(new Error("notifications table gone"));
    mockSendRecruiterVerificationApprovedEmail.mockResolvedValue(undefined);

    await expect(processRecruiterVerificationApprovedJob(approvedJob())).resolves.toBeUndefined();

    expect(mockWriteNotification).toHaveBeenCalledOnce();
    expect(mockSendRecruiterVerificationApprovedEmail).toHaveBeenCalledOnce();
  });
});
