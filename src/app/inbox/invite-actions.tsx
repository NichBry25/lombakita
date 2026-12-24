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
import { CAPTAIN_OFFER_REFUSAL_MESSAGES } from "@/lib/teams/captain-offer-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";

// Actionable accept/reject controls for an inbox invitation card. Acceptance is in-app
// and session-id matched server-side (the invitation is addressed by id; the server checks
// target_user_id). Mutates the caller's own data, so it uses `sessionFetch` (X-Expected-User-Id;
// CLAUDE.md Rule #16). Confirm + error states go through the shared modal/toast primitive (Rule 20) —
// no inline error state.

type InviteKind = "institution" | "team" | "captain_offer";
type InviteAction = "accept" | "decline";

const ENDPOINT_SEGMENT: Record<InviteKind, string> = {
  institution: "institution",
  team: "team",
  captain_offer: "captain-offer",
};

const INVITE_ERROR_COPY: Partial<Record<string, string>> = {
  ...CAPTAIN_OFFER_REFUSAL_MESSAGES,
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
    "Status tepercaya akun pengundang dicabut staf Lombakita, jadi undangan sebagai pemilik atau staf ini tidak dapat diterima. Minta pemilik lain di institusi itu mengirim undangan baru (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
  invitation_inviter_not_owner:
    "Pengirim undangan ini bukan pemilik aktif institusi itu, jadi undangan sebagai pemilik ini tidak dapat diterima. Tolak undangan ini, lalu minta pemilik institusi itu mengirim undangan baru.",
  account_deactivated: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
  team_not_found: "Tim ini sudah tidak ada. Muat ulang halaman.",
  team_not_forming: "Tim ini sudah tidak menerima anggota baru.",
  team_competition_registration_closed:
    "Pendaftaran lomba ini sudah ditutup, jadi undangan tim ini tidak dapat diterima lagi.",
  team_competition_not_published:
    "Lomba ini sudah tidak membuka pendaftaran, jadi undangan tim ini tidak dapat diterima.",
  cabang_cancelled:
    "Cabang lomba ini sudah dibatalkan, jadi undangan tim ini tidak dapat diterima.",
  team_at_capacity: "Tim ini sudah penuh, jadi undangan ini tidak dapat diterima.",
  team_member_already_registered:
    "Anda sudah terdaftar di lomba ini, jadi tidak dapat bergabung dengan tim ini.",
  team_state_conflict: "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
  team_invite_candidate_required:
    "Undangan tim hanya bisa diterima oleh akun kandidat. Verifikasi akun kandidat Anda terlebih dahulu.",
  team_host_of_competition: COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
  institution_suspended: INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  ...COMPETITION_FREEZE_REFUSAL_COPY,
  team_candidate_already_member: "Anda sudah tergabung dalam tim untuk lomba ini.",
  forbidden: "Akun ini tidak dapat menerima undangan.",
};

const INVITATION_CONFIRM_COPY: Record<InviteAction, { title: string; body: string }> = {
  accept: { title: "Terima undangan?", body: "Anda akan bergabung sesuai undangan ini." },
  decline: {
    title: "Tolak undangan?",
    body: "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
  },
};

const CONFIRM_COPY: Record<InviteKind, Record<InviteAction, { title: string; body: string }>> = {
  institution: INVITATION_CONFIRM_COPY,
  team: INVITATION_CONFIRM_COPY,
  captain_offer: {
    accept: {
      title: "Terima peran kapten?",
      body: "Anda akan menjadi kapten tim ini dan kapten sebelumnya menjadi anggota.",
    },
    decline: {
      title: "Tolak tawaran ini?",
      body: "Tawaran ini akan ditolak dan kapten tim tetap seperti semula.",
    },
  },
};

const INVITATION_SUCCESS_TOAST: Record<InviteAction, string> = {
  accept: "Undangan diterima.",
  decline: "Undangan ditolak.",
};

const SUCCESS_TOAST: Record<InviteKind, Record<InviteAction, string>> = {
  institution: INVITATION_SUCCESS_TOAST,
  team: INVITATION_SUCCESS_TOAST,
  captain_offer: { accept: "Peran kapten diterima.", decline: "Tawaran ditolak." },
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
        message: SUCCESS_TOAST[kind][action],
      });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Terjadi kesalahan jaringan. Coba lagi." };
    }
  };

  const confirm = (action: InviteAction) => {
    const copy = CONFIRM_COPY[kind][action];
    openModal({
      title: copy.title,
      body: copy.body,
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
