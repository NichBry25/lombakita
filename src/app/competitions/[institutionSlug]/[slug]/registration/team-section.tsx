"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
  errorMessageFor,
  INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  NETWORK_ERROR_MESSAGE,
} from "@/lib/errors/error-copy";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { CAPTAIN_OFFER_REFUSAL_MESSAGES } from "@/lib/teams/captain-offer-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { getTeamRoleLabel } from "@/lib/access/role-labels";
import { formatDisplayToken } from "@/lib/text/capitalize";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  Button,
  Feedback,
  FormActionBar,
  FormField,
  FormInput,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  InfoHint,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";

type Member = {
  membershipId: string;
  userId: string;
  role: "captain" | "member" | string;
  displayName: string | null;
  email: string;
};

type PendingInvitation = {
  id: string;
  tokenHash: string;
  invitedEmail: string;
  expiresAt: string;
};

type TeamSnapshot = {
  id: string;
  name: string;
  captainId: string;
  status: "forming" | "submitted" | "cancelled" | string;
};

type Props = {
  competitionId: string;
  // The cabang a new team is created in. Absent for a competition that holds none.
  categoryId?: string | null;
  competitionMode: "individual" | "team" | "both" | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationOpen: boolean;
  expectedUserId: string;
  initialTeam: TeamSnapshot | null;
  initialMembers: Member[];
  initialPendingInvitations: PendingInvitation[];
  // DEC-0131's third predicate, resolved server-side from ANY member's registration row: a bukti
  // transfer exists on the team's payment group in ANY status. When true the team cancel control is
  // WITHHELD. A team pays once, so this is a fact about the team, not about the captain.
  cancellationClosedByPaymentProof: boolean;
  // DEC-0170, same rule as the individual path: with the organiser unable to take payment there is
  // nothing a new team can usefully do, so the controls are WITHHELD rather than left to be refused.
  //
  // THAT INCLUDES CREATING THE TEAM AT ALL, not only registering it. This flag reached the roster's
  // register action and stopped there, so a candidate could still form a team, become its captain
  // and invite people into it for a competition that cannot accept a registration. The individual
  // path withheld its one control while the team path withheld its last one. Individual and team
  // are siblings on every condition in this lane, entry paths included.
  registrationWithheld: boolean;
  // A free competition counts open invites when a team registers, and a registered free team keeps
  // taking invites until registration closes. A paid competition still needs every member joined.
  isFreeCompetition: boolean;
  // Invites still pending and not expired, counted by the page on the server.
  openInvitationCount: number;
  registrationClosesAt: string | null;
  // A payment proof was sent for a cancelled registration of this team, so the server will not
  // register it again. The register control is withheld and a sentence stands in its place.
  registerAgainClosedByPaymentProof: boolean;
  // The offer the captain made that its member has not answered, shown with a way to take it back.
  captainOffer?: { id: string; toUserId: string; toName: string } | null;
  // Whether the captain may pass the role now: registration open, not frozen, and no unfinished
  // team payment. The server refuses each of these too. Absent means no.
  offersCaptainRole?: boolean;
};

type SurfaceCopy = Partial<Record<string, string>>;

// The server's refusal and the note that replaces the register control say the same thing.
const TEAM_REGISTER_AGAIN_CLOSED_MESSAGE =
  "Pendaftaran ulang tim tidak tersedia karena bukti transfer sudah dikirim untuk pendaftaran tim ini.";

