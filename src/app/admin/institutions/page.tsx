"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
import {
  StaffTextLanguageNote,
  useStaffTextLanguageNoteId,
} from "@/components/admin/staff-text-language-note";
import { verificationRefusalIn } from "@/components/admin/verification-refusal-in-language";
import { joinIds } from "@/components/reposts/repost-field-controls";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { shownStoredText, storedTextShownAs } from "@/lib/accounts/shown-stored-text";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { resolveVerificationRefusalMessage } from "@/lib/institutions/verification-refusal-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { DELETED_ACCOUNT_WORDS } from "@/lib/language/words/deleted-account-words";
import { storedVerificationReasonIn } from "@/lib/language/stored-verification-reason";
import { STAFF_INSTITUTION_WORDS } from "@/lib/language/words/staff-institution-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";

type VerificationStatus = "pending_verification" | "under_review" | "verified" | "rejected";

type TickPath = "domain" | "instagram" | "documents" | "staff";

// What the list is narrowed to: every institution, the ones whose name or slug holds the typed
// words, or the one institution picked from the suggestions. The server searches the stored names,
// so a text search asks for `storedQuery` while the page shows `query`.
type InstitutionSearch =
  | { kind: "all" }
  | { kind: "text"; query: string; storedQuery: string }
  | { kind: "institution"; slug: string; name: string };

const DELETED_INSTITUTION_STORED_NAMES = [DELETED_ACCOUNT_WORDS.id.institutionName];

type ListWords = (typeof STAFF_INSTITUTION_WORDS)["id"]["list"];

const listWordsIn = (language: AppLanguage): ListWords =>
  wordsIn(STAFF_INSTITUTION_WORDS, language).list;

const sortOptionsOf = (words: ListWords) => [
  { value: "newest", label: words.sortOptions.newest },
  { value: "name", label: words.sortOptions.name },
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
  if (search.kind === "text") params.set("q", search.storedQuery);
  if (search.kind === "institution") params.set("slug", search.slug);
  return params;
};

const searchedForText = (search: InstitutionSearch): string | null => {
  if (search.kind === "all") return null;
  return search.kind === "text" ? search.query : search.name;
};

// The kind is added where the list is drawn, so a change of language reads no suggestions again.
const institutionSuggestionsOf = (body: unknown): SearchSuggestion[] =>
  (body as ListResponse).institutions.map((row) => ({
    id: row.slug,
    kind: "",
    label: row.displayName,
    detail: row.slug,
  }));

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

const institutionColumnsOf = ({ columns }: ListWords): readonly TableColumn[] => [
  { key: "name", header: columns.name, kind: "name", wide: true },
  { key: "adminEmail", header: columns.adminEmail, kind: "text", nowrap: true },
  { key: "status", header: columns.status, kind: "text" },
  { key: "tickPath", header: columns.tickPath, kind: "text" },
  { key: "createdAt", header: columns.createdAt, kind: "date" },
  { key: "actions", header: columns.actions, kind: "control", pin: "end", align: "center" },
];

type StatusBadge = { label: string; tone: string | undefined };

// A row nothing is decided or waiting on reads as not yet ticked, so its status cell is never empty.
const statusBadgesOf = (row: InstitutionRow, language: AppLanguage): StatusBadge[] => {
  const { badges: names, shortStatusNames } = listWordsIn(language);
  const badges: StatusBadge[] = [
    ...(row.verificationStatus === "verified" ? [{ label: names.checkmark, tone: "open" }] : []),
    ...(row.verificationStatus === "rejected" ? [{ label: names.rejected, tone: "closing" }] : []),
    ...(row.verificationStatus === "under_review"
      ? [{ label: names.underReview, tone: undefined }]
      : []),
    ...(row.isSuspended ? [{ label: names.suspended, tone: "closing" }] : []),
    ...(row.waitingRequestId === null ? [] : [{ label: names.waiting, tone: "closing" }]),
  ];
  if (badges.length > 0) return badges;
  return [{ label: shortStatusNames.pending_verification, tone: undefined }];
};

