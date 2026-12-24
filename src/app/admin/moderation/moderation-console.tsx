"use client";

import {
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Card,
  Feedback,
  FormField,
  FormInput,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  SearchSuggest,
  Tabs,
  useFetchedSuggestions,
  type SearchSuggestion,
} from "@/components/ui";
import {
  useModal,
  useModalMainActionDisabled,
  useModalTask,
  useToast,
  type ModalOutcome,
} from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { CompetitionRemovalLog } from "@/components/admin/competition-removal-log";
import { QueueCard } from "@/components/admin/queue-card";
import { getAppRoleLabel } from "@/lib/access/role-labels";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { INSTITUTION_VERIFICATION_STATUS_LABELS } from "@/lib/institutions/verification-status-labels";
import { formatDisplayToken } from "@/lib/text/capitalize";
import type { InstitutionVerificationStatus } from "@/server/db/schema";
import { moderationTabIdOf, type ModerationTabId } from "./moderation-tabs";

type UserResult = {
  id: string;
  email: string;
  name: string | null;
  username: string;
  appRole: string;
  status: string;
  recruiterVerificationTier: string;
  candidateVerifiedAt: string | null;
  recruiterVerifiedAt: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  createdAt: string;
};

type CompetitionResult = {
  id: string;
  title: string;
  slug: string;
  institutionSlug: string;
  institutionName: string;
};

type InstitutionResult = {
  id: string;
  name: string;
  slug: string;
  verificationStatus: string;
  verifiedAt: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  createdAt: string;
};

type NoteItem = {
  id: string;
  note: string;
  createdById: string;
  createdByName: string | null;
  createdAt: string;
};

// Refusals an operator action surfaces as plain Indonesian rather than as a code. Duplicated from
// `src/server/accounts/deactivated-account.ts`, the de-identification service and the moderation
// service rather than imported: those modules pull in the database client, and this is a client
// component.
const OPERATOR_ACTION_ERROR_COPY: Partial<Record<string, string>> = {
  account_deactivated: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
  institution_has_no_owner:
    "Institusi ini tidak memiliki pemilik aktif, sehingga tidak dapat dipulihkan.",
  user_not_found: "Tidak ada pengguna dengan email itu.",
  note_required: "Catatan wajib diisi.",
  note_not_found: "Catatan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  invalid_note_target: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  tier_invalid_payload: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  tier_invalid_target: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  tier_account_not_found: "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  tier_target_not_recruiter_verified:
    "Akun ini belum terverifikasi sebagai rekruter, jadi tingkatnya tidak dapat dinaikkan.",
  host_trust_reason_required: "Alasan wajib diisi, maksimal 1000 karakter.",
  host_trust_account_not_found: "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  host_trust_not_trusted:
    "Akun ini sudah tidak tepercaya. Muat ulang halaman untuk melihat status terbaru.",
  email_required: "Masukkan email pengguna terlebih dahulu.",
  reason_required: "Alasan wajib diisi.",
  cannot_suspend_platform_ops: "Akun tim internal Lombakita tidak dapat ditangguhkan.",
  user_already_suspended:
    "Pengguna ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
  user_not_suspended:
    "Pengguna ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
  slug_required: "Masukkan nama institusi terlebih dahulu.",
  institution_not_found: "Tidak ada institusi yang cocok dengan pencarian itu.",
  competition_slugs_required: "Masukkan slug institusi dan slug lomba.",
  competition_not_found: "Tidak ada lomba dengan slug itu.",
  institution_already_suspended:
    "Institusi ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
  institution_not_suspended:
    "Institusi ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  operator_actor_is_target: "Anda tidak dapat melakukan tindakan ini pada akun Anda sendiri.",
  operator_actor_conflicted:
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
};

const NOTE_SAVE_FALLBACK = "Catatan gagal disimpan. Coba lagi.";
const NOTES_LOAD_FALLBACK = "Catatan gagal dimuat. Coba lagi.";
const NOTE_ADD_FALLBACK = "Catatan gagal ditambahkan. Coba lagi.";
const RECRUITER_TIER_FALLBACK = "Tingkat rekruter gagal dinaikkan. Coba lagi.";
const HOST_TRUST_REMOVAL_FALLBACK = "Status tepercaya gagal dicabut. Coba lagi.";
const DEIDENTIFY_FALLBACK = "Data akun gagal dihapus. Muat ulang halaman lalu periksa statusnya.";
const USER_LOOKUP_FALLBACK = "Pencarian pengguna gagal. Coba lagi.";
const INSTITUTION_LOOKUP_FALLBACK = "Pencarian institusi gagal. Coba lagi.";
const COMPETITION_LOOKUP_FALLBACK = "Pencarian lomba gagal. Coba lagi.";