const TEAM_ERROR_COPY: SurfaceCopy = {
  ...CAPTAIN_OFFER_REFUSAL_MESSAGES,
  forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
  team_category_required: "Pilih cabang lomba yang ingin diikuti.",
  team_category_not_found: "Cabang tidak ditemukan di lomba ini.",
  cabang_cancelled: "Cabang ini dibatalkan penyelenggara.",
  team_invalid_name: "Nama tim harus 2 sampai 80 karakter.",
  team_invalid_identifier: "Masukkan username atau alamat email yang valid.",
  team_invite_recipient_not_found: "Tidak ada akun dengan username tersebut.",
  team_competition_not_found: "Kompetisi tidak ditemukan.",
  team_competition_not_published: "Kompetisi tidak tersedia untuk pendaftaran.",
  team_competition_mode_not_allowed: "Kompetisi ini hanya menerima pendaftaran individu.",
  team_registration_not_allowed: "Kompetisi ini hanya menerima pendaftaran individu.",
  team_competition_registration_closed: "Batas waktu pendaftaran telah terlewat.",
  registration_window_closed: "Batas waktu pendaftaran telah terlewat.",
  registration_not_yet_open: "Pendaftaran kompetisi ini belum dibuka.",
  team_not_found: "Tim ini sudah tidak ada. Muat ulang halaman.",
  team_not_captain: "Hanya kapten tim yang dapat melakukan tindakan ini.",
  team_not_forming: "Tim ini sudah tidak dalam tahap pembentukan. Muat ulang halaman.",
  team_name_taken: "Nama tim ini sudah dipakai di kompetisi ini. Pilih nama lain.",
  team_candidate_already_member: "Anda sudah tergabung dalam tim untuk kompetisi ini.",
  team_host_of_competition: COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
  team_member_host_of_competition:
    "Tim ini memiliki anggota yang merupakan pemilik atau staf penyelenggara kompetisi ini, jadi tim belum dapat didaftarkan. Keluarkan anggota tersebut, lalu daftarkan tim lagi.",
  institution_suspended: INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  ...COMPETITION_FREEZE_REFUSAL_COPY,
  team_at_capacity: "Tim telah mencapai kapasitas maksimum.",
  team_invite_already_pending: "Undangan untuk orang ini masih menunggu jawaban.",
  team_invite_not_found: "Undangan tidak ditemukan. Muat ulang halaman.",
  team_invite_not_actionable: "Undangan ini sudah tidak berlaku.",
  team_membership_not_found: "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
  team_member_not_in_team: "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
  team_captain_cannot_leave:
    "Kapten tidak dapat meninggalkan tim. Bubarkan tim jika ingin berhenti.",
  team_forbidden: "Hanya kapten atau anggota itu sendiri yang dapat mengeluarkan anggota.",
  team_member_already_registered: "Satu atau lebih anggota tim sudah terdaftar di kompetisi ini.",
  team_state_conflict: "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
  team_not_submitted: "Tim ini belum didaftarkan, jadi tidak ada pendaftaran yang bisa dibatalkan.",
  team_register_again_closed_by_payment_proof: TEAM_REGISTER_AGAIN_CLOSED_MESSAGE,
  // The organiser cannot take payment right now: unverified, no published account, or no fee rule
  // in force. All three collapse to one code server-side so none of them leaks, and none of them is
  // the candidate's to fix. A generic "coba lagi" message would invite a retry that cannot succeed.
  registration_payment_unavailable:
    "Penyelenggara kompetisi ini belum dapat menerima pembayaran, jadi pendaftaran berbayar belum bisa diproses. Hubungi penyelenggara.",
};

// On an invitation the already-member refusal is about the invitee, not the caller.
const TEAM_INVITE_ERROR_COPY: SurfaceCopy = {
  ...TEAM_ERROR_COPY,
  team_candidate_already_member: "Orang ini sudah ada di tim.",
};

const CREATE_TEAM_FALLBACK = "Gagal membuat tim. Coba lagi.";
const SAVE_COMPETITION_FAILED_MESSAGE = "Gagal menyimpan kompetisi. Silakan coba lagi.";
const CANCEL_TEAM_REGISTRATION_FALLBACK = "Gagal membatalkan pendaftaran tim. Coba lagi.";

