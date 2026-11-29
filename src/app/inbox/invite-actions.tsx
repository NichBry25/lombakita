"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import {
  COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
  COMPETITIONS_CHANGING_RETRY_MESSAGE,
  errorMessageFor,
  INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  INVITEE_HOLDS_PLACE_MESSAGE,
} from "@/lib/errors/error-copy";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";

// Actionable accept/reject controls for an inbox invitation card. Acceptance is in-app
// and session-id matched server-side (the invitation is addressed by id; the server checks
// target_user_id). Mutates the caller's own data, so it uses `sessionFetch` (X-Expected-User-Id;
// CLAUDE.md Rule #16). Confirm + error states go through the shared modal/toast primitive (Rule 20) —
// no inline error state.

type InviteKind = "institution" | "team";
type InviteAction = "accept" | "decline";

const ENDPOINT_SEGMENT: Record<InviteKind, string> = {
  institution: "institution",
  team: "team",
};

const INVITE_ERROR_COPY: Partial<Record<string, string>> = {
  invitation_not_found: "Undangan tidak ditemukan. Muat ulang halaman.",
  team_invite_not_found: "Undangan tidak ditemukan. Muat ulang halaman.",
  invitation_not_actionable: "Undangan ini sudah tidak berlaku.",
  team_invite_not_actionable: "Undangan ini sudah tidak berlaku.",
  invitation_role_verification_required:
    "Undangan ini hanya bisa diterima oleh akun penyelenggara yang sudah diverifikasi. Verifikasi akun penyelenggara Anda terlebih dahulu.",
  invitation_already_member: "Anda sudah menjadi anggota institusi ini.",
  member_holds_competition_place: INVITEE_HOLDS_PLACE_MESSAGE,
  invitation_accept_retry: COMPETITIONS_CHANGING_RETRY_MESSAGE,
  invitation_inviter_trust_removed:
    "Status tepercaya akun pengundang dicabut staf Lombakita, jadi undangan sebagai pemilik atau staf ini tidak dapat diterima. Minta pemilik atau staf lain di ruang kerja itu mengirim undangan baru, atau hubungi staf Lombakita lewat halaman Kontak.",
  account_deactivated: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
  team_not_found: "Tim ini sudah tidak ada. Muat ulang halaman.",
  team_not_forming: "Tim ini sudah tidak menerima anggota baru.",
  team_competition_registration_closed:
    "Pendaftaran kompetisi ini sudah ditutup, jadi undangan tim ini tidak dapat diterima lagi.",
  team_competition_not_published:
    "Kompetisi ini sudah tidak membuka pendaftaran, jadi undangan tim ini tidak dapat diterima.",
  team_at_capacity: "Tim ini sudah penuh, jadi undangan ini tidak dapat diterima.",
  team_member_already_registered:
    "Anda sudah terdaftar di kompetisi ini, jadi tidak dapat bergabung dengan tim ini.",
  team_state_conflict: "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
  team_invite_candidate_required:
    "Undangan tim hanya bisa diterima oleh akun kandidat. Verifikasi akun kandidat Anda terlebih dahulu.",
  team_host_of_competition: COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
  institution_suspended: INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  ...COMPETITION_FREEZE_REFUSAL_COPY,
  team_candidate_already_member: "Anda sudah tergabung dalam tim untuk kompetisi ini.",
  forbidden: "Akun ini tidak dapat menerima undangan.",
};

const INVITE_FALLBACK: Record<InviteAction, string> = {
  accept: "Gagal menerima undangan. Coba lagi.",
  decline: "Gagal menolak undangan. Coba lagi.",
};

const readErrorMessage = async (response: Response, action: InviteAction): Promise<string> => {
  const code = await readErrorCode(response);
  return errorMessageFor(code, INVITE_ERROR_COPY, INVITE_FALLBACK[action]);
};

export function InboxInviteActions({
  kind,
  invitationId,
  expectedUserId,
}: {
  kind: InviteKind;
  invitationId: string;
  expectedUserId: string;
}) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const run = async (action: InviteAction): Promise<ModalOutcome> => {
    try {
      const res = await sessionFetch(
        expectedUserId,
        `/api/v1/me/invitations/${ENDPOINT_SEGMENT[kind]}/${invitationId}/${action}`,
        { method: "POST" },
      );
      if (!res.ok) {
        // A stale card (already accepted/declined/expired elsewhere) is dropped by refreshing.
        router.refresh();
        return { ok: false, message: await readErrorMessage(res, action) };
      }
      addToast({
        type: "success",
        message: action === "accept" ? "Undangan diterima." : "Undangan ditolak.",
      });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Terjadi kesalahan jaringan. Coba lagi." };
    }
  };

  const confirm = (action: InviteAction) => {
    openModal({
      title: action === "accept" ? "Terima undangan?" : "Tolak undangan?",
      body:
        action === "accept"
          ? "Anda akan bergabung sesuai undangan ini."
          : "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
      alert: action === "decline",
      actions: [
        { label: "Batal" },
        {
          label: action === "accept" ? "Terima" : "Tolak",
          variant: "primary",
          onClick: () => run(action),
        },
      ],
    });
  };

  return (
    <div className="inbox-actions">
      <Button type="button" variant="primary" size="sm" onClick={() => confirm("accept")}>
        Terima
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => confirm("decline")}>
        Tolak
      </Button>
    </div>
  );
}