const USER_ACTION_FALLBACK: Record<"suspend" | "unsuspend", string> = {
  suspend: "Pengguna gagal ditangguhkan. Coba lagi.",
  unsuspend: "Penangguhan gagal dicabut. Coba lagi.",
};

const INSTITUTION_ACTION_FALLBACK: Record<"suspend" | "reinstate", string> = {
  suspend: "Institusi gagal ditangguhkan. Coba lagi.",
  reinstate: "Institusi gagal dipulihkan. Coba lagi.",
};

async function readError(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  const code = typeof data?.error?.code === "string" ? data.error.code : null;
  return errorMessageFor(code, OPERATOR_ACTION_ERROR_COPY, fallback);
}

function NoteRow({ note, onSaved }: { note: NoteItem; onSaved: () => void }) {
  const { addToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(note.note);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/platform-ops/notes/${encodeURIComponent(note.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note: editText }),
      });
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, NOTE_SAVE_FALLBACK) });
        return;
      }
      setEditing(false);
      onSaved();
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan saat menyimpan." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="moderation-note-row">
      {editing ? (
        <div className="moderation-note-edit">
          <FormInput
            aria-label="Edit catatan"
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
          />
          <Button variant="outline" loading={busy} onClick={() => void save()}>
            Simpan
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setEditing(false);
              setEditText(note.note);
            }}
          >
            Batal
          </Button>
        </div>
      ) : (
        <div className="moderation-note-content">
          <span>{note.note}</span>
          <span className="record-meta data-text">
            — {note.createdByName ?? note.createdById} ·{" "}
            <LocalDate value={note.createdAt} format="numericDateTime" />
          </span>
          <IconButton
            icon="edit"
            variant="outline"
            label="Edit catatan ini"
            onClick={() => setEditing(true)}
          />
        </div>
      )}
    </li>
  );
}

// The recruiter tier the elevation control targets. Duplicated from the service rather than
// imported: `src/server/recruiter-tier/recruiter-tier-service.ts` pulls in the database client, and
// this is a client component.
const ELEVATION_TARGET_TIER = "elevated";

// Every refusal of the de-identification action that has one fixed sentence. The codes absent from
// this map are the ones that count or name the institutions, teams or competitions still standing in
// the way: only the server knows those, and its message already has them substituted, so it is shown
// as it arrives.
const DEIDENTIFY_ERROR_COPY: Partial<Record<string, string>> = {
  deidentify_invalid_payload: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  deidentify_reason_required: "Alasan wajib diisi.",
  deidentify_reason_too_long: "Alasan terlalu panjang (maksimal 500 karakter).",
  deidentify_account_not_found: "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  deidentify_commit_failed:
    "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  deidentify_confirmation_mismatch: "Nama pengguna konfirmasi tidak cocok.",
  deidentify_already_done: "Data akun ini sudah dihapus sebelumnya.",
  deidentify_target_is_operator: "Akun operator tidak dapat dihapus lewat tindakan ini.",
  operator_actor_is_target: "Anda tidak dapat menghapus akun Anda sendiri.",
  deidentify_storage_unavailable: "Penyimpanan berkas tidak tersedia. Coba lagi nanti.",
  deidentify_storage_failed: "Sebagian berkas gagal dihapus. Jalankan lagi untuk menyelesaikan.",
  deidentify_rehearsal_failed:
    "Penghapusan tidak dapat diproses. Tidak ada data yang diubah. Laporkan ke tim teknis.",
  deidentify_retry: "Sedang ada perubahan lain pada akun atau institusi ini. Coba lagi.",
};

const DEIDENTIFY_SERVER_MESSAGE_CODES = [
  "deidentify_last_owner",
  "deidentify_team_captain",
  "deidentify_sole_institution_has_transfer_awaiting_review",
  "deidentify_sole_institution_has_open_payment",
  "deidentify_sole_institution_has_open_invitation",
  "deidentify_institution_named_after_username",
];

async function readDeidentifyError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    const code = typeof data?.error?.code === "string" ? data.error.code : "";
    const message = typeof data?.error?.message === "string" ? data.error.message : "";

    if (DEIDENTIFY_SERVER_MESSAGE_CODES.includes(code)) {
      return message;
    }

    return errorMessageFor(code, DEIDENTIFY_ERROR_COPY, DEIDENTIFY_FALLBACK);
  } catch {
    return DEIDENTIFY_FALLBACK;
  }
}

function RecruiterTierAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();

  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const elevate = async (): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/recruiter-tier`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tier: ELEVATION_TARGET_TIER }),
      });
      if (!res.ok) {
        return { ok: false, message: await readError(res, RECRUITER_TIER_FALLBACK) };
      }
      const data = await res.json();
      addToast({
        type: "success",
        message:
          data?.changed === false
            ? "Akun ini sudah di tingkat penuh."
            : "Tingkat rekruter dinaikkan.",
      });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: "Kesalahan jaringan." };
    }
  };

  return (
    <Button
      onClick={() =>
        openModal({
          title: "Naikkan tingkat rekruter?",
          body: "Akun ini akan dapat membuat institusi dan menerbitkan lomba.",
          actions: [{ label: "Batal" }, { label: "Naikkan", variant: "primary", onClick: elevate }],
        })
      }
    >
      Naikkan ke tingkat penuh
    </Button>
  );
}

// The service caps a removal reason at 1000 characters.
const HOST_TRUST_REASON_MAX_LENGTH = 1000;

const HOST_TRUST_REMOVAL_FORM_ID = "host-trust-removal-form";

// The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
function HostTrustRemovalForm({
  onSubmit,
}: {
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={HOST_TRUST_REMOVAL_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>
        Lomba yang sudah tayang tetap tayang. Lomba berikutnya dari akun ini diperiksa staf sebelum
        tayang.
      </p>
      <FormField>
        <FormLabel htmlFor="host-trust-removal-reason" required>
          Alasan
        </FormLabel>
        <FormTextareaWithLimit
          id="host-trust-removal-reason"
          value={reason}
          maxLength={HOST_TRUST_REASON_MAX_LENGTH}
          rows={3}
          aria-describedby="host-trust-removal-reason-help"
          error={showsReasonError ? OPERATOR_ACTION_ERROR_COPY.reason_required : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="form-help" id="host-trust-removal-reason-help">
          Penyelenggara membaca alasan ini di kotak masuk dan email mereka.
        </p>
      </FormField>
    </form>
  );
}

function HostTrustRemovalAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();

  // The reason pop-up shows the waiting and the failure, so this reports an outcome.
  const removeTrust = async (reason: string): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/host-trust-removal`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        return { ok: false, message: await readError(res, HOST_TRUST_REMOVAL_FALLBACK) };
      }
      addToast({ type: "success", message: "Status tepercaya dicabut." });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: "Kesalahan jaringan." };
    }
  };

  return (
    <Button
      variant="outline"
      tone="danger"
      onClick={() =>
        openModal({
          title: `Cabut status tepercaya @${account.username}?`,
          wide: true,
          alert: true,
          formId: HOST_TRUST_REMOVAL_FORM_ID,
          body: <HostTrustRemovalForm onSubmit={removeTrust} />,
          actions: [{ label: "Batal" }, { label: "Cabut", variant: "primary", tone: "danger" }],
        })
      }
      aria-label="Cabut status tepercaya"
    >
      Cabut
    </Button>
  );
}

const DEIDENTIFY_FORM_ID = "deidentify-form";

// The pop-up footer submits this form, and the pop-up shows the waiting and the failure.
function DeidentifyForm({
  account,
  onSubmit,
}: {
  account: UserResult;
  onSubmit: (confirmUsername: string, reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const setMainActionDisabled = useModalMainActionDisabled();
  const [confirmUsername, setConfirmUsername] = useState("");
  const [reason, setReason] = useState("");
  const isConfirmed = confirmUsername === account.username;

  useEffect(() => {
    setMainActionDisabled(!isConfirmed);
  }, [isConfirmed, setMainActionDisabled]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isConfirmed) return;
    void runModalTask(() => onSubmit(confirmUsername, reason));
  };

  return (
    <form id={DEIDENTIFY_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p className="queue-card-meta">{`${account.email} · ${getAppRoleLabel(account.appRole)}`}</p>
      <Feedback tone="warning">
        {`Akun @${account.username} akan dihapus. Nama, email, profil, dan berkas akun ini akan dihapus permanen, dan akun tidak dapat masuk lagi. Catatan pendaftaran, hasil lomba, keuangan, dan audit tetap disimpan tanpa data pribadi. Tindakan ini tidak dapat dibatalkan.`}
      </Feedback>
      <FormField>
        <FormLabel htmlFor="deidentify-confirm-username" required>
          Ketik nama pengguna akun untuk konfirmasi: <strong>{account.username}</strong>
        </FormLabel>
        <FormInput
          id="deidentify-confirm-username"
          value={confirmUsername}
          autoComplete="off"
          onChange={(e) => setConfirmUsername(e.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor="deidentify-reason" required>
          Alasan
        </FormLabel>
        <FormInput
          id="deidentify-reason"
          value={reason}
          autoComplete="off"
          maxLength={500}
          placeholder="contoh: permintaan melalui email tanggal 28 September 2026"
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </form>
  );
}

function DeidentifyAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();

  const deidentify = async (confirmUsername: string, reason: string): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/deidentify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmUsername, reason }),
      });
      if (!res.ok) {
        return { ok: false, message: await readDeidentifyError(res) };
      }
      const data = await res.json();
      addToast({
        type: "success",
        message: `Data akun dihapus. ${data?.objectsDeleted ?? 0} berkas dihapus.`,
      });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: "Kesalahan jaringan." };
    }
  };

  return (
    <Button
      variant="outline"
      tone="danger"
      aria-label="Hapus data akun"
      onClick={() =>
        openModal({
          title: `Hapus data akun ${account.name ?? `@${account.username}`}?`,
          wide: true,
          alert: true,
          formId: DEIDENTIFY_FORM_ID,
          body: <DeidentifyForm account={account} onSubmit={deidentify} />,
          actions: [
            { label: "Batal" },
            { label: "Hapus data akun", variant: "primary", tone: "danger" },
          ],
        })
      }
    >
      Hapus
    </Button>
  );
}