// A size limit the competition does not set has no number to name, so that refusal shows the
// action's fallback.
const teamSizeErrorCopy = (
  minTeamSize: number | null,
  maxTeamSize: number | null,
  isFreeCompetition: boolean,
): SurfaceCopy => {
  const copy: SurfaceCopy = {};
  if (minTeamSize !== null) {
    copy.team_size_insufficient = isFreeCompetition
      ? `Tim membutuhkan minimal ${minTeamSize} orang, dihitung dari anggota dan undangan yang masih berlaku.`
      : `Tim membutuhkan minimal ${minTeamSize} anggota aktif.`;
  }
  if (maxTeamSize !== null) {
    copy.team_size_exceeded = isFreeCompetition
      ? `Tim melebihi maksimum ${maxTeamSize} orang, dihitung dari anggota dan undangan yang masih berlaku.`
      : `Tim melebihi maksimum ${maxTeamSize} anggota aktif.`;
  }
  return copy;
};

const TEAM_STATUS_LABELS: Record<string, string> = {
  forming: "Pembentukan",
  submitted: "Terdaftar",
  cancelled: "Dibatalkan",
};

const getTeamStatusLabel = (status: string): string =>
  TEAM_STATUS_LABELS[status] ?? formatDisplayToken(status);

const readRefusalMessage = async (
  res: Response,
  surfaceCopy: SurfaceCopy,
  fallback: string,
): Promise<string> => {
  const code = await readErrorCode(res);
  return errorMessageFor(code, surfaceCopy, fallback);
};

export function CompetitionTeamSection(props: Props) {
  // Section only meaningful when the competition supports teams.
  const supportsTeams = props.competitionMode === "team" || props.competitionMode === "both";
  if (!supportsTeams) return null;

  if (props.initialTeam) return <TeamRoster {...props} team={props.initialTeam} />;
  if (props.registrationWithheld) {
    /* Stands where the create-team form would have been, for the same reason the individual card
       carries its own sentence: a card with its form removed and nothing in its place says only
       that something is missing. */
    return (
      <section className="page-card registration-path-card team-registration-card">
        <div className="page-card-head">
          <h2>Tim</h2>
        </div>
        <Feedback tone="neutral">
          Pembuatan tim belum dapat dibuka selama penyelenggara belum bisa menerima pembayaran.
        </Feedback>
      </section>
    );
  }
  return <CreateTeamForm {...props} />;
}

function CreateTeamForm(props: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const { categoryId } = props;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await sessionFetch(
        props.expectedUserId,
        `/api/v1/competitions/${props.competitionId}/teams`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, categoryId }),
        },
      );
      if (!res.ok) {
        const message = await readRefusalMessage(res, TEAM_ERROR_COPY, CREATE_TEAM_FALLBACK);
        addToast({ type: "error", message });
        return;
      }
      router.refresh();
      setName("");
    } catch {
      addToast({ type: "error", message: NETWORK_ERROR_MESSAGE });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page-card registration-path-card team-registration-card">
      <div className="page-card-head">
        <h2 className="form-label-row">
          <span id="create-team-heading">Buat tim</span>
          <InfoHint text="Anda akan menjadi kapten setelah membuat tim." />
        </h2>
      </div>
      <form onSubmit={onSubmit} className="team-inline-form">
        <FormInput
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama tim"
          aria-labelledby="create-team-heading"
          required
        />
        <Button type="submit" loading={busy} variant="primary" size="md">
          Buat tim
        </Button>
      </form>
    </section>
  );
}

const TEAM_CANCEL_FORM_ID = "cancel-team-registration-form";

const TEAM_REASON_MISSING_MESSAGE = "Alasan belum diisi. Tulis alasan pembatalan Anda.";

// The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
function TeamCancelReasonForm({
  onConfirm,
}: {
  onConfirm: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmed = reason.trim();
  const reasonError =
    hasTriedToSubmit && trimmed.length === 0 ? TEAM_REASON_MISSING_MESSAGE : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmed.length === 0) return;
    void runModalTask(() => onConfirm(trimmed));
  };

  return (
    <form id={TEAM_CANCEL_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>Tim akan kembali ke tahap pembentukan dan semua pendaftaran tim dibatalkan.</p>
      <FormField>
        <FormLabel htmlFor="cancel-team-registration-reason" required>
          Alasan pembatalan
        </FormLabel>
        <FormTextareaWithLimit
          id="cancel-team-registration-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={4}
          maxLength={500}
          placeholder="Contoh: jadwal saya bertabrakan"
          error={reasonError}
        />
      </FormField>
    </form>
  );
}

