"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Feedback,
  FormError,
  FormField,
  FormHelp,
  FormLabel,
  FormTextareaWithLimit,
  SelectField,
} from "@/components/ui";
import {
  useModal,
  useModalFailureClear,
  useModalMainActionLabel,
  useModalTask,
  useToast,
  type ModalOutcome,
} from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";

export type ParticipantRemovalPanelState =
  | {
      kind: "removable";
      participantName: string;
      teamName: string | null;
      isTeamMember: boolean;
      isCaptain: boolean;
      otherMembers: { userId: string; name: string }[];
    }
  | { kind: "removed"; reason: string; removedAt: string; canUndo: boolean };

type PanelProps = {
  institutionSlug: string;
  competitionId: string;
  registrationId: string;
  state: ParticipantRemovalPanelState;
};

export type RemovableState = Extract<ParticipantRemovalPanelState, { kind: "removable" }>;

type RemovalAnswer = { outcome: ModalOutcome; code: string | null };

type RemovalBody = {
  reason: string;
  confirmWholeTeam: boolean;
  newCaptainUserId?: string;
};

const REMOVE_FORM_ID = "participant-removal-form";
const REASON_FIELD_ID = "participant-removal-reason";
const SCOPE_FIELD_ID = "participant-removal-scope";
const CAPTAIN_FIELD_ID = "participant-removal-new-captain";
const CAPTAIN_ERROR_ID = "participant-removal-new-captain-error";

const MAX_REASON_LENGTH = 1000;
const REASON_INVALID_MESSAGE = "Tulis alasan penghapusan, paling banyak 1000 karakter.";
const CAPTAIN_MISSING_MESSAGE = "Pilih kapten baru dari anggota tim yang tersisa.";
const NEEDS_WHOLE_TEAM_CODE = "team_removal_needs_whole_team";
const NETWORK_MESSAGE = "Tindakan gagal karena gangguan koneksi.";
const REMOVE_FALLBACK = "Peserta gagal dihapus. Muat ulang halaman lalu coba lagi.";
const UNDO_FALLBACK = "Penghapusan gagal dibatalkan. Muat ulang halaman lalu coba lagi.";

const REMOVE_ONE_LABEL = "Hapus peserta";
const REMOVE_WHOLE_TEAM_LABEL = "Hapus seluruh tim";

const SCOPE_OPTIONS = [
  { value: "member", label: "Hanya anggota ini" },
  { value: "team", label: "Seluruh tim" },
];

type RefusalPayload = { error?: { code?: string; message?: string } } | null;

const readRefusal = async (response: Response, fallback: string) => {
  const payload = (await response.json().catch(() => null)) as RefusalPayload;
  return { code: payload?.error?.code ?? null, message: payload?.error?.message ?? fallback };
};

function RemovalForm({
  state,
  onSubmit,
}: {
  state: RemovableState;
  onSubmit: (body: RemovalBody) => Promise<RemovalAnswer>;
}) {
  const runModalTask = useModalTask();
  const setMainActionLabel = useModalMainActionLabel();
  const clearModalFailure = useModalFailureClear();
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState("member");
  const [switchedByRefusal, setSwitchedByRefusal] = useState(false);
  const [newCaptainUserId, setNewCaptainUserId] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);

  const removesWholeTeam = state.isTeamMember && scope === "team";
  const asksForNewCaptain = state.isCaptain && !removesWholeTeam;
  const trimmedReason = reason.trim();
  const reasonIsInvalid = trimmedReason.length === 0 || trimmedReason.length > MAX_REASON_LENGTH;
  const captainIsMissing = asksForNewCaptain && newCaptainUserId === "";
  const showsReasonError = hasTriedToSubmit && reasonIsInvalid;
  const showsCaptainError = hasTriedToSubmit && captainIsMissing;

  useEffect(() => {
    setMainActionLabel(removesWholeTeam ? REMOVE_WHOLE_TEAM_LABEL : REMOVE_ONE_LABEL);
  }, [removesWholeTeam, setMainActionLabel]);

  const chooseScope = (nextScope: string) => {
    setSwitchedByRefusal(false);
    clearModalFailure();
    setScope(nextScope);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (reasonIsInvalid || captainIsMissing) return;

    const body: RemovalBody = { reason: trimmedReason, confirmWholeTeam: removesWholeTeam };
    if (asksForNewCaptain) body.newCaptainUserId = newCaptainUserId;

    void runModalTask(async () => {
      const answer = await onSubmit(body);
      // The host's choice is changed for them and the button waits for a second press.
      if (answer.code === NEEDS_WHOLE_TEAM_CODE) {
        setScope("team");
        setSwitchedByRefusal(true);
      }
      return answer.outcome;
    });
  };

  return (
    <form id={REMOVE_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>
        {state.participantName} dihapus dari kompetisi ini dan diberi tahu beserta alasannya. Orang
        ini tidak dapat mendaftar lagi.
      </p>

      {state.isTeamMember ? (
        <>
          <FormField>
            <FormLabel htmlFor={SCOPE_FIELD_ID} required>
              Yang dihapus
            </FormLabel>
            <SelectField
              id={SCOPE_FIELD_ID}
              label="Yang dihapus"
              required
              options={SCOPE_OPTIONS}
              value={scope}
              onChange={chooseScope}
            />
            <FormHelp>
              {state.teamName === null ? null : (
                <>
                  Tim: <span className="team-name">{state.teamName}</span>.{" "}
                </>
              )}
              Tim ini dibatalkan seluruhnya bila Anda memilih Seluruh tim.
            </FormHelp>
          </FormField>
          {switchedByRefusal && removesWholeTeam ? (
            <Feedback tone="info">
              Tombol di bawah sekarang berbunyi Hapus seluruh tim. Tekan sekali lagi untuk menghapus
              seluruh tim.
            </Feedback>
          ) : null}
        </>
      ) : null}

      {asksForNewCaptain ? (
        <FormField>
          <FormLabel htmlFor={CAPTAIN_FIELD_ID} required>
            Kapten baru
          </FormLabel>
          <SelectField
            id={CAPTAIN_FIELD_ID}
            label="Kapten baru"
            required
            options={state.otherMembers.map((member) => ({
              value: member.userId,
              label: member.name,
            }))}
            value={newCaptainUserId}
            onChange={setNewCaptainUserId}
            aria-invalid={showsCaptainError}
            aria-describedby={showsCaptainError ? CAPTAIN_ERROR_ID : undefined}
          />
          {showsCaptainError ? (
            <FormError id={CAPTAIN_ERROR_ID}>{CAPTAIN_MISSING_MESSAGE}</FormError>
          ) : null}
        </FormField>
      ) : null}

      <FormField>
        <FormLabel htmlFor={REASON_FIELD_ID} required>
          Alasan
        </FormLabel>
        <FormHelp>Alasan ini dikirim kepada peserta apa adanya dan dicatat di log.</FormHelp>
        <FormTextareaWithLimit
          id={REASON_FIELD_ID}
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          rows={4}
          error={showsReasonError ? REASON_INVALID_MESSAGE : undefined}
          required
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
  );
}