const actorLabelOf = (entry: AuditEntry, language: AppLanguage): string => {
  if (entry.actorUserId === null) return listWordsIn(language).systemActor;
  const storedName = entry.actorName ?? entry.actorUsername ?? entry.actorUserId;
  return shownStoredText(storedName, language);
};

const statusHistoryColumnsOf = ({ history }: ListWords): readonly TableColumn[] => [
  { key: "from", header: history.columns.from, kind: "name" },
  { key: "to", header: history.columns.to, kind: "text" },
  { key: "reason", header: history.columns.reason, kind: "wrap" },
  { key: "actor", header: history.columns.actor, kind: "text" },
  { key: "at", header: history.columns.at, kind: "date" },
];

// The verification status history of one institution, oldest first, flat inside the band of its row.
function StatusHistory({
  institutionName,
  entries,
}: {
  institutionName: string;
  entries: AuditEntry[];
}) {
  const language = useLanguage();
  const words = useWords(STAFF_INSTITUTION_WORDS).list;
  if (entries.length === 0) {
    return <em className="record-meta">{words.history.empty}</em>;
  }

  const historyRows: TableRowData[] = entries.map((entry) => ({
    key: entry.id,
    cells: {
      from: words.statusNames[entry.fromStatus],
      to: words.statusNames[entry.toStatus],
      reason: entry.reason === null ? null : storedVerificationReasonIn(entry.reason, language),
      actor: actorLabelOf(entry, language),
      at: <LocalDate value={entry.createdAt} format="shortDateTime" />,
    },
  }));

  return (
    <Table
      flat
      stacked
      label={words.history.tableName(institutionName)}
      columns={statusHistoryColumnsOf(words)}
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
  const words = useWords(STAFF_INSTITUTION_WORDS).list;
  const hasWaitingRequest = row.waitingRequestId !== null;
  const holdsTick = row.verificationStatus === "verified";
  return (
    <span className="institution-main-action">
      {hasWaitingRequest ? (
        <ButtonLink href={waitingRequestHrefOf(row)} variant="outline" size="sm">
          {words.openButton}
        </ButtonLink>
      ) : holdsTick ? (
        <Button variant="outline" size="sm" onClick={() => onDecide("remove")}>
          {words.tickDecisions.remove.title}
        </Button>
      ) : (
        <Button size="sm" onClick={() => onDecide("give")}>
          {words.tickDecisions.give.title}
        </Button>
      )}
    </span>
  );
}

const TICK_TARGET_STATUS: Record<TickDecision, VerificationStatus> = {
  give: "verified",
  remove: "rejected",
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
  const language = useLanguage();
  const words = useWords(STAFF_INSTITUTION_WORDS).list;
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const copy = words.tickDecisions[decision];
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();
  const noteId = decision === "remove" ? languageNoteId : undefined;

  const sendDecision = async (): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/admin/institutions/${institutionId}/verify`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetStatus: TICK_TARGET_STATUS[decision],
          reason: trimmedReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const sentence = resolveVerificationRefusalMessage(data?.error, copy.fallback);
        return { ok: false, message: verificationRefusalIn(sentence, language) };
      }

      addToast({ type: "success", message: copy.success });
      onSuccess();
      return { ok: true };
    } catch {
      return { ok: false, message: words.networkFailed };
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
          <p>{words.removeTickWarning}</p>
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
          aria-describedby={joinIds(
            noteId,
            showsReasonError ? "tick-decision-reason-error" : undefined,
          )}
        />
        {showsReasonError ? (
          <FormError id="tick-decision-reason-error">{copy.reasonMissing}</FormError>
        ) : null}
        <StaffTextLanguageNote id={noteId} />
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
  const language = useLanguage();
  const words = useWords(STAFF_INSTITUTION_WORDS).list;
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [slug, setSlug] = useState(initialSlug);
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();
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
        const sentence = resolveVerificationRefusalMessage(payload?.error, words.rename.fallback);
        const fallbackMessage = verificationRefusalIn(sentence, language);
        return {
          ok: false,
          message: errorMessageFor(
            payload?.error?.code,
            words.rename.refusals,
            fallbackMessage,
            language,
          ),
        };
      }
      addToast({ type: "success", message: words.rename.success });
      onSuccess();
      return { ok: true };
    } catch {
      return { ok: false, message: words.networkFailed };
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
          {words.rename.nameLabel}
        </FormLabel>
        <FormInput
          id="rename-display-name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor="rename-slug" required>
          {words.rename.slugLabel}
        </FormLabel>
        <FormInput
          id="rename-slug"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor="rename-reason" required>
          {words.rename.reasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="rename-reason"
          value={reason}
          maxLength={RENAME_REASON_MAX_LENGTH}
          rows={3}
          error={
            showsReasonError ? words.rename.refusals.institution_rename_reason_required : undefined
          }
          onChange={(event) => setReason(event.target.value)}
          aria-describedby={languageNoteId}
        />
        <StaffTextLanguageNote id={languageNoteId} />
      </FormField>
    </form>
  );
}

export default function AdminInstitutionsPage() {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(STAFF_INSTITUTION_WORDS).list;
  const loadingName = useWords(UI_WORDS).loadingNames.staffInstitutions;
  // The loader reads the language from here, so a change of language does not load the list again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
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
      `/api/admin/institutions?${listParamsOf(1, QUEUE_PAGE_SIZE, statusFilter, "name", { kind: "text", query, storedQuery: query })}`,
    institutionSuggestionsOf,
  );
  const suggestionsInLanguage = suggestions.map((suggestion) => ({
    ...suggestion,
    label: shownStoredText(suggestion.label, language),
    kind: words.suggestionKind,
  }));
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
        failRead(listWordsIn(languageRef.current).accessDenied);
        return;
      }
      if (!res.ok) {
        failRead(listWordsIn(languageRef.current).loadFailed);
        return;
      }
      const data: ListResponse = await res.json();
      if (!isNewestRead()) return;
      setRows(data.institutions.map((r) => ({ ...r, auditExpanded: false })));
      setTotal(data.total);
      setRowsPage(page);
    } catch {
      if (isNewestRead()) failRead(listWordsIn(languageRef.current).loadWentWrong);
    } finally {
      if (isNewestRead()) setLoading(false);
    }
  }, [page, pageSize, statusFilter, sort, search, addToast]);

  useEffect(() => {
    void fetchInstitutions();
  }, [fetchInstitutions]);

  const openTickDecisionModal = (row: InstitutionRow, decision: TickDecision) => {
    const { title: actionLabel, confirmTitle } = words.tickDecisions[decision];
    const title = confirmTitle(shownStoredText(row.displayName, language));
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
        { label: words.goBackButton },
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
      title: words.rename.title,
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
      actions: [
        { label: words.rename.cancelButton },
        { label: words.rename.saveButton, variant: "primary" },
      ],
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
      { key: "moderation", label: words.moderationLink, href: moderationHrefOf(row) },
      {
        key: "audit",
        label: row.auditExpanded === true ? words.closeLog : words.openLog,
        onSelect: () => onAuditOpenChange(row.id, row.auditExpanded !== true),
      },
    ];
    if (holdsTickAndWaitingOf(row)) {
      items.push({
        key: "remove-tick",
        label: words.tickDecisions.remove.title,
        onSelect: () => openTickDecisionModal(row, "remove"),
      });
    }
    return items;
  };

  const buildInstitutionRow = (row: InstitutionRow): TableRowData => {
    const institutionName = shownStoredText(row.displayName, language);
    return {
      key: row.id,
      open: row.auditExpanded === true,
      onOpenChange: (isOpen) => onAuditOpenChange(row.id, isOpen),
      cells: {
        name: (
          <>
            <TableNameLink
              href={addressInLanguage(language, `/institution/${row.slug}`)}
              aria-label={words.openName(institutionName)}
            >
              {institutionName}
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
              {statusBadgesOf(row, language).map((badge) => (
                <span key={badge.label} className="status-badge" data-status={badge.tone}>
                  {badge.label}
                </span>
              ))}
            </span>
            {row.rejectionReason ? (
              <div className="admin-rejection-reason">
                <TableClamp>{storedVerificationReasonIn(row.rejectionReason, language)}</TableClamp>
              </div>
            ) : null}
          </>
        ),
        tickPath: row.tickPath === null ? null : words.tickPaths[row.tickPath],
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
              label={words.renameName(institutionName)}
              onClick={() => openRenameModal(row)}
            />
            <MenuButton
              icon="more"
              label={words.moreActionsName(institutionName)}
              tooltip={words.moreActions}
              loading={pendingRowAction === `audit:${row.id}`}
              items={moreActionsOf(row)}
            />
          </div>
        ),
      },
      band: <StatusHistory institutionName={institutionName} entries={row.auditLog ?? []} />,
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
      <PageHeader title={words.heading} description={words.description} />

      <div className="admin-list-controls">
        <SearchSuggest
          label={words.searchLabel}
          placeholder={words.searchPlaceholder}
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestionsInLanguage}
          suggestionsLoading={suggestionsLoading}
          onSearch={(query) => {
            const storedQuery = storedTextShownAs(
              query,
              DELETED_INSTITUTION_STORED_NAMES,
              language,
            );
            setSearch(query === "" ? { kind: "all" } : { kind: "text", query, storedQuery });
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
          <FormLabel htmlFor="institution-sort">{words.sortLabel}</FormLabel>
          <SelectField
            id="institution-sort"
            label={words.sortLabel}
            value={sort}
            onChange={(value) => {
              setSort(value);
              setPage(1);
            }}
            options={sortOptionsOf(words)}
          />
        </div>
        <div className="form-field admin-list-select">
          <FormLabel htmlFor="institution-status-filter">{words.filterLabel}</FormLabel>
          <SelectField
            id="institution-status-filter"
            label={words.filterLabel}
            value={statusFilter}
            onChange={(value) => {
              setStatusFilter(value);
              setPage(1);
            }}
            options={[
              { value: "", label: words.allInstitutions },
              { value: "pending_verification", label: words.shortStatusNames.pending_verification },
              { value: "under_review", label: words.shortStatusNames.under_review },
              { value: "verified", label: words.shortStatusNames.verified },
              { value: "rejected", label: words.shortStatusNames.rejected },
            ]}
          />
        </div>
      </div>

      {isWaiting && (
        <div className="content-section stack-sm" aria-label={loadingName}>
          <Skeleton variant="media" />
          <Skeleton variant="media" />
          <Skeleton variant="media" />
        </div>
      )}

      {showsReadFailure && (
        <EmptyState
          kind="not-found"
          title={words.readFailedTitle}
          description={words.readFailedDescription}
          action={{ label: words.reloadButton, onSelect: () => void fetchInstitutions() }}
        />
      )}

      {searchedFor === null || !showsAnswer ? null : (
        <p className="search-result-line" role="status">
          {words.countLine(total, searchedFor)}
          <Button variant="link" size="sm" onClick={showAllInstitutions}>
            {words.showAll}
          </Button>
        </p>
      )}

      {showsAnswer && rows.length === 0 && statusFilter === "" && searchedFor === null && (
        <EmptyState
          kind="nothing-yet"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      )}

      {showsAnswer && rows.length === 0 && (statusFilter !== "" || searchedFor !== null) && (
        <EmptyState
          kind="no-match"
          title={words.noMatchTitle}
          description={words.noMatchDescription}
          action={{
            label: words.clearFilters,
            onSelect: () => {
              setStatusFilter("");
              showAllInstitutions();
            },
          }}
        />
      )}

      {showsAnswer && rows.length > 0 && (
        <Table
          label={words.tableName}
          columns={institutionColumnsOf(words)}
          rows={institutionRows}
          stacked
        />
      )}

      {showsReadFailure ? null : (
        <TablePaging
          label={words.pagingName}
          className="card-list-paging"
          {...pagingPropsFor(rows.length)}
          isReading={false}
        />
      )}
    </main>
  );
}
