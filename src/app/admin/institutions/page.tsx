"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  ButtonLink,
  EmptyState,
  Feedback,
  FormError,
  FormField,
  FormInput,
  FormLabel,
  FormTextarea,
  FormTextareaWithLimit,
  IconButton,
  MenuButton,
  PageHeader,
  SearchSuggest,
  SelectField,
  useFetchedSuggestions,
  Skeleton,
  Table,
  TableClamp,
  TableNameLink,
  focusFirstInvalidField,
  type MenuButtonItem,
  type SearchSuggestion,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import {
  resolveVerificationRefusalMessage,
  VERIFICATION_REFUSAL_COPY,
} from "@/lib/institutions/verification-refusal-copy";
import { INSTITUTION_VERIFICATION_STATUS_LABELS } from "@/lib/institutions/verification-status-labels";

type VerificationStatus = "pending_verification" | "under_review" | "verified" | "rejected";

type TickPath = "domain" | "instagram" | "documents" | "staff";

// What the list is narrowed to: every institution, the ones whose name or slug holds the typed
// words, or the one institution picked from the suggestions.
type InstitutionSearch =
  | { kind: "all" }
  | { kind: "text"; query: string }
  | { kind: "institution"; slug: string; name: string };

const SORT_OPTIONS = [
  { value: "newest", label: "Terbaru bergabung" },
  { value: "name", label: "Nama (A–Z)" },
];

const listParamsOf = (
  page: number,
  pageSize: number,
  statusFilter: string,
  sort: string,
  search: InstitutionSearch,
): URLSearchParams => {
  const params = new URLSearchParams({ page: String(page), sort });
  if (pageSize !== QUEUE_PAGE_SIZE) params.set(ROWS_KEY, String(pageSize));
  if (statusFilter) params.set("status", statusFilter);
  if (search.kind === "text") params.set("q", search.query);
  if (search.kind === "institution") params.set("slug", search.slug);
  return params;
};

const searchedForText = (search: InstitutionSearch): string | null => {
  if (search.kind === "all") return null;
  return search.kind === "text" ? search.query : search.name;
};

const institutionSuggestionsOf = (body: unknown): SearchSuggestion[] =>
  (body as ListResponse).institutions.map((row) => ({
    id: row.slug,
    kind: "Institusi",
    label: row.displayName,
    detail: row.slug,
  }));

const GIVE_TICK_FALLBACK = "Centang gagal diberikan. Coba lagi.";
const REVOKE_FALLBACK = "Centang gagal dicabut. Coba lagi.";
const RENAME_FALLBACK = "Nama gagal diubah. Coba lagi.";
const RENAME_SUCCESS_MESSAGE = "Perubahan disimpan.";

// The identity route's own refusals. The server modules that raise them load the database client,
// and this is a client component.
const RENAME_REFUSAL_COPY: Partial<Record<string, string>> = {
  institution_rename_reason_required: VERIFICATION_REFUSAL_COPY.verification_reason_required,
  institution_invalid_payload: VERIFICATION_REFUSAL_COPY.invalid_payload,
  institution_invalid_value: "Periksa nama dan alamat lalu coba lagi.",
  institution_slug_reserved: "Alamat ini tidak dapat digunakan. Pilih alamat lain.",
  institution_display_name_reserved: "Nama ini tidak dapat digunakan. Pilih nama lain.",
  institution_slug_conflicts_with_username:
    "Alamat ini sudah dipakai sebagai username. Pilih alamat lain.",
  operator_actor_conflicted:
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
};

const TICK_PATH_LABELS: Record<TickPath, string> = {
  domain: "Email organisasi",
  instagram: "Media sosial",
  documents: "Dokumen",
  staff: "Keputusan staf",
};

// The identity route caps a reason at 1000 characters.
const RENAME_REASON_MAX_LENGTH = 1000;

type AuditEntry = {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorUsername: string | null;
  fromStatus: VerificationStatus;
  toStatus: VerificationStatus;
  reason: string | null;
  createdAt: string;
};

type InstitutionRow = {
  id: string;
  displayName: string;
  slug: string;
  verificationStatus: VerificationStatus;
  tickPath: TickPath | null;
  verifiedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  adminEmail: string | null;
  isSuspended: boolean;
  waitingRequestId: string | null;
  auditLog?: AuditEntry[];
  auditExpanded?: boolean;
};