type RemovalTargetProps = Pick<PanelProps, "institutionSlug" | "competitionId" | "registrationId">;

// The two dialogs and the two requests behind them, shared by the participant page and the unmet
// documents list.
function useParticipantRemovalDialogs({
  institutionSlug,
  competitionId,
  registrationId,
}: RemovalTargetProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();

  const endpoint = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/removal`;

  const sendRemoval = async (body: RemovalBody): Promise<RemovalAnswer> => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response, REMOVE_FALLBACK);
        return { outcome: { ok: false, message: refusal.message }, code: refusal.code };
      }
      addToast({ type: "success", message: "Peserta dihapus." });
      router.refresh();
      return { outcome: { ok: true }, code: null };
    } catch {
      return { outcome: { ok: false, message: NETWORK_MESSAGE }, code: null };
    }
  };

  const sendUndo = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`${endpoint}/undo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: "{}",
      });
      if (!response.ok) {
        const refusal = await readRefusal(response, UNDO_FALLBACK);
        return { ok: false, message: refusal.message };
      }
      addToast({ type: "success", message: "Penghapusan dibatalkan." });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_MESSAGE };
    }
  };

  const openRemoval = (removable: RemovableState) => {
    openModal({
      title: "Hapus peserta",
      wide: true,
      formId: REMOVE_FORM_ID,
      body: <RemovalForm state={removable} onSubmit={sendRemoval} />,
      actions: [{ label: "Batal" }, { label: REMOVE_ONE_LABEL, variant: "primary" }],
    });
  };

  const openUndo = () => {
    openModal({
      title: "Batalkan penghapusan?",
      body: "Peserta kembali ke kompetisi ini dan diberi tahu. Seluruh tim kembali bila tim ikut dihapus.",
      alert: true,
      actions: [
        { label: "Batal" },
        { label: "Batalkan penghapusan", variant: "primary", onClick: sendUndo },
      ],
    });
  };

  return { openRemoval, openUndo };
}

/** The "Hapus" action of one row in the unmet documents list. */
export function RemoveParticipantButton({
  state,
  ...target
}: RemovalTargetProps & { state: RemovableState }) {
  const { openRemoval } = useParticipantRemovalDialogs(target);

  return (
    <Button
      variant="link"
      className="danger-link"
      aria-label={`Hapus peserta ${state.participantName}`}
      onClick={() => openRemoval(state)}
    >
      Hapus
    </Button>
  );
}

/**
 * The host's removal of one participant, on that participant's page: the action while a removal is
 * allowed, and the reason with the undo while one stands. The server decides every refusal. This
 * only offers what it would accept.
 */
export function ParticipantRemovalPanel({ state, ...target }: PanelProps) {
  const { openRemoval, openUndo } = useParticipantRemovalDialogs(target);

  if (state.kind === "removed") {
    return (
      <section className="page-card" aria-labelledby="participant-removal-heading">
        <div className="page-card-head">
          <h2 id="participant-removal-heading">Dihapus oleh penyelenggara</h2>
        </div>
        <Feedback tone="warning">
          <span className="data-text">
            <LocalDate value={state.removedAt} format="longDateTime" />
          </span>
          {". Alasan: "}
          {state.reason}
        </Feedback>
        {state.canUndo ? (
          <div className="card-actions">
            <Button variant="outline" onClick={openUndo}>
              Batalkan penghapusan
            </Button>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className="page-card" aria-labelledby="participant-removal-heading">
      <div className="page-card-head">
        <h2 id="participant-removal-heading">Hapus peserta</h2>
      </div>
      <p className="muted-copy">
        Peserta diberi tahu beserta alasan Anda dan tidak dapat mendaftar lagi. Anda dapat
        membatalkan penghapusan dalam 24 jam, selama pendaftaran belum ditutup.
      </p>
      <div className="card-actions">
        <Button variant="outline" onClick={() => openRemoval(state)}>
          Hapus peserta
        </Button>
      </div>
    </section>
  );
}
