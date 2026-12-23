"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ButtonLink,
  DetailList,
  EmptyState,
  Feedback,
  FormError,
  FormField,
  FormHelp,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  SelectField,
  Skeleton,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { COMPETITION_REPORT_REASON_LABELS } from "@/lib/competitions/competition-freeze-copy";
import { formatContactPhone } from "@/lib/competitions/competition-contacts";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { STAFF_TAKEDOWN_LINKS_HELP } from "@/lib/reposts/repost-source-fields";
import type { CompetitionReportReason } from "@/server/competitions/competition-report-core";
import { DeadlineDates, DeadlineProgressBar } from "./deadline-bar";
import { EmptyValue } from "./empty-value";
import { QueueCard } from "./queue-card";
import { deadlineLabelOf, waitingDaysOf, waitingLabelOf } from "./queue-waiting";
import { RepostTakedownNoteForm } from "./repost-takedown-queue";
import { WaitingBadge } from "./waiting-badge";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageCountOf, queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

// One report as the queue route answers it. JSON carries the dates as ISO strings.
export type ReportQueueReport = {
  id: string;
  reason: CompetitionReportReason;
  note: string | null;
  reporterEmail: string | null;
  status: "open" | "closed" | "actioned";
  createdAt: string;
};

// A contact person of a hosted competition, as the queue route answers it.
export type ReportQueueContact = { id: string; name: string; phone: string; roleLabel: string };

export type ReportQueueGroup = {
  competitionId: string;
  title: string;
  competitionSlug: string;
  channel: "hosted" | "staff_repost" | "manual_repost";
  claimedAt: string | null;
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  competitionState: "live" | "frozen" | "cancelled" | "unavailable";
  // Whether the public page of the lomba opens for a visitor.
  isPubliclyVisible: boolean;
  oldestOpenAt: string;
  overdue: boolean;
  viewerConflicted: boolean;
  contacts: ReportQueueContact[];
  reports: ReportQueueReport[];
};

export type ReportQueueFrozen = {
  competitionId: string;
  title: string;
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  frozenAt: string;
  decisionDueAt: string;
  overdue: boolean;
  frozenReason: string | null;
  transferInFlight: boolean;
  nameCheckPending: boolean;
  workspaceSuspended: boolean;
  frozenWithFraudOf: { competitionId: string; title: string } | null;
  viewerConflicted: boolean;
  contacts: ReportQueueContact[];
  reports: ReportQueueReport[];
};

export type ReportQueueItems = { groups: ReportQueueGroup[]; frozen: ReportQueueFrozen[] };

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the entries came from, so a page still on its way is not taken for this one.
  | { status: "ready"; items: ReportQueueItems; total: number; url: string; loadedAt: Date };

type ReportQueuePage = { items: ReportQueueItems; total: number };

type DecisionRequest = {
  url: string;
  body: unknown;
  successMessageOf: (answer: unknown) => string;
  fallback: string;
};

const QUEUE_URL = "/api/platform-ops/reports";
const COMPETITIONS_URL = "/api/platform-ops/competitions";
const REPOSTS_URL = "/api/platform-ops/reposts";

const DECISION_NOTE_MAX_LENGTH = 1000;

const CLOSE_FORM_ID = "report-close-form";
const FREEZE_FORM_ID = "report-freeze-form";
const LIFT_FORM_ID = "report-lift-form";
const FRAUD_FORM_ID = "report-fraud-form";
const REPOST_TAKEDOWN_FORM_ID = "report-repost-takedown-form";
const GUIDELINE_FIELD_ID = "report-decision-guideline";
const GUIDELINE_ERROR_ID = "report-decision-guideline-error";
const NOTE_FIELD_ID = "report-decision-note";