type ListResponse = {
  institutions: InstitutionRow[];
  total: number;
  page: number;
};

// A waiting request is decided in the Centang queue, which shows its proof, and the suspension and
// the notes of an institution are kept in Moderasi. The directory links both.
const waitingRequestHrefOf = (row: InstitutionRow): string =>
  `/admin/host-checks/centang/permintaan?${new URLSearchParams({ institusi: row.slug })}`;

const moderationHrefOf = (row: InstitutionRow): string =>
  `/admin/moderation?${new URLSearchParams({ cari: "institusi", slug: row.slug })}`;

const INSTITUTION_COLUMNS: readonly TableColumn[] = [
  { key: "name", header: "Nama", kind: "name", wide: true },
  { key: "adminEmail", header: "Admin", kind: "text", nowrap: true },
  { key: "status", header: "Status", kind: "text" },
  { key: "tickPath", header: "Jalur centang", kind: "text" },
  { key: "createdAt", header: "Terdaftar", kind: "date" },
  { key: "actions", header: "Aksi", kind: "control", pin: "end", align: "center" },
];

// Short words for the filter of this table. The status history band keeps the shared words.
const SHORT_STATUS_LABELS: Partial<Record<VerificationStatus, string>> = {
  pending_verification: "Belum bercentang",
  under_review: "Ditinjau",
  verified: "Terverifikasi",
  rejected: "Ditolak",
};

const shortStatusLabel = (status: VerificationStatus): string =>
  SHORT_STATUS_LABELS[status] ?? INSTITUTION_VERIFICATION_STATUS_LABELS[status];

type StatusBadge = { label: string; tone: string | undefined };

// A row nothing is decided or waiting on reads as not yet ticked, so its status cell is never empty.
const statusBadgesOf = (row: InstitutionRow): StatusBadge[] => {
  const badges: StatusBadge[] = [
    ...(row.verificationStatus === "verified" ? [{ label: "Centang", tone: "open" }] : []),
    ...(row.verificationStatus === "rejected" ? [{ label: "Ditolak", tone: "closing" }] : []),
    ...(row.verificationStatus === "under_review" ? [{ label: "Ditinjau", tone: undefined }] : []),
    ...(row.isSuspended ? [{ label: "Ditangguhkan", tone: "closing" }] : []),
    ...(row.waitingRequestId === null ? [] : [{ label: "Menunggu", tone: "closing" }]),
  ];
  if (badges.length > 0) return badges;
  return [{ label: shortStatusLabel("pending_verification"), tone: undefined }];
};

const SYSTEM_ACTOR_LABEL = "Sistem";

const actorLabelOf = (entry: AuditEntry): string => {
  if (entry.actorUserId === null) return SYSTEM_ACTOR_LABEL;
  return entry.actorName ?? entry.actorUsername ?? entry.actorUserId;
};

const STATUS_HISTORY_COLUMNS: readonly TableColumn[] = [
  { key: "from", header: "Dari", kind: "name" },
  { key: "to", header: "Ke", kind: "text" },
  { key: "reason", header: "Alasan", kind: "wrap" },
  { key: "actor", header: "Aktor", kind: "text" },
  { key: "at", header: "Waktu", kind: "date" },
];

// The verification status history of one institution, oldest first, flat inside the band of its row.
function StatusHistory({
  institutionName,
  entries,
}: {
  institutionName: string;
  entries: AuditEntry[];
}) {
  if (entries.length === 0) {
    return <em className="record-meta">Belum ada log audit.</em>;
  }

  const historyRows: TableRowData[] = entries.map((entry) => ({
    key: entry.id,
    cells: {
      from: INSTITUTION_VERIFICATION_STATUS_LABELS[entry.fromStatus],
      to: INSTITUTION_VERIFICATION_STATUS_LABELS[entry.toStatus],
      reason: entry.reason,
      actor: actorLabelOf(entry),
      at: <LocalDate value={entry.createdAt} format="shortDateTime" />,
    },
  }));

  return (
    <Table
      flat
      stacked
      label={`Riwayat status ${institutionName}`}
      columns={STATUS_HISTORY_COLUMNS}
      rows={historyRows}
    />
  );
}

const TICK_DECISION_FORM_ID = "tick-decision-form";