const TEAM_CANCEL_MESSAGE: Record<string, string> = {
  cancellation_reason_required: "Alasan pembatalan wajib diisi.",
  cancellation_reason_too_long: "Alasan pembatalan terlalu panjang (maksimal 500 karakter).",
  cancellation_not_supported_for_paid:
    "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim.",
  cancellation_disabled_by_institution:
    "Penyelenggara tidak mengizinkan pembatalan untuk kompetisi ini.",
  cancellation_window_closed: "Batas waktu pembatalan telah terlewat.",
};

function TeamRoster(props: Props & { team: TeamSnapshot }) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { team } = props;
  const isCaptain = team.captainId === props.expectedUserId;
  const status = team.status;

  // The roster runs many one-off actions from the same component. Tracking *which* one is in
  // flight (rather than a single boolean) puts the spinner on the button the user pressed while
  // still locking every other control.
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const busy = pendingAction !== null;
  // a username OR an email; resolved server-side.
  const [inviteIdentifier, setInviteIdentifier] = useState("");
  // Set by the refusal that reloads the page, so the note that replaces the focused register
  // control takes the focus once it renders; a page that opens with the note keeps its focus.
  const focusesRegisterAgainNoteRef = useRef(false);
  const registerAgainNoteRef = useRef<HTMLDivElement>(null);

  const ownMembership = props.initialMembers.find((m) => m.userId === props.expectedUserId);

  const seatsUsed = props.initialMembers.length + props.initialPendingInvitations.length;
  const atCapacity = props.maxTeamSize !== null && seatsUsed >= props.maxTeamSize;

  // Submission gate hints (UI-side mirror of server checks; server is authoritative).
  const memberCount = props.initialMembers.length;
  // A free team registers on joined members plus open invites, a paid team on joined members only.
  const registrationSeatCount = props.isFreeCompetition
    ? memberCount + props.openInvitationCount
    : memberCount;
  const sizeBelowMin = props.minTeamSize !== null && registrationSeatCount < props.minTeamSize;
  const sizeAboveMax = props.maxTeamSize !== null && registrationSeatCount > props.maxTeamSize;
  const submitDisabledReason = (() => {
    if (status !== "forming") return `Tim sudah berstatus '${getTeamStatusLabel(status)}'`;
    if (!props.registrationOpen) return "Pendaftaran kompetisi belum dibuka atau sudah ditutup";
    if (sizeBelowMin) {
      return props.isFreeCompetition
        ? `Tim membutuhkan minimal ${props.minTeamSize} orang, dihitung dari anggota dan undangan yang masih berlaku`
        : `Tim membutuhkan minimal ${props.minTeamSize} anggota aktif`;
    }
    if (sizeAboveMax) {
      return props.isFreeCompetition
        ? `Tim melebihi maksimum ${props.maxTeamSize} orang, dihitung dari anggota dan undangan yang masih berlaku`
        : `Tim melebihi maksimum ${props.maxTeamSize} anggota aktif`;
    }
    return null;
  })();

  const isRegisteredFreeTeamOpen =
    status === "submitted" && props.isFreeCompetition && props.registrationOpen;
  const takesInviteChanges = status === "forming" || isRegisteredFreeTeamOpen;
  // A team that cannot register again gains nothing from a new member, so the form is withheld.
  // The server still takes an invite to such a team and the invitee's acceptance.
  const offersInviteForm = takesInviteChanges && !props.registerAgainClosedByPaymentProof;

  const submitBlockedNotice =
    isCaptain &&
    submitDisabledReason &&
    status === "forming" &&
    !props.registerAgainClosedByPaymentProof
      ? submitDisabledReason
      : null;

  useEffect(() => {
    if (!isCaptain && ownMembership) {
      addToast({
        type: "info",
        message: "Hanya kapten yang dapat mendaftarkan atau membubarkan tim.",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCaptain, ownMembership]);

  useEffect(() => {
    if (focusesRegisterAgainNoteRef.current) registerAgainNoteRef.current?.focus();
  }, [props.registerAgainClosedByPaymentProof]);

  const sendTeamRequest = async (
    label: string,
    url: string,
    init: RequestInit,
    surfaceCopy: SurfaceCopy,
  ): Promise<{ ok: true } | { ok: false; message: string; code?: string | null }> => {
    try {
      const res = await sessionFetch(props.expectedUserId, url, init);
      if (res.ok) return { ok: true };
      const code = await readErrorCode(res);
      return { ok: false, message: errorMessageFor(code, surfaceCopy, `Gagal ${label}.`), code };
    } catch {
      return { ok: false, message: `Gagal ${label}.` };
    }
  };

  const executeAction = async (
    actionKey: string,
    label: string,
    url: string,
    init: RequestInit,
    surfaceCopy: SurfaceCopy,
  ) => {
    setPendingAction(actionKey);
    const outcome = await sendTeamRequest(label, url, init, surfaceCopy);
    setPendingAction(null);
    if (outcome.ok) {
      router.refresh();
      return;
    }
    addToast({ type: "error", message: outcome.message });
    // This refusal holds for as long as the team exists, so the page is read again and the
    // register control gives way to the note.
    if (outcome.code === "team_register_again_closed_by_payment_proof") {
      focusesRegisterAgainNoteRef.current = true;
      router.refresh();
    }
  };

  const onInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeAction(
      "invite",
      "mengirim undangan",
      `/api/v1/teams/${team.id}/invitations`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invitedIdentifier: inviteIdentifier }),
      },
      TEAM_INVITE_ERROR_COPY,
    );
    setInviteIdentifier("");
  };

  const onCancelInvite = (tokenHash: string) =>
    executeAction(
      `cancel-invite:${tokenHash}`,
      "membatalkan undangan",
      `/api/v1/teams/${team.id}/invitations/${tokenHash}`,
      { method: "DELETE" },
      TEAM_ERROR_COPY,
    );

  const onOfferCaptainRole = (toUserId: string) =>
    executeAction(
      `offer-captain:${toUserId}`,
      "menyerahkan peran kapten",
      `/api/v1/teams/${team.id}/captain-offers`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ toUserId }),
      },
      TEAM_ERROR_COPY,
    );

  const onWithdrawCaptainOffer = (offerId: string) =>
    executeAction(
      `withdraw-offer:${offerId}`,
      "menarik tawaran",
      `/api/v1/teams/${team.id}/captain-offers/${offerId}/withdraw`,
      { method: "POST" },
      TEAM_ERROR_COPY,
    );

  const onRemoveMember = (membershipId: string) =>
    executeAction(
      `remove-member:${membershipId}`,
      "menghapus anggota",
      `/api/v1/teams/${team.id}/memberships/${membershipId}`,
      { method: "DELETE" },
      TEAM_ERROR_COPY,
    );

  // The pop-up shows the waiting and the failure, so these two confirm through the request itself
  // and not through the page's toast.
  const runConfirmedTeamRequest = async (
    label: string,
    url: string,
    surfaceCopy: SurfaceCopy,
  ): Promise<ModalOutcome> => {
    const outcome = await sendTeamRequest(label, url, { method: "DELETE" }, surfaceCopy);
    if (!outcome.ok) return outcome;
    router.refresh();
    return { ok: true };
  };

  const onDisband = () =>
    openModal({
      title: "Bubarkan tim",
      body: "Bubarkan tim? Tindakan ini tidak dapat dibatalkan.",
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Bubarkan tim",
          variant: "primary",
          onClick: () =>
            runConfirmedTeamRequest("membubarkan tim", `/api/v1/teams/${team.id}`, TEAM_ERROR_COPY),
        },
      ],
    });

  const onLeave = (membershipId: string) =>
    openModal({
      title: "Tinggalkan tim",
      body: "Tinggalkan tim?",
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Tinggalkan",
          variant: "primary",
          onClick: () =>
            runConfirmedTeamRequest(
              "meninggalkan tim",
              `/api/v1/teams/${team.id}/memberships/${membershipId}`,
              TEAM_ERROR_COPY,
            ),
        },
      ],
    });

  const onSubmitTeam = () =>
    executeAction(
      "submit-team",
      "mendaftarkan tim",
      `/api/v1/competitions/${props.competitionId}/teams/${team.id}/registrations`,
      { method: "POST" },
      {
        ...TEAM_ERROR_COPY,
        ...teamSizeErrorCopy(props.minTeamSize, props.maxTeamSize, props.isFreeCompetition),
      },
    );

  const submitTeamCancel = async (reason: string): Promise<ModalOutcome> => {
    try {
      const res = await sessionFetch(
        props.expectedUserId,
        `/api/v1/competitions/${props.competitionId}/teams/${team.id}/registrations`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cancellationReason: reason }),
        },
      );
      if (!res.ok) {
        const message = await readRefusalMessage(
          res,
          { ...TEAM_ERROR_COPY, ...TEAM_CANCEL_MESSAGE },
          CANCEL_TEAM_REGISTRATION_FALLBACK,
        );
        return { ok: false, message };
      }
      addToast({ type: "success", message: "Pendaftaran tim dibatalkan." });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Terjadi kesalahan jaringan. Coba lagi." };
    }
  };

  const onCancelSubmission = () =>
    openModal({
      title: "Batalkan pendaftaran tim",
      wide: true,
      formId: TEAM_CANCEL_FORM_ID,
      body: <TeamCancelReasonForm onConfirm={submitTeamCancel} />,
      actions: [{ label: "Kembali" }, { label: "Batalkan pendaftaran tim", variant: "primary" }],
    });

  // A team that cannot register again cannot be completed, so leaving it is not warned against.
  const warnsOnLeavingIncompleteTeam =
    sizeBelowMin && status === "forming" && !props.registerAgainClosedByPaymentProof;

  // Warn on hard navigation (URL change, tab close, refresh) when team is incomplete.
  useEffect(() => {
    if (!warnsOnLeavingIncompleteTeam) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [warnsOnLeavingIncompleteTeam]);

  // Offer to save the competition as a bookmark when backing out with an incomplete team.
  const handleBackOut = () => {
    if (!warnsOnLeavingIncompleteTeam) {
      router.back();
      return;
    }
    // Leaving only follows a saved competition, so a failed save keeps the pop-up open to retry.
    const saveAndBack = async (): Promise<ModalOutcome> => {
      try {
        const res = await sessionFetch(
          props.expectedUserId,
          `/api/v1/competitions/${props.competitionId}/save`,
          { method: "POST" },
        );
        if (!res.ok) return { ok: false, message: SAVE_COMPETITION_FAILED_MESSAGE };
      } catch {
        return { ok: false, message: SAVE_COMPETITION_FAILED_MESSAGE };
      }
      router.back();
      return { ok: true };
    };
    openModal({
      title: "Tim belum lengkap",
      body: "Tim Anda belum memiliki cukup anggota. Simpan kompetisi ini ke daftar simpanan sebelum keluar?",
      initialFocus: "safe",
      actions: [
        { label: "Simpan dan keluar", variant: "primary", onClick: saveAndBack },
        { label: "Tetap di sini" },
        { label: "Keluar tanpa menyimpan", onClick: () => router.back() },
      ],
    });
  };

  const memberName = (member: (typeof props.initialMembers)[number]): string =>
    member.displayName ?? member.email;
  const showsBar = isCaptain && (status === "forming" || status === "submitted");

  return (
    <>
      <section className="page-card registration-path-card team-registration-card">
        <div className="team-roster-head">
          <div className="page-card-head">
            <h2>{team.name}</h2>
            <span className="status-badge" data-team-status={status}>
              {getTeamStatusLabel(status)}
            </span>
          </div>
          <p className="record-meta">
            {seatsUsed}
            {props.maxTeamSize !== null ? ` / ${props.maxTeamSize}` : ""} kursi terpakai
            {props.minTeamSize !== null || props.maxTeamSize !== null
              ? ` (rentang: ${props.minTeamSize ?? "—"} – ${props.maxTeamSize ?? "—"})`
              : ""}
          </p>
          {props.maxTeamSize !== null ? (
            <span className="team-seat-bar" aria-hidden="true">
              {Array.from({ length: props.maxTeamSize }, (_, index) => (
                <span key={index} data-used={index < seatsUsed ? "true" : undefined} />
              ))}
            </span>
          ) : null}
        </div>

        {isRegisteredFreeTeamOpen && props.registrationClosesAt !== null ? (
          <Feedback tone="info">
            Tim sudah terdaftar. Undangan yang belum dijawab berlaku sampai pendaftaran ditutup pada{" "}
            <LocalDate value={props.registrationClosesAt} format="longDateTime" />. Siapa pun yang
            menerima sebelum itu langsung terdaftar bersama tim.
            {isCaptain
              ? " Sampai saat itu, Anda masih dapat membatalkan undangan dan mengundang orang lain."
              : null}
          </Feedback>
        ) : null}

        {atCapacity ? (
          <Feedback tone="warning">Tim telah mencapai kapasitas maksimum.</Feedback>
        ) : null}
        {submitBlockedNotice ? <Feedback tone="warning">{submitBlockedNotice}</Feedback> : null}

        {isCaptain && props.captainOffer ? (
          <div className="team-offer-line">
            <span>Menunggu {props.captainOffer.toName} menerima peran kapten.</span>
            <Button
              onClick={() => onWithdrawCaptainOffer(props.captainOffer!.id)}
              loading={pendingAction === `withdraw-offer:${props.captainOffer.id}`}
              disabled={busy}
              variant="link"
              size="sm"
            >
              Tarik tawaran
            </Button>
          </div>
        ) : null}

        <div className="team-rows">
          <div className="team-row">
            <h3 className="team-row-label">Anggota</h3>
            <ul className="team-row-items">
              {props.initialMembers.map((m) => (
                <li key={m.membershipId} className="team-person">
                  <span className="team-avatar" aria-hidden="true">
                    {memberName(m).charAt(0).toUpperCase()}
                  </span>
                  <span className="team-person-name">
                    {memberName(m)}{" "}
                    <span className="team-person-role">{getTeamRoleLabel(m.role)}</span>
                  </span>
                  <span className="team-person-actions">
                    {isCaptain &&
                      m.role !== "captain" &&
                      props.offersCaptainRole &&
                      !props.captainOffer && (
                        <Button
                          onClick={() => onOfferCaptainRole(m.userId)}
                          loading={pendingAction === `offer-captain:${m.userId}`}
                          disabled={busy}
                          variant="link"
                          size="sm"
                          aria-label={`Serahkan peran kapten kepada ${memberName(m)}`}
                        >
                          Serahkan peran kapten
                        </Button>
                      )}
                    {isCaptain && m.role !== "captain" && status === "forming" && (
                      <IconButton
                        icon="trash"
                        label={`Keluarkan ${memberName(m)} dari tim`}
                        onClick={() => onRemoveMember(m.membershipId)}
                        loading={pendingAction === `remove-member:${m.membershipId}`}
                        disabled={busy}
                        variant="outline"
                      />
                    )}
                    {!isCaptain && m.userId === props.expectedUserId && status === "forming" && (
                      <Button
                        onClick={() => onLeave(m.membershipId)}
                        loading={pendingAction === `leave:${m.membershipId}`}
                        disabled={busy}
                        variant="link"
                        size="sm"
                      >
                        Tinggalkan
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {props.initialPendingInvitations.length > 0 && (
            <div className="team-row">
              <h3 className="team-row-label">Terkirim</h3>
              <ul className="team-row-items">
                {props.initialPendingInvitations.map((p) => (
                  <li key={p.id} className="team-person">
                    <span className="team-avatar" data-pending="true" aria-hidden="true">
                      <Icon name="mail" size="sm" />
                    </span>
                    <span className="team-person-name">{p.invitedEmail}</span>
                    {isCaptain && takesInviteChanges && (
                      <span className="team-person-actions">
                        <Button
                          onClick={() => onCancelInvite(p.tokenHash)}
                          loading={pendingAction === `cancel-invite:${p.tokenHash}`}
                          disabled={busy}
                          variant="link"
                          size="sm"
                        >
                          Batalkan
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isCaptain && offersInviteForm && (
            <div className="team-row">
              <h3 className="team-row-label" id="team-invite-heading">
                Undang
              </h3>
              <form onSubmit={onInvite} className="team-invite-form">
                <FormInput
                  type="text"
                  value={inviteIdentifier}
                  onChange={(e) => setInviteIdentifier(e.target.value)}
                  placeholder="Username atau Email"
                  aria-labelledby="team-invite-heading"
                  required
                  disabled={busy || atCapacity}
                />
                <IconButton
                  type="submit"
                  icon="plus"
                  label="Undang"
                  size="lg"
                  loading={pendingAction === "invite"}
                  disabled={busy || atCapacity}
                  variant="outline"
                />
              </form>
            </div>
          )}
        </div>

        {/* Stands where the register control would have been, and only for the captain, like the
            cancel note below. */}
        {isCaptain && status === "forming" && props.registerAgainClosedByPaymentProof && (
          <div ref={registerAgainNoteRef} tabIndex={-1}>
            <Feedback tone="neutral">{TEAM_REGISTER_AGAIN_CLOSED_MESSAGE}</Feedback>
          </div>
        )}

        {/* Stands where the cancel control would have been, and only for the captain. A member who
            never had the control needs no explanation of its absence. */}
        {isCaptain && status === "submitted" && props.cancellationClosedByPaymentProof && (
          <Feedback tone="neutral">
            Pendaftaran tim tidak dapat dibatalkan sendiri setelah bukti transfer dikirim. Hubungi
            penyelenggara jika ada kekeliruan.
          </Feedback>
        )}

        {sizeBelowMin && status === "forming" && (
          <div>
            <Button
              type="button"
              onClick={handleBackOut}
              variant="outline"
              size="sm"
              leadingIcon={<Icon name="arrow-left" size="sm" />}
            >
              Detail kompetisi
            </Button>
          </div>
        )}
      </section>

      {showsBar ? (
        <FormActionBar variant="page" className="registration-team-bar">
          {status === "forming" ? (
            <Button
              onClick={onDisband}
              loading={pendingAction === "disband"}
              disabled={busy}
              variant="link"
              className="team-disband-link"
            >
              Bubarkan tim
            </Button>
          ) : (
            <span />
          )}
          <div className="form-action-bar-end">
            {status === "forming" &&
              !props.registrationWithheld &&
              !props.registerAgainClosedByPaymentProof && (
                <Button
                  onClick={onSubmitTeam}
                  loading={pendingAction === "submit-team"}
                  disabled={busy || submitDisabledReason !== null}
                  title={submitDisabledReason ?? ""}
                  variant="primary"
                  size="lg"
                >
                  Daftarkan tim
                </Button>
              )}
            {status === "submitted" && !props.cancellationClosedByPaymentProof && (
              <Button
                onClick={onCancelSubmission}
                loading={pendingAction === "cancel-submission"}
                disabled={busy}
                variant="outline"
                size="lg"
              >
                Batalkan pendaftaran tim
              </Button>
            )}
          </div>
        </FormActionBar>
      ) : null}
    </>
  );
}
