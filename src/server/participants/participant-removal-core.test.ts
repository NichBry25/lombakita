import { describe, expect, it } from "vitest";
import {
  MAX_REMOVAL_REASON_LENGTH,
  PARTICIPANT_REMOVAL_MESSAGES,
  ParticipantRemovalError,
  buildParticipantRemovalUndoneNotice,
  buildParticipantRemovedNotice,
  buildTeamCaptainChangedNotice,
  isWithinRemovalUndoWindow,
  parseRemovalRequestBody,
  removalLeavesTeamBelowMinimum,
  removedByHostNotice,
  validateRemovalInput,
} from "./participant-removal-core";

const codeOf = (work: () => unknown): string | null => {
  try {
    work();
  } catch (error) {
    if (error instanceof ParticipantRemovalError) return error.code;
    throw error;
  }
  return null;
};

describe("the removal request", () => {
  it("keeps the reason as typed apart from its trimmed ends", () => {
    expect(
      parseRemovalRequestBody({ reason: "  Tidak hadir di sesi wajib  ", confirmWholeTeam: true }),
    ).toEqual({
      reason: "Tidak hadir di sesi wajib",
      confirmWholeTeam: true,
      newCaptainUserId: null,
    });
  });

  it("refuses a blank reason and a reason over 1000 characters", () => {
    expect(codeOf(() => parseRemovalRequestBody({ reason: "   " }))).toBe(
      "participant_removal_reason_invalid",
    );
    expect(
      codeOf(() => parseRemovalRequestBody({ reason: "a".repeat(MAX_REMOVAL_REASON_LENGTH + 1) })),
    ).toBe("participant_removal_reason_invalid");
    expect(
      parseRemovalRequestBody({ reason: "a".repeat(MAX_REMOVAL_REASON_LENGTH) }).reason,
    ).toHaveLength(MAX_REMOVAL_REASON_LENGTH);
  });

  it("refuses a new captain together with the whole team", () => {
    expect(
      codeOf(() =>
        validateRemovalInput({ reason: "x", confirmWholeTeam: true, newCaptainUserId: "user-1" }),
      ),
    ).toBe("team_removal_new_captain_with_whole_team");
  });

  it("refuses a body that is not the shape of the request", () => {
    for (const body of [
      null,
      "text",
      [],
      { reason: "x", unknown: 1 },
      { reason: "x", confirmWholeTeam: "yes" },
    ]) {
      expect(
        codeOf(() => parseRemovalRequestBody(body)),
        JSON.stringify(body),
      ).toBe("participant_removal_invalid_payload");
    }
    expect(codeOf(() => parseRemovalRequestBody({ confirmWholeTeam: true }))).toBe(
      "participant_removal_reason_invalid",
    );
  });
});

describe("the refusals", () => {
  it("carry the statuses and messages of the contract", () => {
    const refusals = [
      ["participant_removal_reason_invalid", 422],
      ["participant_removal_not_found", 404],
      ["participant_removal_closed", 409],
      ["participant_removal_unavailable", 409],
      ["participant_removal_host_participant", 403],
      ["participant_removal_conflict", 409],
      ["participant_removal_undo_unavailable", 409],
      ["payment_transfer_awaiting_review", 409],
      ["team_removal_needs_whole_team", 409],
      ["team_removal_captain_payment_open", 409],
      ["team_removal_new_captain_required", 422],
      ["team_removal_new_captain_invalid", 422],
      ["team_removal_new_captain_with_whole_team", 422],
    ] as const;

    for (const [code, status] of refusals) {
      const error = new ParticipantRemovalError(code);
      expect({ code, status: error.status, message: error.message }).toEqual({
        code,
        status,
        message: PARTICIPANT_REMOVAL_MESSAGES[code],
      });
    }
    expect(new ParticipantRemovalError("participant_removal_not_found").message).toBe(
      "Peserta tidak ditemukan.",
    );
  });
});

describe("the minimum and the undo window", () => {
  it("falls below the minimum with fewer members left than it, or with none left", () => {
    expect(removalLeavesTeamBelowMinimum(2, 3)).toBe(true);
    expect(removalLeavesTeamBelowMinimum(3, 3)).toBe(false);
    expect(removalLeavesTeamBelowMinimum(1, null)).toBe(false);
    expect(removalLeavesTeamBelowMinimum(0, null)).toBe(true);
  });

  it("closes the undo 24 hours after the removal", () => {
    const removedAt = new Date("2026-09-01T04:00:00.000Z");
    expect(isWithinRemovalUndoWindow(removedAt, new Date("2026-09-02T04:00:00.000Z"))).toBe(true);
    expect(isWithinRemovalUndoWindow(removedAt, new Date("2026-09-02T04:00:00.001Z"))).toBe(false);
  });
});

describe("the notices", () => {
  it("tells the participant the reason word for word, and the payer about the money", () => {
    expect(
      buildParticipantRemovedNotice({
        competitionTitle: "Lomba Desain",
        reason: "Karya bukan buatan sendiri",
        includePaymentSentence: false,
        language: "id",
      }),
    ).toEqual({
      inboxTitle: "Anda dihapus dari lomba",
      emailSubject: "Anda dihapus dari Lomba Desain",
      body: "Penyelenggara menghapus Anda dari Lomba Desain. Alasan: Karya bukan buatan sendiri",
    });

    expect(
      buildParticipantRemovedNotice({
        competitionTitle: "Lomba Desain",
        reason: "Karya bukan buatan sendiri",
        includePaymentSentence: true,
        language: "id",
      }).body,
    ).toContain(
      "Pembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
    );
  });

  it("tells the participant a removal was undone", () => {
    expect(
      buildParticipantRemovalUndoneNotice({ competitionTitle: "Lomba Desain", language: "id" }),
    ).toEqual({
      inboxTitle: "Penghapusan dibatalkan",
      emailSubject: "Penghapusan Anda dari Lomba Desain dibatalkan",
      body: "Penghapusan Anda dari Lomba Desain dibatalkan oleh penyelenggara.",
    });
  });

  it("a team named Tim Uji Lokal reads once", () => {
    const notice = buildTeamCaptainChangedNotice({
      teamName: "Tim Uji Lokal",
      competitionTitle: "Uji Tim Berbayar Lokal",
      newCaptainName: "Citra Dewi",
      recipientIsNewCaptain: false,
      language: "id",
    });

    expect(notice.emailSubject).toBe("Kapten Tim Uji Lokal berganti");
  });

  it("tells the new captain and the other members apart", () => {
    const input = {
      teamName: "Tim Biru",
      competitionTitle: "Lomba Desain",
      newCaptainName: "Sari",
      language: "id" as const,
    };
    expect(buildTeamCaptainChangedNotice({ ...input, recipientIsNewCaptain: true })).toEqual({
      inboxTitle: "Kapten tim berganti",
      emailSubject: "Kapten Tim Biru berganti",
      body: "Anda sekarang kapten Tim Biru di Lomba Desain.",
    });
    expect(buildTeamCaptainChangedNotice({ ...input, recipientIsNewCaptain: false }).body).toBe(
      "Kapten Tim Biru sekarang Sari.",
    );
  });

  it("states the removal to the person on the registration page", () => {
    expect(removedByHostNotice("Karya bukan buatan sendiri", "id")).toBe(
      "Anda dihapus dari lomba ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
    );
  });

  it("states the removal in English", () => {
    expect(removedByHostNotice("Karya bukan buatan sendiri", "en")).toBe(
      "You were removed from this competition by the organizer. Reason: Karya bukan buatan sendiri",
    );
  });
});