type TickDecision = "give" | "remove";

const holdsTickAndWaitingOf = (row: InstitutionRow): boolean =>
  row.verificationStatus === "verified" && row.waitingRequestId !== null;

// Always renders its slot, so the pen and the menu sit at the same place in every row.
function InstitutionMainAction({
  row,
  onDecide,
}: {
  row: InstitutionRow;
  onDecide: (decision: TickDecision) => void;
}) {
  const hasWaitingRequest = row.waitingRequestId !== null;
  const holdsTick = row.verificationStatus === "verified";
  return (
    <span className="institution-main-action">
      {hasWaitingRequest ? (
        <ButtonLink href={waitingRequestHrefOf(row)} variant="outline" size="sm">
          Buka
        </ButtonLink>
      ) : holdsTick ? (
        <Button variant="outline" size="sm" onClick={() => onDecide("remove")}>
          Cabut centang
        </Button>
      ) : (
        <Button size="sm" onClick={() => onDecide("give")}>
          Beri centang
        </Button>
      )}
    </span>
  );
}

const TICK_DECISION_COPY: Record<
  TickDecision,
  {
    title: string;
    targetStatus: VerificationStatus;
    reasonLabel: string;
    reasonMissing: string;
    fallback: string;
    success: string;
  }
> = {
  give: {
    title: "Beri centang",
    targetStatus: "verified",
    reasonLabel: "Alasan memberi centang",
    reasonMissing: "Alasan memberi centang wajib diisi.",
    fallback: GIVE_TICK_FALLBACK,
    success: "Centang diberikan.",
  },
  remove: {
    title: "Cabut centang",
    targetStatus: "rejected",
    reasonLabel: "Alasan pencabutan",
    reasonMissing: "Alasan pencabutan wajib diisi.",
    fallback: REVOKE_FALLBACK,
    success: "Centang dicabut.",
  },
};

// The pop-up footer submits this form. An empty reason shows the field error and sends nothing.
function TickDecisionForm({
  institutionId,
  decision,
  onSuccess,
}: {
  institutionId: string;
  decision: TickDecision;
  onSuccess: () => void;
}) {
  const { addToast } = useToast();
  const runModalTask = useModalTask();
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const copy = TICK_DECISION_COPY[decision];
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;

  const sendDecision = async (): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/admin/institutions/${institutionId}/verify`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetStatus: copy.targetStatus, reason: trimmedReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          message: resolveVerificationRefusalMessage(data?.error, copy.fallback),
        };
      }

      addToast({ type: "success", message: copy.success });
      onSuccess();
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(sendDecision);
  };

  return (
    <form id={TICK_DECISION_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      {decision === "remove" ? (
        <Feedback tone="warning">
          <p>
            Institusi ini akan kehilangan status terverifikasi, dan pemiliknya dapat mengajukan
            dokumen baru. Lomba yang sudah terbit tidak ikut dicabut. Gunakan penangguhan jika
            institusi ini harus dihentikan operasinya.
          </p>
        </Feedback>
      ) : null}
      <div className="form-field">
        <FormLabel htmlFor="tick-decision-reason" required>
          {copy.reasonLabel}
        </FormLabel>
        <FormTextarea
          id="tick-decision-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          aria-invalid={showsReasonError ? true : undefined}
          aria-describedby={showsReasonError ? "tick-decision-reason-error" : undefined}
        />
        {showsReasonError ? (
          <FormError id="tick-decision-reason-error">{copy.reasonMissing}</FormError>
        ) : null}
      </div>
    </form>
  );
}

const RENAME_INSTITUTION_FORM_ID = "rename-institution-form";

// The pop-up footer submits this form. A blank reason shows the field error and sends nothing,
// and the identity route answers every other refusal.
function RenameInstitutionForm({
  institutionId,
  initialDisplayName,
  initialSlug,
  onSuccess,
}: {
  institutionId: string;
  initialDisplayName: string;
  initialSlug: string;
  onSuccess: () => void;
}) {
  const { addToast } = useToast();
  const runModalTask = useModalTask();
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [slug, setSlug] = useState(initialSlug);
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;
  // A refused submit moves focus to the field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const sendRename = async (): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/institutions/${institutionId}/identity`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName, slug, reason: trimmedReason }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        const fallbackMessage = resolveVerificationRefusalMessage(payload?.error, RENAME_FALLBACK);
        return {
          ok: false,
          message: errorMessageFor(payload?.error?.code, RENAME_REFUSAL_COPY, fallbackMessage),
        };
      }
      addToast({ type: "success", message: RENAME_SUCCESS_MESSAGE });
      onSuccess();
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    void runModalTask(sendRename);
  };

  return (
    <form
      id={RENAME_INSTITUTION_FORM_ID}
      ref={formRef}
      noValidate
      onSubmit={submit}
      className="stack-md"
    >
      <FormField>
        <FormLabel htmlFor="rename-display-name" required>
          Nama
        </FormLabel>
        <FormInput
          id="rename-display-name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor="rename-slug" required>
          Alamat
        </FormLabel>
        <FormInput
          id="rename-slug"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor="rename-reason" required>
          Alasan
        </FormLabel>
        <FormTextareaWithLimit
          id="rename-reason"
          value={reason}
          maxLength={RENAME_REASON_MAX_LENGTH}
          rows={3}
          error={
            showsReasonError ? VERIFICATION_REFUSAL_COPY.verification_reason_required : undefined
          }
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
  );
}

