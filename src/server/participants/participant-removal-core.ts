import { NextResponse } from "next/server";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";
import { REGISTRATION_NOTICE_WORDS } from "@/lib/language/words/registration-notice-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { TEAM_NOTICE_WORDS } from "@/lib/language/words/team-notice-words";

// The host's removal of a participant: error codes, fixed texts and the pure input rules.

export type ParticipantRemovalErrorCode =
  | "participant_removal_invalid_payload"
  | "participant_removal_reason_invalid"
  | "participant_removal_not_found"
  | "participant_removal_closed"
  | "participant_removal_unavailable"
  | "participant_removal_host_participant"
  | "participant_removal_conflict"
  | "participant_removal_undo_unavailable"
  | "payment_transfer_awaiting_review"
  | "team_removal_needs_whole_team"
  | "team_removal_captain_payment_open"
  | "team_removal_new_captain_required"
  | "team_removal_new_captain_invalid"
  | "team_removal_new_captain_with_whole_team"
  | typeof HOST_IS_ENTRANT_CODE;

const STATUS_BY_CODE: Record<ParticipantRemovalErrorCode, number> = {
  participant_removal_invalid_payload: 400,
  participant_removal_reason_invalid: 422,
  participant_removal_not_found: 404,
  participant_removal_closed: 409,
  participant_removal_unavailable: 409,
  participant_removal_host_participant: 403,
  participant_removal_conflict: 409,
  participant_removal_undo_unavailable: 409,
  payment_transfer_awaiting_review: 409,
  team_removal_needs_whole_team: 409,
  team_removal_captain_payment_open: 409,
  team_removal_new_captain_required: 422,
  team_removal_new_captain_invalid: 422,
  team_removal_new_captain_with_whole_team: 422,
  [HOST_IS_ENTRANT_CODE]: 403,
};

export const PARTICIPANT_REMOVAL_MESSAGES: Record<ParticipantRemovalErrorCode, string> = {
  participant_removal_invalid_payload: "Permintaan penghapusan peserta tidak valid.",
  participant_removal_reason_invalid: "Tulis alasan penghapusan, paling banyak 1000 karakter.",
  participant_removal_not_found: "Peserta tidak ditemukan.",
  participant_removal_closed: "Peserta tidak dapat dihapus setelah acara dimulai.",
  participant_removal_unavailable: "Penghapusan peserta tidak tersedia untuk lomba ini saat ini.",
  participant_removal_host_participant:
    "Anda terdaftar sebagai peserta di lomba ini, jadi tidak dapat menghapus peserta.",
  participant_removal_conflict:
    "Data peserta baru saja berubah. Muat ulang halaman lalu coba lagi.",
  participant_removal_undo_unavailable: "Penghapusan ini tidak dapat dibatalkan lagi.",
  payment_transfer_awaiting_review:
    "Periksa bukti transfer peserta ini terlebih dahulu sebelum menghapusnya.",
  team_removal_needs_whole_team:
    "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
  team_removal_captain_payment_open:
    "Selesaikan pembayaran tim terlebih dahulu, atau hapus seluruh tim.",
  team_removal_new_captain_required: "Pilih kapten baru dari anggota tim yang tersisa.",
  team_removal_new_captain_invalid: "Kapten baru harus anggota aktif tim ini.",
  team_removal_new_captain_with_whole_team: "Kapten baru tidak dipilih saat seluruh tim dihapus.",
  [HOST_IS_ENTRANT_CODE]: HOST_IS_ENTRANT_MESSAGE,
};

export class ParticipantRemovalError extends Error {
  constructor(
    public readonly code: ParticipantRemovalErrorCode,
    public readonly details?: Record<string, unknown>,
  ) {
    super(PARTICIPANT_REMOVAL_MESSAGES[code]);
  }

  get status(): number {
    return STATUS_BY_CODE[this.code];
  }
}

export const toParticipantRemovalErrorResponse = (error: ParticipantRemovalError): NextResponse => {
  return NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details ?? {} } },
    { status: error.status },
  );
};

// The messages a person meets when the removal bars them from the competition.
export const REMOVED_BY_HOST_REGISTRATION_MESSAGE =
  "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.";
export const REMOVED_MEMBER_SUBMIT_MESSAGE =
  "Salah satu anggota tim ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat didaftarkan.";
export const REMOVED_INVITEE_MESSAGE =
  "Orang ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat diundang.";