const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean laporan.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Gagal memuat antrean karena gangguan koneksi.";
const NEW_REPORTS_HEADING = "Laporan baru";
const FROZEN_HEADING = "Sedang dibekukan";
const NO_REPORTS_MESSAGE = "Tidak ada laporan yang menunggu.";
const NO_FROZEN_MESSAGE = "Tidak ada lomba yang sedang dibekukan.";
const TRANSFER_IN_FLIGHT_LINE = "Ada bukti transfer yang menunggu atau sudah diverifikasi.";
const NAME_CHECK_PENDING_BADGE = "Nama belum diperiksa";
const FROZEN_AUTOMATICALLY_WORDS = "Dibekukan otomatis";
const VIEWER_CONFLICTED_LINE =
  "Anda tidak bisa menangani laporan ini karena Anda terkait dengan institusi ini. Panggil staf lain.";
const WORKSPACE_SUSPENDED_LINE =
  "Institusi ini ditangguhkan. Pulihkan di Moderasi, atau batalkan lomba ini karena penipuan.";
const FRAUD_RETRY_MESSAGE =
  "Institusi ini sedang membuat atau mengubah lomba. Coba lagi. Jika tetap gagal, tangguhkan dulu institusi ini di Moderasi.";
const NOTE_TO_ORGANIZER_HELP =
  "Catatan ini dikirim ke penyelenggara. Jangan tulis nama atau isi laporan pelapor.";
const GUIDELINE_MISSING_MESSAGE = "Pilih pedoman yang dilanggar.";
const NOTE_MISSING_MESSAGE = "Isi catatan, maksimal 1000 karakter.";

const COMPETITION_STATE_LINES: Record<"frozen" | "cancelled" | "unavailable", string> = {
  frozen: "Lomba ini sudah dibekukan.",
  cancelled: "Lomba ini sudah dibatalkan.",
  unavailable: "Lomba ini tidak lagi terbit.",
};

const CLOSE_SENTENCE =
  "Laporan yang Anda lihat ditutup tanpa tindakan. Laporan baru tetap terbuka.";
const FREEZE_SENTENCE =
  "Lomba keluar dari daftar dan pencarian. Pendaftaran baru dan bukti transfer baru ditolak. Penyelenggara hanya dapat melihat data serta memverifikasi atau menolak bukti transfer. Peserta dan penyelenggara diberi tahu.";
const LIFT_SENTENCE =
  "Lomba kembali tampil, kecuali batas pendaftaran terlewat selama pemeriksaan. Peserta dan penyelenggara diberi tahu.";
const FRAUD_SENTENCE =
  "Semua pendaftaran dibatalkan, semua tim dibubarkan dan institusi penyelenggara ditangguhkan. Bukti transfer tidak diubah. Lomba lain yang masih berjalan dari institusi ini ikut dibekukan. Tindakan ini tidak dapat diurungkan.";

const REPOST_TAKEDOWN_SENTENCE =
  "Repost keluar dari daftar, halaman dan pencarian. Semua kontaknya dihapus dan semua laporan yang masih terbuka ditandai sudah ditindak.";

const CONTACT_REMOVE_FALLBACK = "Kontak gagal dihapus. Coba lagi.";

const CLOSED_MESSAGE = "Laporan ditutup.";
const REPOST_TAKEN_DOWN_MESSAGE = "Repost diturunkan.";
const FROZEN_MESSAGE = "Lomba dibekukan.";
const LIFTED_MESSAGE = "Pembekuan dicabut. Lomba tampil lagi di daftar.";
const LIFTED_WAITING_MESSAGE =
  "Pembekuan dicabut. Lomba menunggu penyelenggara memperbarui jadwal.";
const FRAUD_CANCELLED_MESSAGE = "Lomba dibatalkan karena penipuan. Institusinya ditangguhkan.";

const DECISION_FALLBACK = {
  close: "Laporan gagal ditutup. Coba lagi.",
  freeze: "Lomba gagal dibekukan. Coba lagi.",
  lift: "Pembekuan gagal dicabut. Coba lagi.",
  fraud: "Lomba gagal dibatalkan. Coba lagi.",
  repostTakedown: "Repost gagal diturunkan. Coba lagi.",
} as const;