export default function AdminInstitutionsPage() {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const [rows, setRows] = useState<InstitutionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasReadFailed, setHasReadFailed] = useState(false);
  const [rowsPage, setRowsPage] = useState<number | null>(null);
  const { page, setPage, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    loading ? null : total,
  );
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [sort, setSort] = useState("newest");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState<InstitutionSearch>({ kind: "all" });
  const { suggestions, isLoading: suggestionsLoading } = useFetchedSuggestions(
    typed,
    (query) =>
      `/api/admin/institutions?${listParamsOf(1, QUEUE_PAGE_SIZE, statusFilter, "name", { kind: "text", query })}`,
    institutionSuggestionsOf,
  );
  // Rows each carry their own controls, so the key records which row-action is running.
  const [pendingRowAction, setPendingRowAction] = useState<string | null>(null);

  const showAllInstitutions = () => {
    setTyped("");
    setSearch({ kind: "all" });
    setPage(1);
  };

  // Reads can answer in any order, so only the newest read may set the rows, the total, the waiting
  // state, the failure and a message.
  const newestReadId = useRef(0);

  const fetchInstitutions = useCallback(async () => {
    newestReadId.current += 1;
    const readId = newestReadId.current;
    const isNewestRead = () => readId === newestReadId.current;
    const failRead = (message: string) => {
      addToast({ type: "error", message });
      setHasReadFailed(true);
    };
    setLoading(true);
    setHasReadFailed(false);
    try {
      const params = listParamsOf(page, pageSize, statusFilter, sort, search);
      const res = await fetch(`/api/admin/institutions?${params}`);
      if (!isNewestRead()) return;
      if (res.status === 403) {
        failRead("Akses ditolak. Halaman ini hanya untuk tim Platform Operations.");
        return;
      }
      if (!res.ok) {
        failRead("Gagal memuat data institusi.");
        return;
      }
      const data: ListResponse = await res.json();
      if (!isNewestRead()) return;
      setRows(data.institutions.map((r) => ({ ...r, auditExpanded: false })));
      setTotal(data.total);
      setRowsPage(page);
    } catch {
      if (isNewestRead()) failRead("Terjadi kesalahan saat memuat data.");
    } finally {
      if (isNewestRead()) setLoading(false);
    }
  }, [page, pageSize, statusFilter, sort, search, addToast]);

  useEffect(() => {
    void fetchInstitutions();
  }, [fetchInstitutions]);

  const openTickDecisionModal = (row: InstitutionRow, decision: TickDecision) => {
    const { title: actionLabel } = TICK_DECISION_COPY[decision];
    const title = `${actionLabel} ${row.displayName}?`;
    openModal({
      title,
      wide: true,
      formId: TICK_DECISION_FORM_ID,
      body: (
        <TickDecisionForm
          institutionId={row.id}
          decision={decision}
          onSuccess={() => void fetchInstitutions()}
        />
      ),
      actions: [
        { label: "Batal" },
        {
          label: actionLabel,
          variant: "primary",
          tone: decision === "remove" ? "danger" : undefined,
        },
      ],
    });
  };

  const openRenameModal = (row: InstitutionRow) => {
    openModal({
      title: "Ubah nama",
      wide: true,
      formId: RENAME_INSTITUTION_FORM_ID,
      body: (
        <RenameInstitutionForm
          institutionId={row.id}
          initialDisplayName={row.displayName}
          initialSlug={row.slug}
          onSuccess={() => void fetchInstitutions()}
        />
      ),
      actions: [{ label: "Batal" }, { label: "Simpan", variant: "primary" }],
    });
  };

  const updateRow = (rowId: string, patch: Partial<InstitutionRow>) => {
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, ...patch } : r)));
  };

  // Deliberate: a history that cannot be read opens as an empty one, not as an error.
  const fetchAuditEntries = async (institutionId: string): Promise<AuditEntry[]> => {
    try {
      const auditRes = await fetch(`/api/admin/institutions/${institutionId}/audit`);
      if (!auditRes.ok) return [];
      const auditData: { entries: AuditEntry[] } = await auditRes.json();
      return auditData.entries;
    } catch {
      return [];
    }
  };

  const openAudit = async (rowId: string) => {
    setPendingRowAction(`audit:${rowId}`);
    const entries = await fetchAuditEntries(rowId);
    updateRow(rowId, { auditExpanded: true, auditLog: entries });
    setPendingRowAction(null);
  };

  const onAuditOpenChange = (rowId: string, isOpen: boolean) => {
    if (isOpen) {
      void openAudit(rowId);
      return;
    }
    updateRow(rowId, { auditExpanded: false });
  };

  const moreActionsOf = (row: InstitutionRow): MenuButtonItem[] => {
    const items: MenuButtonItem[] = [
      { key: "moderation", label: "Moderasi", href: moderationHrefOf(row) },
      {
        key: "audit",
        label: row.auditExpanded === true ? "Tutup log" : "Lihat log",
        onSelect: () => onAuditOpenChange(row.id, row.auditExpanded !== true),
      },
    ];
    if (holdsTickAndWaitingOf(row)) {
      items.push({
        key: "remove-tick",
        label: "Cabut centang",
        onSelect: () => openTickDecisionModal(row, "remove"),
      });
    }
    return items;
  };

  const buildInstitutionRow = (row: InstitutionRow): TableRowData => {
    return {
      key: row.id,
      open: row.auditExpanded === true,
      onOpenChange: (isOpen) => onAuditOpenChange(row.id, isOpen),
      cells: {
        name: (
          <>
            <TableNameLink
              href={`/institution/${row.slug}`}
              aria-label={`Buka institusi ${row.displayName}`}
            >
              {row.displayName}
            </TableNameLink>
            <span className="ui-table-sub data-text">{row.slug}</span>
          </>
        ),
        adminEmail:
          row.adminEmail === null ? null : (
            <span className="institution-admin-email">{row.adminEmail}</span>
          ),
        status: (
          <>
            <span className="cluster">
              {statusBadgesOf(row).map((badge) => (
                <span key={badge.label} className="status-badge" data-status={badge.tone}>
                  {badge.label}
                </span>
              ))}
            </span>
            {row.rejectionReason ? (
              <div className="admin-rejection-reason">
                <TableClamp>{row.rejectionReason}</TableClamp>
              </div>
            ) : null}
          </>
        ),
        tickPath: row.tickPath === null ? null : TICK_PATH_LABELS[row.tickPath],
        createdAt: <LocalDate value={row.createdAt} format="shortDate" />,
        actions: (
          <div className="table-actions institution-row-actions">
            <InstitutionMainAction
              row={row}
              onDecide={(decision) => openTickDecisionModal(row, decision)}
            />
            <IconButton
              icon="edit"
              variant="outline"
              label={`Ubah nama ${row.displayName}`}
              onClick={() => openRenameModal(row)}
            />
            <MenuButton
              icon="more"
              label={`Aksi lainnya untuk ${row.displayName}`}
              tooltip="Aksi lainnya"
              loading={pendingRowAction === `audit:${row.id}`}
              items={moreActionsOf(row)}
            />
          </div>
        ),
      },
      band: <StatusHistory institutionName={row.displayName} entries={row.auditLog ?? []} />,
    };
  };

  const institutionRows = rows.map(buildInstitutionRow);

  const searchedFor = searchedForText(search);
  const hasEmptyAnswerWithTotal = !loading && !hasReadFailed && rows.length === 0 && total > 0;
  // An empty answer for a page the list is no longer on lies past the last page. The hook has
  // stepped back from it and a new read follows, so no empty state is drawn from it. An empty
  // answer for the page the list is on contradicts the total and is a failed read.
  const isSteppingBackFromEmptyPage = hasEmptyAnswerWithTotal && rowsPage !== page;
  const isWaiting = loading || isSteppingBackFromEmptyPage;
  const isEmptyAnswerInsideRange = hasEmptyAnswerWithTotal && rowsPage === page;
  const showsReadFailure = !loading && (hasReadFailed || isEmptyAnswerInsideRange);
  const showsAnswer = !isWaiting && !showsReadFailure;

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Institusi"
        description="Daftar institusi terdaftar dan jejak audit statusnya."
      />

      <div className="admin-list-controls">
        <SearchSuggest
          label="Cari institusi"
          placeholder="Nama atau slug institusi"
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestions}
          suggestionsLoading={suggestionsLoading}
          onSearch={(query) => {
            setSearch(query === "" ? { kind: "all" } : { kind: "text", query });
            setPage(1);
          }}
          onPick={(suggestion) => {
            setTyped(suggestion.label);
            setSearch({ kind: "institution", slug: suggestion.id, name: suggestion.label });
            setPage(1);
          }}
          onClear={showAllInstitutions}
        />

        <div className="form-field admin-list-select">
          <FormLabel htmlFor="institution-sort">Urutkan</FormLabel>
          <SelectField
            id="institution-sort"
            label="Urutkan"
            value={sort}
            onChange={(value) => {
              setSort(value);
              setPage(1);
            }}
            options={SORT_OPTIONS}
          />
        </div>
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="institution-status-filter">Filter</FormLabel>
          <SelectField
            id="institution-status-filter"
            label="Filter"
            value={statusFilter}
            onChange={(value) => {
              setStatusFilter(value);
              setPage(1);
            }}
            options={[
              { value: "", label: "Semua Institusi" },
              { value: "pending_verification", label: shortStatusLabel("pending_verification") },
              { value: "under_review", label: shortStatusLabel("under_review") },
              { value: "verified", label: shortStatusLabel("verified") },
              { value: "rejected", label: shortStatusLabel("rejected") },
            ]}
          />
        </div>
      </div>

      {isWaiting && (
        <div className="content-section stack-sm" aria-label="Memuat institusi">
          <Skeleton variant="media" />
          <Skeleton variant="media" />
          <Skeleton variant="media" />
        </div>
      )}

      {showsReadFailure && (
        <EmptyState
          kind="not-found"
          title="Daftar institusi belum dapat dimuat"
          description="Muat ulang untuk mencoba lagi."
          action={{ label: "Muat ulang", onSelect: () => void fetchInstitutions() }}
        />
      )}

      {searchedFor === null || !showsAnswer ? null : (
        <p className="search-result-line" role="status">
          {`${total} institusi untuk “${searchedFor}”`}
          <Button variant="link" size="sm" onClick={showAllInstitutions}>
            Tampilkan semua
          </Button>
        </p>
      )}

      {showsAnswer && rows.length === 0 && statusFilter === "" && searchedFor === null && (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada institusi"
          description="Institusi yang mendaftar akan muncul di sini."
        />
      )}

      {showsAnswer && rows.length === 0 && (statusFilter !== "" || searchedFor !== null) && (
        <EmptyState
          kind="no-match"
          title="Belum ada institusi yang cocok"
          description="Ubah pencarian atau filter status untuk melihat institusi lainnya."
          action={{
            label: "Bersihkan filter",
            onSelect: () => {
              setStatusFilter("");
              showAllInstitutions();
            },
          }}
        />
      )}

      {showsAnswer && rows.length > 0 && (
        <Table label="Institusi" columns={INSTITUTION_COLUMNS} rows={institutionRows} stacked />
      )}

      {showsReadFailure ? null : (
        <TablePaging
          label="Halaman institusi"
          className="card-list-paging"
          {...pagingPropsFor(rows.length)}
          isReading={false}
        />
      )}
    </main>
  );
}