export const removedByHostNotice = (reason: string, language: AppLanguage): string =>
  wordsIn(REGISTRATION_PAGE_WORDS, language).removedByOrganizer(reason);

export const MAX_REMOVAL_REASON_LENGTH = 1000;
export const REMOVAL_UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

export type RemovalRequestInput = {
  reason: string;
  confirmWholeTeam: boolean;
  newCaptainUserId: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseRemovalRequestBody = (body: unknown): RemovalRequestInput => {
  if (!isRecord(body)) {
    throw new ParticipantRemovalError("participant_removal_invalid_payload");
  }

  const allowedKeys = new Set(["reason", "confirmWholeTeam", "newCaptainUserId"]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    throw new ParticipantRemovalError("participant_removal_invalid_payload");
  }

  const { reason, confirmWholeTeam, newCaptainUserId } = body;
  if (typeof reason !== "string") {
    throw new ParticipantRemovalError("participant_removal_reason_invalid");
  }
  if (confirmWholeTeam !== undefined && typeof confirmWholeTeam !== "boolean") {
    throw new ParticipantRemovalError("participant_removal_invalid_payload");
  }
  if (
    newCaptainUserId !== undefined &&
    newCaptainUserId !== null &&
    typeof newCaptainUserId !== "string"
  ) {
    throw new ParticipantRemovalError("participant_removal_invalid_payload");
  }

  return validateRemovalInput({
    reason,
    confirmWholeTeam: confirmWholeTeam ?? false,
    newCaptainUserId: newCaptainUserId ?? null,
  });
};

// The reason is stored and shown to the participant as typed, apart from the trimmed ends.
export const validateRemovalInput = (input: RemovalRequestInput): RemovalRequestInput => {
  const reason = input.reason.trim();
  if (reason.length === 0 || reason.length > MAX_REMOVAL_REASON_LENGTH) {
    throw new ParticipantRemovalError("participant_removal_reason_invalid");
  }

  if (input.confirmWholeTeam && input.newCaptainUserId !== null) {
    throw new ParticipantRemovalError("team_removal_new_captain_with_whole_team");
  }

  return { ...input, reason };
};

// A team with no minimum still needs one member.
export const removalLeavesTeamBelowMinimum = (
  remainingMemberCount: number,
  minTeamSize: number | null,
): boolean => remainingMemberCount < Math.max(minTeamSize ?? 0, 1);

export const isWithinRemovalUndoWindow = (removedAt: Date, now: Date): boolean =>
  now.getTime() - removedAt.getTime() <= REMOVAL_UNDO_WINDOW_MS;

export type ParticipantRemovalNotice = {
  inboxTitle: string;
  emailSubject: string;
  body: string;
};

export const buildParticipantRemovedNotice = (input: {
  competitionTitle: string;
  reason: string;
  includePaymentSentence: boolean;
  language: AppLanguage;
}): ParticipantRemovalNotice => {
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, input.language).inbox.participantRemoved;
  const reasonParagraph = words.reasonParagraph(input.competitionTitle, input.reason);
  const paragraphs = input.includePaymentSentence
    ? [reasonParagraph, words.payerRefund]
    : [reasonParagraph];

  return {
    inboxTitle: words.title,
    emailSubject: words.emailSubject(input.competitionTitle),
    body: paragraphs.join("\n\n"),
  };
};

export const buildParticipantRemovalUndoneNotice = (input: {
  competitionTitle: string;
  language: AppLanguage;
}): ParticipantRemovalNotice => {
  const words = wordsIn(REGISTRATION_NOTICE_WORDS, input.language).inbox.removalUndone;

  return {
    inboxTitle: words.title,
    emailSubject: words.emailSubject(input.competitionTitle),
    body: words.body(input.competitionTitle),
  };
};

export const buildTeamCaptainChangedNotice = (input: {
  teamName: string;
  competitionTitle: string;
  newCaptainName: string;
  recipientIsNewCaptain: boolean;
  language: AppLanguage;
}): ParticipantRemovalNotice => {
  const words = wordsIn(TEAM_NOTICE_WORDS, input.language).captainChanged;

  return {
    inboxTitle: words.title,
    emailSubject: words.emailSubject(input.teamName),
    body: input.recipientIsNewCaptain
      ? words.newCaptainBody(input.teamName, input.competitionTitle)
      : words.memberBody(input.teamName, input.newCaptainName),
  };
};