// The refusals of the four decision routes in the operator's words. The operator actor's codes are
// copied because src/server/platform-ops/operator-actor.ts loads the database client and this is a
// client component.
const REPORT_DECISION_ERROR_COPY: Partial<Record<string, string>> = {
  report_nothing_open:
    "Laporan ini sudah ditangani. Muat ulang halaman untuk melihat antrean terbaru.",
  report_decision_note_required: NOTE_MISSING_MESSAGE,
  report_guideline_required: GUIDELINE_MISSING_MESSAGE,
  report_guideline_unknown:
    "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
  report_competition_not_found: "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  competition_not_found: "Lomba tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  competition_not_freezable:
    "Lomba ini tidak lagi terbit atau sudah dibatalkan, jadi tidak dapat dibekukan.",
  competition_already_frozen:
    "Lomba ini sudah dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
  competition_not_frozen:
    "Lomba ini tidak lagi dibekukan. Muat ulang halaman untuk melihat antrean terbaru.",
  competition_already_cancelled:
    "Lomba ini sudah dibatalkan. Muat ulang halaman untuk melihat antrean terbaru.",
  freeze_lift_workspace_suspended: WORKSPACE_SUSPENDED_LINE,
  fraud_cancel_retry: FRAUD_RETRY_MESSAGE,
  repost_invalid_value: NOTE_MISSING_MESSAGE,
  repost_already_taken_down:
    "Repost ini sudah diturunkan. Muat ulang halaman untuk melihat antrean terbaru.",
  repost_not_found: "Repost tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  operator_actor_is_target: "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
  operator_actor_conflicted: VIEWER_CONFLICTED_LINE,
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
};

const GUIDELINE_OPTIONS = COMPETITION_GUIDELINES.map(({ code, text }) => ({
  value: code,
  label: text,
}));

const queueStateOf = (loaded: ReportQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

const decisionRefusalOf = async (response: Response, fallback: string): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  return errorMessageFor(payload?.error?.code, REPORT_DECISION_ERROR_COPY, fallback);
};

const decisionUrlOf = (competitionId: string, route: string): string =>
  `${COMPETITIONS_URL}/${encodeURIComponent(competitionId)}/${route}`;

const reportIdsOf = (reports: ReportQueueReport[]): string[] => reports.map((report) => report.id);

// The open reports among those shown, because a competition the fraud cascade froze has none and
// the route takes an empty list.
const openReportIdsOf = (reports: ReportQueueReport[]): string[] =>
  reportIdsOf(reports.filter((report) => report.status === "open"));