function NotesPanel({
  target,
}: {
  target: { targetUserId?: string; targetInstitutionId?: string };
}) {
  const { addToast } = useToast();
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [noteInput, setNoteInput] = useState("");
  const [busy, setBusy] = useState(false);

  const query = target.targetUserId
    ? `targetUserId=${encodeURIComponent(target.targetUserId)}`
    : `targetInstitutionId=${encodeURIComponent(target.targetInstitutionId ?? "")}`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/platform-ops/notes?${query}`);
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, NOTES_LOAD_FALLBACK) });
        return;
      }
      const data = await res.json();
      setNotes(data.notes ?? []);
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan saat memuat catatan." });
    }
  }, [query, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const addNote = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/platform-ops/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...target, note: noteInput }),
      });
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, NOTE_ADD_FALLBACK) });
        return;
      }
      setNoteInput("");
      await load();
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan saat menambah catatan." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="moderation-column" aria-labelledby={`${query}-notes-heading`}>
      <h3 id={`${query}-notes-heading`} className="moderation-column-heading">
        Catatan internal
      </h3>
      <div className="moderation-inline-form">
        <FormInput
          placeholder="Tambah catatan…"
          aria-label="Tambah catatan internal"
          value={noteInput}
          onChange={(e) => setNoteInput(e.target.value)}
        />
        <Button variant="outline" loading={busy} onClick={() => void addNote()}>
          Simpan
        </Button>
      </div>
      {notes.length === 0 ? (
        <p className="record-meta">Belum ada catatan.</p>
      ) : (
        <ul className="moderation-note-list">
          {notes.map((n) => (
            <NoteRow key={n.id} note={n} onSaved={() => void load()} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ActionForm({
  buttonLabel,
  placeholder,
  onSubmit,
}: {
  buttonLabel: string;
  placeholder: string;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="moderation-inline-form">
      <FormInput
        placeholder={placeholder}
        aria-label={`Alasan ${buttonLabel}`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button
        variant={buttonLabel === "Tangguhkan" ? "outline" : "primary"}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onSubmit(reason);
          } finally {
            setBusy(false);
          }
        }}
      >
        {buttonLabel}
      </Button>
    </div>
  );
}

// One control of the status column below the suspension form: a title, an optional line and a
// button at the right.
function SettingRow({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action: ReactNode;
}) {
  return (
    <div className="moderation-setting-row">
      <div className="moderation-setting-text">
        <p className="moderation-setting-title">{title}</p>
        {description ? <p className="record-meta">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

// The pill shows in two places, and the stylesheet hides one per width: beside the header on a
// desktop, in the meta row under the email or slug on a phone. A screen reader reads it once.
function SuspensionStatusPill({
  suspendedAt,
  place,
}: {
  suspendedAt: string | null;
  place: "header-aside" | "meta-row";
}) {
  const placeClassName = `moderation-status-${place}`;
  if (suspendedAt) {
    return (
      <span className={`status-badge ${placeClassName}`} data-status="closing">
        Ditangguhkan
      </span>
    );
  }
  return (
    <span className={`status-badge ${placeClassName}`} data-status="open">
      Aktif
    </span>
  );
}

function SuspensionReasonLine({
  suspendedAt,
  reason,
}: {
  suspendedAt: string | null;
  reason: string | null;
}) {
  if (!suspendedAt) return null;
  return <p className="record-meta">{`Alasan penangguhan: ${reason ?? "tanpa alasan"}`}</p>;
}

const isOpsAccount = (account: UserResult): boolean =>
  account.appRole === "platform_ops" || account.appRole === "finance_ops";

const isTrustedHost = (account: UserResult): boolean =>
  account.recruiterVerificationTier === ELEVATION_TARGET_TIER;

function UserMeta({ account }: { account: UserResult }) {
  return (
    <span className="moderation-meta">
      <span>{account.email}</span>
      <span className="status-badge">{getAppRoleLabel(account.appRole)}</span>
      {isTrustedHost(account) && account.status !== "deactivated" ? (
        <span className="status-badge" data-status="verified">
          <Icon name="check" size="sm" aria-hidden="true" />
          <span className="sr-only">Tepercaya</span>
        </span>
      ) : null}
      <SuspensionStatusPill suspendedAt={account.suspendedAt} place="meta-row" />
    </span>
  );
}

type SearchState<Result> = {
  result: Result | null;
  searching: boolean;
  lookup: () => Promise<void>;
  clear: () => void;
};

type UserSearchState = Omit<SearchState<UserResult>, "lookup"> & {
  lookup: (email: string) => Promise<void>;
};

function useUserLookup(): UserSearchState {
  const { addToast } = useToast();
  const [result, setResult] = useState<UserResult | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (result && isOpsAccount(result)) {
      addToast({
        type: "error",
        message: `Akun ops internal (${getAppRoleLabel(result.appRole)}) tidak dapat ditangguhkan.`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const lookup = async (email: string) => {
    setResult(null);
    setSearching(true);
    try {
      const res = await fetch(`/api/platform-ops/users/lookup?email=${encodeURIComponent(email)}`);
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, USER_LOOKUP_FALLBACK) });
        return;
      }
      const data = await res.json();
      setResult(data.user);
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan." });
    } finally {
      setSearching(false);
    }
  };

  return { result, searching, lookup, clear: () => setResult(null) };
}

function useInstitutionLookup(slug: string): SearchState<InstitutionResult> {
  const { addToast } = useToast();
  const [result, setResult] = useState<InstitutionResult | null>(null);
  const [searching, setSearching] = useState(false);

  const lookup = async () => {
    setResult(null);
    setSearching(true);
    try {
      const res = await fetch(
        `/api/platform-ops/institutions/lookup?slug=${encodeURIComponent(slug)}`,
      );
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, INSTITUTION_LOOKUP_FALLBACK) });
        return;
      }
      const data = await res.json();
      setResult(data.institution);
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan." });
    } finally {
      setSearching(false);
    }
  };

  return { result, searching, lookup, clear: () => setResult(null) };
}

function useCompetitionLookup(
  institutionSlug: string,
  competitionSlug: string,
): SearchState<CompetitionResult> {
  const { addToast } = useToast();
  const [result, setResult] = useState<CompetitionResult | null>(null);
  const [searching, setSearching] = useState(false);

  const lookup = async () => {
    setResult(null);
    setSearching(true);
    try {
      const res = await fetch(
        `/api/platform-ops/competitions/lookup?institution=${encodeURIComponent(institutionSlug)}&competition=${encodeURIComponent(competitionSlug)}`,
      );
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, COMPETITION_LOOKUP_FALLBACK) });
        return;
      }
      const data = await res.json();
      setResult(data.competition);
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan." });
    } finally {
      setSearching(false);
    }
  };

  return { result, searching, lookup, clear: () => setResult(null) };
}

// A search field with the magnifier inside it, at the start.
function SearchInput(props: ComponentProps<typeof FormInput>) {
  return (
    <span className="moderation-search-input">
      <Icon name="search" className="moderation-search-icon" aria-hidden="true" />
      <FormInput {...props} />
    </span>
  );
}

function SearchButton({ searching }: { searching: boolean }) {
  return (
    <Button type="submit" loading={searching}>
      Cari
    </Button>
  );
}

// A search card is a form, so Enter in any of its fields runs the search as Cari does.
function SearchForm({ onSearch, children }: { onSearch: () => void; children: ReactNode }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch();
  };
  return (
    <form role="search" noValidate className="moderation-search-form" onSubmit={submit}>
      {children}
    </form>
  );
}

const USER_SUGGESTION_MIN_LETTERS = 3;
const USER_SUGGESTION_MAX_COUNT = 10;
const USER_SUGGESTION_OPTIONS = { minLetters: USER_SUGGESTION_MIN_LETTERS, waitMs: 250 };

const userSuggestionsUrlFor = (query: string): string =>
  `/api/platform-ops/users/suggestions?${new URLSearchParams({ q: query })}`;

const userSuggestionsOf = (body: unknown): SearchSuggestion[] =>
  (
    body as { suggestions: { email: string; name: string | null; username: string }[] }
  ).suggestions.map(({ email, name, username }) => ({
    id: email,
    kind: "Akun",
    label: email,
    detail: name ? `${name} · ${username}` : username,
  }));

function UserSearchForm({
  email,
  onEmailChange,
  search,
}: {
  email: string;
  onEmailChange: (email: string) => void;
  search: UserSearchState;
}) {
  const { suggestions, isLoading } = useFetchedSuggestions(
    email,
    userSuggestionsUrlFor,
    userSuggestionsOf,
    USER_SUGGESTION_OPTIONS,
  );

  return (
    <SearchSuggest
      label="Email atau username"
      placeholder="nama@email.com atau username"
      value={email}
      onValueChange={onEmailChange}
      suggestions={suggestions}
      suggestionsLoading={isLoading}
      minLetters={USER_SUGGESTION_MIN_LETTERS}
      maxSuggestions={USER_SUGGESTION_MAX_COUNT}
      searching={search.searching}
      onSearch={(text) => void search.lookup(text)}
      onPick={(suggestion) => {
        onEmailChange(suggestion.id);
        void search.lookup(suggestion.id);
      }}
      onClear={() => onEmailChange("")}
    />
  );
}

function InstitutionSearchForm({
  slug,
  onSlugChange,
  search,
}: {
  slug: string;
  onSlugChange: (slug: string) => void;
  search: SearchState<InstitutionResult>;
}) {
  return (
    <SearchForm onSearch={() => void search.lookup()}>
      <FormLabel htmlFor="institution-lookup-slug" required>
        Slug / Nama
      </FormLabel>
      <div className="moderation-search-row">
        <SearchInput
          id="institution-lookup-slug"
          value={slug}
          onChange={(e) => onSlugChange(e.target.value)}
          placeholder="nama-institusi atau Nama Institusi"
          aria-label="Cari institusi berdasarkan slug atau nama"
        />
        <SearchButton searching={search.searching} />
      </div>
    </SearchForm>
  );
}

function CompetitionSearchForm({
  institutionSlug,
  competitionSlug,
  onInstitutionSlugChange,
  onCompetitionSlugChange,
  search,
}: {
  institutionSlug: string;
  competitionSlug: string;
  onInstitutionSlugChange: (slug: string) => void;
  onCompetitionSlugChange: (slug: string) => void;
  search: SearchState<CompetitionResult>;
}) {
  return (
    <SearchForm onSearch={() => void search.lookup()}>
      <div className="moderation-search-row">
        <FormField>
          <FormLabel htmlFor="competition-lookup-institution" required>
            Slug institusi
          </FormLabel>
          <SearchInput
            id="competition-lookup-institution"
            value={institutionSlug}
            onChange={(e) => onInstitutionSlugChange(e.target.value)}
            placeholder="nama-institusi"
            aria-label="Cari lomba berdasarkan slug institusi"
          />
        </FormField>
        <FormField>
          <FormLabel htmlFor="competition-lookup-slug" required>
            Slug lomba
          </FormLabel>
          <SearchInput
            id="competition-lookup-slug"
            value={competitionSlug}
            onChange={(e) => onCompetitionSlugChange(e.target.value)}
            placeholder="nama-kompetisi"
            aria-label="Cari lomba berdasarkan slug lomba"
          />
        </FormField>
        <SearchButton searching={search.searching} />
      </div>
    </SearchForm>
  );
}

function UserStatusColumn({
  account,
  onSuspensionAction,
}: {
  account: UserResult;
  onSuspensionAction: (action: "suspend" | "unsuspend", reason: string) => Promise<void>;
}) {
  const isActiveAccount = account.status !== "deactivated";
  const showsSuspension = !isOpsAccount(account) && isActiveAccount;

  return (
    <section className="moderation-column" aria-labelledby="user-status-heading">
      <h3 id="user-status-heading" className="moderation-column-heading">
        Status akun
      </h3>
      <SuspensionReasonLine suspendedAt={account.suspendedAt} reason={account.suspensionReason} />
      {showsSuspension ? (
        account.suspendedAt ? (
          <ActionForm
            buttonLabel="Cabut penangguhan"
            placeholder="Alasan…"
            onSubmit={(reason) => onSuspensionAction("unsuspend", reason)}
          />
        ) : (
          <ActionForm
            buttonLabel="Tangguhkan"
            placeholder="Alasan penangguhan…"
            onSubmit={(reason) => onSuspensionAction("suspend", reason)}
          />
        )
      ) : null}
    </section>
  );
}

// The recruiter tier and the trusted-host setting are actions of their own, so they sit across the
// whole card under the two columns, each row behind its own line, apart from the suspension form.
function UserSettingRows({ account, onChanged }: { account: UserResult; onChanged: () => void }) {
  const isActiveAccount = account.status !== "deactivated";
  const showsTierElevation =
    account.recruiterVerifiedAt !== null && !isTrustedHost(account) && isActiveAccount;
  const showsTrustRemoval = isTrustedHost(account) && isActiveAccount;
  if (!showsTierElevation && !showsTrustRemoval) return null;

  return (
    <div className="moderation-setting-rows">
      {showsTierElevation ? (
        <SettingRow
          title="Tingkat rekruter"
          action={<RecruiterTierAction account={account} onDone={onChanged} />}
        />
      ) : null}
      {showsTrustRemoval ? (
        <SettingRow
          title="Status tepercaya"
          description="Akun ini penyelenggara tepercaya."
          action={<HostTrustRemovalAction account={account} onDone={onChanged} />}
        />
      ) : null}
    </div>
  );
}

function UserResultCard({
  account,
  onLookupAgain,
  onDeleted,
}: {
  account: UserResult;
  onLookupAgain: () => Promise<void>;
  onDeleted: () => void;
}) {
  const { addToast } = useToast();

  const runAction = async (action: "suspend" | "unsuspend", reason: string) => {
    try {
      const res = await fetch(`/api/platform-ops/users/${account.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        addToast({ type: "error", message: await readError(res, USER_ACTION_FALLBACK[action]) });
        return;
      }
      addToast({
        type: "success",
        message: action === "suspend" ? "Pengguna ditangguhkan." : "Penangguhan dicabut.",
      });
      await onLookupAgain();
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan." });
    }
  };

  const canDelete = !isOpsAccount(account) && account.status !== "deactivated";

  return (
    <QueueCard
      as="section"
      title={account.name ?? "(tanpa nama)"}
      meta={<UserMeta account={account} />}
      headerAside={<SuspensionStatusPill suspendedAt={account.suspendedAt} place="header-aside" />}
      main={
        <>
          <div className="moderation-columns">
            <UserStatusColumn account={account} onSuspensionAction={runAction} />
            <NotesPanel target={{ targetUserId: account.id }} />
          </div>
          <UserSettingRows account={account} onChanged={() => void onLookupAgain()} />
        </>
      }
      status={
        canDelete ? (
          <div className="moderation-setting-text moderation-danger-row">
            <p className="moderation-setting-title">Hapus data akun</p>
            <p className="record-meta">Perlu konfirmasi nama pengguna dan alasan permintaan.</p>
          </div>
        ) : null
      }
      // Not re-looked-up afterwards: the account's address is now the tombstone, so the email in
      // the search box resolves to nothing. The card closes instead of reporting a not-found for
      // the account that was just deleted.
      actions={canDelete ? <DeidentifyAction account={account} onDone={onDeleted} /> : null}
    />
  );
}