// The pop-up footer submits this form. A missing guideline or note shows its field error and sends
// nothing.
function DecisionForm({
  formId,
  sentence,
  warning,
  needsGuideline,
  showsOrganizerHelp,
  onSubmit,
}: {
  formId: string;
  sentence: string;
  warning: string | null;
  needsGuideline: boolean;
  showsOrganizerHelp: boolean;
  onSubmit: (guidelineItem: string | null, note: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [guidelineItem, setGuidelineItem] = useState("");
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const showsGuidelineError = hasTriedToSubmit && needsGuideline && guidelineItem === "";
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;
  // A refused submit moves focus to the first field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    const isGuidelineMissing = needsGuideline && guidelineItem === "";
    if (isGuidelineMissing || trimmedNote.length === 0) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    const guidelineToSend = needsGuideline ? guidelineItem : null;
    void runModalTask(() => onSubmit(guidelineToSend, trimmedNote));
  };

  return (
    <form id={formId} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      {warning === null ? null : <Feedback tone="warning">{warning}</Feedback>}
      {needsGuideline ? (
        <FormField>
          <FormLabel htmlFor={GUIDELINE_FIELD_ID} required>
            Pedoman
          </FormLabel>
          <SelectField
            id={GUIDELINE_FIELD_ID}
            label="Pedoman"
            required
            options={GUIDELINE_OPTIONS}
            value={guidelineItem}
            onChange={setGuidelineItem}
            aria-invalid={showsGuidelineError}
            aria-describedby={showsGuidelineError ? GUIDELINE_ERROR_ID : undefined}
          />
          {showsGuidelineError ? (
            <FormError id={GUIDELINE_ERROR_ID}>{GUIDELINE_MISSING_MESSAGE}</FormError>
          ) : null}
        </FormField>
      ) : null}
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID} required>
          Catatan
        </FormLabel>
        {showsOrganizerHelp ? <FormHelp>{NOTE_TO_ORGANIZER_HELP}</FormHelp> : null}
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={DECISION_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? NOTE_MISSING_MESSAGE : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

const reportPairRowsOf = (report: ReportQueueReport) => [
  { label: "Alasan", value: COMPETITION_REPORT_REASON_LABELS[report.reason] },
  { label: "Tanggal", value: <LocalDate value={report.createdAt} format="shortDate" /> },
  ...(report.reporterEmail === null ? [] : [{ label: "Pelapor", value: report.reporterEmail }]),
  ...(report.note === null ? [] : [{ label: "Catatan", value: report.note }]),
];

function ReportPairRows({ reports }: { reports: ReportQueueReport[] }) {
  return (
    <div className="queue-card-pair-rows">
      {reports.map((report) => (
        <DetailList
          key={report.id}
          rows={reportPairRowsOf(report)}
          layout="stacked"
          className="queue-card-facts queue-card-pairs"
        />
      ))}
    </div>
  );
}

const newReportMetaOf = (group: ReportQueueGroup): string =>
  `${group.institutionDisplayName} \u00B7 ${group.reports.length} laporan`;

function ReportList({ reports }: { reports: ReportQueueReport[] }) {
  if (reports.length === 0) return null;
  return (
    <>
      <p className="muted-copy">{`${reports.length} laporan`}</p>
      <ul className="stack-xs">
        {reports.map((report) => (
          <li key={report.id}>
            <p>
              <strong>{COMPETITION_REPORT_REASON_LABELS[report.reason]}</strong>
              {" · "}
              <LocalDate value={report.createdAt} format="shortDate" />
            </p>
            {report.reporterEmail === null ? null : (
              <p className="muted-copy">{`Pelapor: ${report.reporterEmail}`}</p>
            )}
            {report.note === null ? null : <p>{report.note}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

const contactRemoveUrlOf = (competitionId: string, contactId: string): string =>
  `${COMPETITIONS_URL}/${encodeURIComponent(competitionId)}/contacts/${encodeURIComponent(contactId)}/remove`;

function ContactRemovalList({
  competitionId,
  contacts,
  canRemove,
}: {
  competitionId: string;
  contacts: ReportQueueContact[];
  canRemove: boolean;
}) {
  const { addToast } = useToast();
  const [shown, setShown] = useState(contacts);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const removeContact = async (contactId: string) => {
    setRemovingId(contactId);
    try {
      const response = await fetch(contactRemoveUrlOf(competitionId, contactId), {
        method: "POST",
      });
      if (!response.ok) {
        const message = await decisionRefusalOf(response, CONTACT_REMOVE_FALLBACK);
        addToast({ type: "error", message });
        return;
      }
      setShown((current) => current.filter((contact) => contact.id !== contactId));
    } catch {
      addToast({ type: "error", message: CONTACT_REMOVE_FALLBACK });
    } finally {
      setRemovingId(null);
    }
  };

  if (shown.length === 0) return <EmptyValue />;
  return (
    <ul className="stack-xs" aria-label="Kontak panitia">
      {shown.map((contact) => (
        <li key={contact.id} className="cluster">
          <span>
            {[contact.name, contact.roleLabel, formatContactPhone(contact.phone)].join(" · ")}
          </span>
          {canRemove ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={removingId === contact.id}
              disabled={removingId !== null}
              onClick={() => void removeContact(contact.id)}
            >
              Hapus kontak
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// A repost has no workspace to freeze and no fraud to cancel. Staff take it down, correct the
// listing while nobody has claimed it, or close the report.
function RepostGroupActions({
  group,
  onClose,
  onTakeDown,
}: {
  group: ReportQueueGroup;
  onClose: () => void;
  onTakeDown: () => void;
}) {
  const canEdit = group.channel === "staff_repost" && group.claimedAt === null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        Tutup laporan
      </Button>
      {canEdit ? (
        <ButtonLink
          href={`/admin/reposts/${encodeURIComponent(group.competitionId)}`}
          variant="outline"
          size="sm"
        >
          Ubah
        </ButtonLink>
      ) : null}
      <Button type="button" variant="outline" tone="danger" size="sm" onClick={onTakeDown}>
        Turunkan repost
      </Button>
    </>
  );
}

function HostedGroupActions({
  group,
  onClose,
  onFreeze,
}: {
  group: ReportQueueGroup;
  onClose: () => void;
  onFreeze: () => void;
}) {
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        Tutup laporan
      </Button>
      {group.competitionState === "live" ? (
        <Button type="button" variant="outline" tone="danger" size="sm" onClick={onFreeze}>
          Bekukan
        </Button>
      ) : null}
    </>
  );
}

function ReportGroupActions({
  group,
  onClose,
  onFreeze,
  onTakeDownRepost,
}: {
  group: ReportQueueGroup;
  onClose: () => void;
  onFreeze: () => void;
  onTakeDownRepost: () => void;
}) {
  if (group.viewerConflicted) return <Feedback tone="info">{VIEWER_CONFLICTED_LINE}</Feedback>;
  if (group.channel === "hosted") {
    return <HostedGroupActions group={group} onClose={onClose} onFreeze={onFreeze} />;
  }
  return <RepostGroupActions group={group} onClose={onClose} onTakeDown={onTakeDownRepost} />;
}

function ContactRows({
  competitionId,
  contacts,
  canRemove,
}: {
  competitionId: string;
  contacts: ReportQueueContact[];
  canRemove: boolean;
}) {
  if (contacts.length === 0) return null;
  return (
    <DetailList
      rows={[
        {
          label: "Kontak panitia",
          value: (
            <ContactRemovalList
              competitionId={competitionId}
              contacts={contacts}
              canRemove={canRemove}
            />
          ),
        },
      ]}
      layout="stacked"
      className="queue-card-facts"
    />
  );
}

// The main part of a new report card holds only what does not fit the header: the state line of a
// competition that is not live and the contact persons. With neither the card has no main part.
const hasReportGroupMain = (group: ReportQueueGroup): boolean =>
  group.competitionState !== "live" || group.contacts.length > 0;

function ReportGroupMain({ group }: { group: ReportQueueGroup }) {
  return (
    <>
      {group.competitionState === "live" ? null : (
        <p>{COMPETITION_STATE_LINES[group.competitionState]}</p>
      )}
      <ContactRows
        competitionId={group.competitionId}
        contacts={group.contacts}
        canRemove={!group.viewerConflicted}
      />
    </>
  );
}

// A staff repost has an admin page of its own. Any other lomba leads to its public page, and only
// while that page opens for a visitor.
const titleHrefOf = (group: ReportQueueGroup): string | undefined => {
  if (group.channel === "staff_repost") {
    return `/admin/reposts/${encodeURIComponent(group.competitionId)}`;
  }
  if (!group.isPubliclyVisible) return undefined;
  const institutionSlug = encodeURIComponent(group.institutionSlug);
  return `/competitions/${institutionSlug}/${encodeURIComponent(group.competitionSlug)}`;
};

function ReportGroupCard({
  group,
  now,
  onClose,
  onFreeze,
  onTakeDownRepost,
}: {
  group: ReportQueueGroup;
  now: Date;
  onClose: () => void;
  onFreeze: () => void;
  onTakeDownRepost: () => void;
}) {
  const waitingDays = waitingDaysOf(group.oldestOpenAt, now);
  return (
    <QueueCard
      title={group.title}
      titleHref={titleHrefOf(group)}
      meta={group.reports.length === 0 ? group.institutionDisplayName : newReportMetaOf(group)}
      headerAside={group.reports.length === 0 ? null : <ReportPairRows reports={group.reports} />}
      main={hasReportGroupMain(group) ? <ReportGroupMain group={group} /> : null}
      status={
        <>
          <WaitingBadge
            overdue={group.overdue}
            label={waitingLabelOf(group.overdue, waitingDays)}
          />
          <p>
            {"Masuk "}
            <strong>
              <LocalDate value={group.oldestOpenAt} format="shortDate" />
            </strong>
          </p>
        </>
      }
      actions={
        <ReportGroupActions
          group={group}
          onClose={onClose}
          onFreeze={onFreeze}
          onTakeDownRepost={onTakeDownRepost}
        />
      }
    />
  );
}

function FrozenCompetitionActions({
  item,
  onLift,
  onFraudCancel,
}: {
  item: ReportQueueFrozen;
  onLift: () => void;
  onFraudCancel: () => void;
}) {
  if (item.viewerConflicted) return <Feedback tone="info">{VIEWER_CONFLICTED_LINE}</Feedback>;
  const cancelButton = (
    <Button
      type="button"
      variant="outline"
      tone="danger"
      size="sm"
      leadingIcon={<Icon name="close" />}
      onClick={onFraudCancel}
    >
      Batalkan karena penipuan
    </Button>
  );
  if (item.workspaceSuspended) return cancelButton;
  return (
    <>
      <div className="queue-card-destructive">{cancelButton}</div>
      <Button type="button" variant="outline" size="sm" onClick={onLift}>
        Cabut pembekuan
      </Button>
    </>
  );
}

const frozenMetaOf = (item: ReportQueueFrozen): string => {
  if (item.frozenWithFraudOf === null) return item.institutionDisplayName;
  return `${item.institutionDisplayName} · ${FROZEN_AUTOMATICALLY_WORDS}`;
};

function FrozenCompetitionCard({
  item,
  now,
  onLift,
  onFraudCancel,
}: {
  item: ReportQueueFrozen;
  now: Date;
  onLift: () => void;
  onFraudCancel: () => void;
}) {
  const staffNoteRows =
    item.frozenReason === null ? [] : [{ label: "Catatan staf", value: item.frozenReason }];
  return (
    <QueueCard
      title={item.title}
      meta={frozenMetaOf(item)}
      titleNote={
        item.frozenWithFraudOf === null
          ? null
          : `Ikut dibekukan karena penipuan pada “${item.frozenWithFraudOf.title}”.`
      }
      headerAside={<DeadlineDates startedAt={item.frozenAt} dueAt={item.decisionDueAt} />}
      main={
        <>
          <DeadlineProgressBar startedAt={item.frozenAt} dueAt={item.decisionDueAt} now={now} />
          {staffNoteRows.length === 0 && item.reports.length === 0 ? null : (
            <div className="queue-card-parts">
              {staffNoteRows.length === 0 ? null : (
                <DetailList rows={staffNoteRows} layout="stacked" className="queue-card-facts" />
              )}
              {item.reports.length === 0 ? null : (
                <div className="stack-xs">
                  <ReportList reports={item.reports} />
                </div>
              )}
            </div>
          )}
          <ContactRows
            competitionId={item.competitionId}
            contacts={item.contacts}
            canRemove={!item.viewerConflicted}
          />
          {item.workspaceSuspended ? (
            <Feedback tone="warning">{WORKSPACE_SUSPENDED_LINE}</Feedback>
          ) : null}
          {item.transferInFlight ? (
            <Feedback tone="warning">{TRANSFER_IN_FLIGHT_LINE}</Feedback>
          ) : null}
        </>
      }
      status={
        <>
          <WaitingBadge overdue={item.overdue} label={deadlineLabelOf(item.decisionDueAt, now)} />
          {item.nameCheckPending ? (
            <span className="status-badge" data-status="closing">
              {NAME_CHECK_PENDING_BADGE}
            </span>
          ) : null}
        </>
      }
      statusUnderMetaOnPhone
      actions={
        <FrozenCompetitionActions item={item} onLift={onLift} onFraudCancel={onFraudCancel} />
      }
    />
  );
}

function ReportSection({
  title,
  emptySentence,
  isEmpty,
  children,
}: {
  title: string;
  emptySentence: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title="Antrean sudah bersih"
          description={emptySentence}
        />
      ) : (
        <ul className="stack-md">{children}</ul>
      )}
    </section>
  );
}

// The staff Laporan queue: open reports grouped by competition and the frozen competitions, each
// decided through its own route.
// The two lists of the Laporan queue, each on its own page.
export type ReportQueueSection = "groups" | "frozen";

export function ReportQueue({ section }: { section?: ReportQueueSection } = {}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, setPage, pageSize, changePageSize } = useServerPagedRows(QUEUE_PAGE_SIZE);
  const queueUrl =
    section === undefined
      ? QUEUE_URL
      : `${QUEUE_URL}?${new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) })}`;

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  const fetchReportQueue = useCallback(async (): Promise<ReportQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        addToast({ type: "error", message: QUEUE_LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as {
        reportQueue: ReportQueueItems;
        total?: number;
      };
      return { items: payload.reportQueue, total: payload.total ?? 0 };
    } catch {
      addToast({ type: "error", message: QUEUE_LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast, queueUrl]);

  const reload = useCallback(async () => {
    setQueue({ status: "loading" });
    const loaded = await fetchReportQueue();
    setQueue(queueStateOf(loaded, queueUrl));
  }, [fetchReportQueue, queueUrl, setQueue]);

  useEffect(() => {
    let active = true;
    void fetchReportQueue().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchReportQueue, queueUrl]);

  const sendDecision = useCallback(
    async (decision: DecisionRequest): Promise<ModalOutcome> => {
      try {
        const response = await fetch(decision.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(decision.body),
        });
        if (!response.ok) {
          return { ok: false, message: await decisionRefusalOf(response, decision.fallback) };
        }
        const answer: unknown = await response.json().catch(() => null);
        addToast({ type: "success", message: decision.successMessageOf(answer) });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR_MESSAGE };
      }
    },
    [addToast, reload],
  );

  const openClose = (group: ReportQueueGroup) => {
    openModal({
      title: "Tutup laporan ini?",
      wide: true,
      formId: CLOSE_FORM_ID,
      body: (
        <DecisionForm
          formId={CLOSE_FORM_ID}
          sentence={CLOSE_SENTENCE}
          warning={null}
          needsGuideline={false}
          showsOrganizerHelp={false}
          onSubmit={(_guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(group.competitionId, "reports/close"),
              body: { reportIds: reportIdsOf(group.reports), note },
              successMessageOf: () => CLOSED_MESSAGE,
              fallback: DECISION_FALLBACK.close,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Tutup laporan", variant: "primary" }],
    });
  };

  const openFreeze = (group: ReportQueueGroup) => {
    openModal({
      title: "Bekukan lomba ini?",
      wide: true,
      formId: FREEZE_FORM_ID,
      body: (
        <DecisionForm
          formId={FREEZE_FORM_ID}
          sentence={FREEZE_SENTENCE}
          warning={null}
          needsGuideline
          showsOrganizerHelp
          onSubmit={(guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(group.competitionId, "freeze"),
              body: { reportIds: reportIdsOf(group.reports), guidelineItem, note },
              successMessageOf: () => FROZEN_MESSAGE,
              fallback: DECISION_FALLBACK.freeze,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Bekukan", variant: "primary", tone: "danger" }],
    });
  };

  const openRepostTakedown = (group: ReportQueueGroup) => {
    openModal({
      title: "Turunkan repost ini?",
      wide: true,
      formId: REPOST_TAKEDOWN_FORM_ID,
      body: (
        <RepostTakedownNoteForm
          formId={REPOST_TAKEDOWN_FORM_ID}
          sentence={REPOST_TAKEDOWN_SENTENCE}
          fixedLinksHelp={STAFF_TAKEDOWN_LINKS_HELP}
          onSubmit={(note) =>
            sendDecision({
              url: `${REPOSTS_URL}/${encodeURIComponent(group.competitionId)}/moderation-takedown`,
              body: { note },
              successMessageOf: () => REPOST_TAKEN_DOWN_MESSAGE,
              fallback: DECISION_FALLBACK.repostTakedown,
            })
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Turunkan repost", variant: "primary", tone: "danger" },
      ],
    });
  };

  const openLift = (item: ReportQueueFrozen) => {
    const liftSuccessMessageOf = (answer: unknown): string => {
      const dateCheckRequired = (answer as { dateCheckRequired?: boolean } | null)
        ?.dateCheckRequired;
      return dateCheckRequired === true ? LIFTED_WAITING_MESSAGE : LIFTED_MESSAGE;
    };
    openModal({
      title: "Cabut pembekuan?",
      wide: true,
      formId: LIFT_FORM_ID,
      body: (
        <DecisionForm
          formId={LIFT_FORM_ID}
          sentence={LIFT_SENTENCE}
          warning={null}
          needsGuideline={false}
          showsOrganizerHelp
          onSubmit={(_guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(item.competitionId, "unfreeze"),
              body: { note },
              successMessageOf: liftSuccessMessageOf,
              fallback: DECISION_FALLBACK.lift,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Cabut pembekuan", variant: "primary" }],
    });
  };

  const openFraudCancel = (item: ReportQueueFrozen) => {
    openModal({
      title: "Batalkan lomba karena penipuan?",
      wide: true,
      formId: FRAUD_FORM_ID,
      body: (
        <DecisionForm
          formId={FRAUD_FORM_ID}
          sentence={FRAUD_SENTENCE}
          warning={item.transferInFlight ? TRANSFER_IN_FLIGHT_LINE : null}
          needsGuideline
          showsOrganizerHelp
          onSubmit={(guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(item.competitionId, "fraud-cancel"),
              body: { reportIds: openReportIdsOf(item.reports), guidelineItem, note },
              successMessageOf: () => FRAUD_CANCELLED_MESSAGE,
              fallback: DECISION_FALLBACK.fraud,
            })
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Batalkan karena penipuan", variant: "primary", tone: "danger" },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat antrean laporan"
      >
        <Skeleton variant="media" />
        <Skeleton variant="media" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (queue.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        title="Antrean belum dapat dimuat"
        description="Muat ulang untuk mencoba lagi."
        action={{ label: "Muat ulang", onSelect: () => void reload() }}
      />
    );
  }

  const { groups, frozen } = queue.items;
  const now = queue.loadedAt;
  // A decision can empty the last page of a list, so the list steps back to the page before it.
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  if (shownCount === 0 && page > 1) {
    setPage(page - 1);
    return null;
  }
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: ReportQueueSection): boolean => section === undefined || section === list;

  return (
    <div className="stack-md">
      {shows("groups") ? (
        <ReportSection
          title={NEW_REPORTS_HEADING}
          emptySentence={NO_REPORTS_MESSAGE}
          isEmpty={groups.length === 0}
        >
          {groups.map((group) => (
            <ReportGroupCard
              key={group.competitionId}
              group={group}
              now={now}
              onClose={() => openClose(group)}
              onFreeze={() => openFreeze(group)}
              onTakeDownRepost={() => openRepostTakedown(group)}
            />
          ))}
        </ReportSection>
      ) : null}
      {shows("frozen") ? (
        <ReportSection
          title={FROZEN_HEADING}
          emptySentence={NO_FROZEN_MESSAGE}
          isEmpty={frozen.length === 0}
        >
          {frozen.map((item) => (
            <FrozenCompetitionCard
              key={item.competitionId}
              item={item}
              now={now}
              onLift={() => openLift(item)}
              onFraudCancel={() => openFraudCancel(item)}
            />
          ))}
        </ReportSection>
      ) : null}
      {section === undefined ? null : (
        <TablePaging
          label="Halaman antrean laporan"
          className="card-list-paging"
          firstIndex={(page - 1) * pageSize}
          shownCount={shownCount}
          total={queue.total}
          page={page}
          totalPages={queuePageCountOf(queue.total, pageSize)}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={changePageSize}
        />
      )}
    </div>
  );
}