const verificationLabelOf = (institution: InstitutionResult): string =>
  INSTITUTION_VERIFICATION_STATUS_LABELS[
    institution.verificationStatus as InstitutionVerificationStatus
  ] ?? formatDisplayToken(institution.verificationStatus);

function InstitutionResultCard({
  institution,
  onLookupAgain,
}: {
  institution: InstitutionResult;
  onLookupAgain: () => Promise<void>;
}) {
  const { addToast } = useToast();

  const runAction = async (action: "suspend" | "reinstate", reason: string) => {
    try {
      const res = await fetch(`/api/platform-ops/institutions/${institution.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const message = await readError(res, INSTITUTION_ACTION_FALLBACK[action]);
        addToast({ type: "error", message });
        return;
      }
      addToast({
        type: "success",
        message: action === "suspend" ? "Institusi ditangguhkan." : "Institusi dipulihkan.",
      });
      await onLookupAgain();
    } catch {
      addToast({ type: "error", message: "Kesalahan jaringan." });
    }
  };

  return (
    <QueueCard
      as="section"
      title={institution.name}
      meta={
        <span className="moderation-meta">
          <span>{institution.slug}</span>
          <span className="status-badge">{verificationLabelOf(institution)}</span>
          <SuspensionStatusPill suspendedAt={institution.suspendedAt} place="meta-row" />
        </span>
      }
      titleNote={`Pemilik: ${institution.ownerName ?? "—"} (${institution.ownerEmail ?? "—"})`}
      headerAside={
        <SuspensionStatusPill suspendedAt={institution.suspendedAt} place="header-aside" />
      }
      main={
        <div className="moderation-columns">
          <section className="moderation-column" aria-labelledby="institution-status-heading">
            <h3 id="institution-status-heading" className="moderation-column-heading">
              Status operasional
            </h3>
            <SuspensionReasonLine
              suspendedAt={institution.suspendedAt}
              reason={institution.suspensionReason}
            />
            {institution.suspendedAt ? (
              <ActionForm
                buttonLabel="Pulihkan"
                placeholder="Alasan…"
                onSubmit={(reason) => runAction("reinstate", reason)}
              />
            ) : (
              <ActionForm
                buttonLabel="Tangguhkan"
                placeholder="Alasan penangguhan…"
                onSubmit={(reason) => runAction("suspend", reason)}
              />
            )}
          </section>
          <NotesPanel target={{ targetInstitutionId: institution.id }} />
        </div>
      }
    />
  );
}

function CompetitionResultCard({ competition }: { competition: CompetitionResult }) {
  return (
    <QueueCard
      as="section"
      title={competition.title}
      meta={competition.institutionName}
      main={
        <section className="moderation-column" aria-labelledby="competition-removal-heading">
          <h3 id="competition-removal-heading" className="moderation-column-heading">
            Penghapusan peserta
          </h3>
          <CompetitionRemovalLog key={competition.id} competitionId={competition.id} />
        </section>
      }
    />
  );
}

// The open tab is kept in the address as ?cari=.
const MODERATION_TAB_QUERY_KEY = "cari";

export function ModerationConsole({
  initialEmail,
  initialInstitutionSlug,
  initialTabId = "pengguna",
}: {
  initialEmail?: string;
  initialInstitutionSlug?: string;
  initialTabId?: ModerationTabId;
}) {
  const [tabId, setTabId] = useState<ModerationTabId>(initialTabId);

  const [email, setEmail] = useState(initialEmail ?? "");
  const [institutionQuery, setInstitutionQuery] = useState(initialInstitutionSlug ?? "");
  const [institutionSlug, setInstitutionSlug] = useState("");
  const [competitionSlug, setCompetitionSlug] = useState("");

  const userSearch = useUserLookup();
  const institutionSearch = useInstitutionLookup(institutionQuery);
  const competitionSearch = useCompetitionLookup(institutionSlug, competitionSlug);

  // `?email=` is the deep-link the design gallery's moderation-user entry uses; it is
  // the only way that entry can render the looked-up panel.
  useEffect(() => {
    if (initialEmail) void userSearch.lookup(initialEmail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `?slug=` is how the staff directory of institutions opens this page on one institution.
  useEffect(() => {
    if (initialInstitutionSlug) void institutionSearch.lookup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs = [
    {
      id: "pengguna",
      label: "Pengguna",
      panel: <UserSearchForm email={email} onEmailChange={setEmail} search={userSearch} />,
    },
    {
      id: "institusi",
      label: "Institusi",
      panel: (
        <InstitutionSearchForm
          slug={institutionQuery}
          onSlugChange={setInstitutionQuery}
          search={institutionSearch}
        />
      ),
    },
    {
      id: "kompetisi",
      label: "Lomba",
      panel: (
        <CompetitionSearchForm
          institutionSlug={institutionSlug}
          competitionSlug={competitionSlug}
          onInstitutionSlugChange={setInstitutionSlug}
          onCompetitionSlugChange={setCompetitionSlug}
          search={competitionSearch}
        />
      ),
    },
  ];

  const shownUser = userSearch.result;

  return (
    <div className="moderation-console">
      <Card className="moderation-search-card">
        <Tabs
          label="Cari"
          tabs={tabs}
          selectedId={initialTabId}
          queryKey={MODERATION_TAB_QUERY_KEY}
          onSelect={(id) => setTabId(moderationTabIdOf(id))}
        />
      </Card>
      {tabId === "pengguna" && shownUser ? (
        <UserResultCard
          account={shownUser}
          onLookupAgain={() => userSearch.lookup(shownUser.email)}
          onDeleted={userSearch.clear}
        />
      ) : null}
      {tabId === "institusi" && institutionSearch.result ? (
        <InstitutionResultCard
          institution={institutionSearch.result}
          onLookupAgain={institutionSearch.lookup}
        />
      ) : null}
      {tabId === "kompetisi" && competitionSearch.result ? (
        <CompetitionResultCard competition={competitionSearch.result} />
      ) : null}
    </div>
  );
}
