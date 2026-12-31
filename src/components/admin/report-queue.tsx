"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { FROZEN_LIST_PATH } from "@/app/admin/host-checks/queue-sections";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
  IconButtonLink,
  SelectField,
  Skeleton,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { competitionReportReasonLabelsOf } from "@/lib/competitions/competition-freeze-copy";
import { formatContactPhone } from "@/lib/competitions/competition-contacts";
import { competitionGuidelinesIn } from "@/lib/competitions/competition-guidelines";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { REPORT_QUEUE_WORDS } from "@/lib/language/words/report-queue-words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import type { CompetitionReportReason } from "@/server/competitions/competition-report-core";
import { DeadlineDates, DeadlineProgressBar } from "./deadline-bar";
import { EmptyValue } from "./empty-value";
import { QueueCard } from "./queue-card";
import { deadlineLabelOf, waitingDaysOf, waitingLabelOf } from "./queue-waiting";
import { RepostTakedownNoteForm } from "./repost-takedown-queue";
import { StaffTextLanguageNote, useStaffTextLanguageNoteId } from "./staff-text-language-note";
import { WaitingBadge } from "./waiting-badge";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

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
  decisionDueAt: string | null;
  overdue: boolean;
  frozenReason: string | null;
  transferInFlight: boolean;
  nameCheckPending: boolean;
  workspaceSuspended: boolean;
  frozenWithFraudOf: { competitionId: string; title: string } | null;
  frozenWithSuspension: boolean;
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

const reportWordsIn = (language: AppLanguage) => wordsIn(REPORT_QUEUE_WORDS, language);

const guidelineOptionsOf = (language: AppLanguage) =>
  competitionGuidelinesIn(language).map(({ code, text }) => ({ value: code, label: text }));

const queueStateOf = (loaded: ReportQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

const decisionRefusalOf = async (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  return errorMessageFor(
    payload?.error?.code,
    reportWordsIn(language).refusals,
    fallback,
    language,
  );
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
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  const [guidelineItem, setGuidelineItem] = useState("");
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const showsGuidelineError = hasTriedToSubmit && needsGuideline && guidelineItem === "";
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();
  const noteId = showsOrganizerHelp ? languageNoteId : undefined;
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
            {words.guidelineLabel}
          </FormLabel>
          <SelectField
            id={GUIDELINE_FIELD_ID}
            label={words.guidelineLabel}
            required
            options={guidelineOptionsOf(language)}
            value={guidelineItem}
            onChange={setGuidelineItem}
            aria-invalid={showsGuidelineError}
            aria-describedby={showsGuidelineError ? GUIDELINE_ERROR_ID : undefined}
          />
          {showsGuidelineError ? (
            <FormError id={GUIDELINE_ERROR_ID}>{words.guidelineMissing}</FormError>
          ) : null}
        </FormField>
      ) : null}
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID} required>
          {words.noteLabel}
        </FormLabel>
        {showsOrganizerHelp ? <FormHelp>{words.noteToOrganizerHelp}</FormHelp> : null}
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={DECISION_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? words.noteMissing : undefined}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby={noteId}
        />
        <StaffTextLanguageNote id={noteId} />
      </FormField>
    </form>
  );
}

const reportPairRowsOf = (report: ReportQueueReport, language: AppLanguage) => {
  const labels = reportWordsIn(language).reportFacts;
  const reason = competitionReportReasonLabelsOf(language)[report.reason];
  return [
    { label: labels.reason, value: reason },
    { label: labels.date, value: <LocalDate value={report.createdAt} format="shortDate" /> },
    ...(report.reporterEmail === null
      ? []
      : [{ label: labels.reporter, value: report.reporterEmail }]),
    ...(report.note === null
      ? []
      : [{ label: labels.note, value: shownStoredText(report.note, language) }]),
  ];
};

function ReportPairRows({ reports }: { reports: ReportQueueReport[] }) {
  const language = useLanguage();
  return (
    <div className="queue-card-pair-rows">
      {reports.map((report) => (
        <DetailList
          key={report.id}
          rows={reportPairRowsOf(report, language)}
          layout="stacked"
          className="queue-card-facts queue-card-pairs"
        />
      ))}
    </div>
  );
}

const newReportMetaOf = (group: ReportQueueGroup, language: AppLanguage): string => {
  const reportCount = reportWordsIn(language).reportCount(group.reports.length);
  const institutionName = shownStoredText(group.institutionDisplayName, language);
  return `${institutionName} \u00B7 ${reportCount}`;
};

function ReportList({ reports }: { reports: ReportQueueReport[] }) {
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  if (reports.length === 0) return null;
  const reasonLabels = competitionReportReasonLabelsOf(language);
  return (
    <>
      <p className="muted-copy">{words.reportCount(reports.length)}</p>
      <ul className="stack-xs">
        {reports.map((report) => (
          <li key={report.id}>
            <p>
              <strong>{reasonLabels[report.reason]}</strong>
              {" · "}
              <LocalDate value={report.createdAt} format="shortDate" />
            </p>
            {report.reporterEmail === null ? null : (
              <p className="muted-copy">{words.reporterLine(report.reporterEmail)}</p>
            )}
            {report.note === null ? null : <p>{shownStoredText(report.note, language)}</p>}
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
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  const [shown, setShown] = useState(contacts);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const removeContact = async (contactId: string) => {
    setRemovingId(contactId);
    try {
      const response = await fetch(contactRemoveUrlOf(competitionId, contactId), {
        method: "POST",
      });
      if (!response.ok) {
        const fallback = words.removeContactFailed;
        const message = await decisionRefusalOf(response, fallback, language);
        addToast({ type: "error", message });
        return;
      }
      setShown((current) => current.filter((contact) => contact.id !== contactId));
    } catch {
      addToast({ type: "error", message: words.removeContactFailed });
    } finally {
      setRemovingId(null);
    }
  };

  if (shown.length === 0) return <EmptyValue />;
  return (
    <ul className="stack-xs" aria-label={words.contactsName}>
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
              {words.removeContactButton}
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
  const words = useWords(REPORT_QUEUE_WORDS);
  const canEdit = group.channel === "staff_repost" && group.claimedAt === null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        {words.closeButton}
      </Button>
      {canEdit ? (
        <IconButtonLink
          href={`/admin/reposts/${encodeURIComponent(group.competitionId)}`}
          icon="edit"
          variant="outline"
          label={words.editName(group.title)}
          className="panel-icon-button"
        />
      ) : null}
      <Button type="button" variant="outline" tone="danger" size="sm" onClick={onTakeDown}>
        {words.takeDownButton}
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
  const words = useWords(REPORT_QUEUE_WORDS);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        {words.closeButton}
      </Button>
      {group.competitionState === "live" ? (
        <Button type="button" variant="outline" tone="danger" size="sm" onClick={onFreeze}>
          {words.freezeButton}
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
  const words = useWords(REPORT_QUEUE_WORDS);
  if (group.viewerConflicted) return <Feedback tone="info">{words.viewerConflicted}</Feedback>;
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
  const words = useWords(REPORT_QUEUE_WORDS);
  if (contacts.length === 0) return null;
  return (
    <DetailList
      rows={[
        {
          label: words.contactsName,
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
  const words = useWords(REPORT_QUEUE_WORDS);
  return (
    <>
      {group.competitionState === "live" ? null : (
        <p>{words.competitionStates[group.competitionState]}</p>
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
const titleHrefOf = (group: ReportQueueGroup, language: AppLanguage): string | undefined => {
  if (group.channel === "staff_repost") {
    return `/admin/reposts/${encodeURIComponent(group.competitionId)}`;
  }
  if (!group.isPubliclyVisible) return undefined;
  const institutionSlug = encodeURIComponent(group.institutionSlug);
  const competitionSlug = encodeURIComponent(group.competitionSlug);
  return addressInLanguage(language, `/competitions/${institutionSlug}/${competitionSlug}`);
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
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  const waitingDays = waitingDaysOf(group.oldestOpenAt, now);
  return (
    <QueueCard
      title={group.title}
      titleHref={titleHrefOf(group, language)}
      meta={
        group.reports.length === 0
          ? shownStoredText(group.institutionDisplayName, language)
          : newReportMetaOf(group, language)
      }
      headerAside={group.reports.length === 0 ? null : <ReportPairRows reports={group.reports} />}
      main={hasReportGroupMain(group) ? <ReportGroupMain group={group} /> : null}
      status={
        <>
          <WaitingBadge
            overdue={group.overdue}
            label={waitingLabelOf(group.overdue, waitingDays, language)}
          />
          <p>
            {words.receivedLead}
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
  const words = useWords(REPORT_QUEUE_WORDS);
  if (item.viewerConflicted) return <Feedback tone="info">{words.viewerConflicted}</Feedback>;
  const cancelButton = (
    <Button
      type="button"
      variant="outline"
      tone="danger"
      size="sm"
      leadingIcon={<Icon name="close" />}
      onClick={onFraudCancel}
    >
      {words.fraudButton}
    </Button>
  );
  if (item.workspaceSuspended) return cancelButton;
  return (
    <>
      <div className="queue-card-destructive">{cancelButton}</div>
      <Button type="button" variant="outline" size="sm" onClick={onLift}>
        {words.liftButton}
      </Button>
    </>
  );
}

const frozenMetaOf = (item: ReportQueueFrozen, language: AppLanguage): string => {
  const institutionName = shownStoredText(item.institutionDisplayName, language);
  const wasFrozenAutomatically = item.frozenWithFraudOf !== null || item.frozenWithSuspension;
  if (!wasFrozenAutomatically) return institutionName;
  return `${institutionName} · ${reportWordsIn(language).frozenAutomatically}`;
};

// A freeze with no decision date reads as the other waiting entries do: the days it has waited and
// the date it began.
function FrozenCompetitionStatus({ item, now }: { item: ReportQueueFrozen; now: Date }) {
  const language = useLanguage();
  const deadlineWords = useWords(STAFF_FRAME_WORDS).deadline;
  if (item.decisionDueAt !== null) {
    const label = deadlineLabelOf(item.decisionDueAt, now, language);
    return <WaitingBadge overdue={item.overdue} label={label} />;
  }
  const waitingDays = waitingDaysOf(item.frozenAt, now);
  return (
    <>
      <WaitingBadge
        overdue={item.overdue}
        label={waitingLabelOf(item.overdue, waitingDays, language)}
      />
      <p>
        {deadlineWords.frozenLead}
        <strong>
          <LocalDate value={item.frozenAt} format="shortDate" />
        </strong>
      </p>
    </>
  );
}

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
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  const staffNoteRows =
    item.frozenReason === null ? [] : [{ label: words.staffNoteLabel, value: item.frozenReason }];
  return (
    <QueueCard
      title={item.title}
      meta={frozenMetaOf(item, language)}
      titleNote={
        item.frozenWithFraudOf === null
          ? null
          : words.frozenWithFraudOf(item.frozenWithFraudOf.title)
      }
      headerAside={
        item.decisionDueAt === null ? null : (
          <DeadlineDates startedAt={item.frozenAt} dueAt={item.decisionDueAt} />
        )
      }
      main={
        <>
          {item.decisionDueAt === null ? null : (
            <DeadlineProgressBar startedAt={item.frozenAt} dueAt={item.decisionDueAt} now={now} />
          )}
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
            <Feedback tone="warning">{words.workspaceSuspended}</Feedback>
          ) : null}
          {item.transferInFlight ? (
            <Feedback tone="warning">{words.transferInFlight}</Feedback>
          ) : null}
        </>
      }
      status={
        <>
          <FrozenCompetitionStatus item={item} now={now} />
          {item.nameCheckPending ? (
            <span className="status-badge" data-status="closing">
              {words.nameCheckPending}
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
  const words = useWords(REPORT_QUEUE_WORDS);
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title={words.emptyTitle}
          description={emptySentence}
        />
      ) : (
        <ul className="stack-md">{children}</ul>
      )}
    </section>
  );
}

const queueUrlOf = (
  section: ReportQueueSection | undefined,
  page: number,
  pageSize: number,
  institutionSlug: string | undefined,
): string => {
  if (section === undefined) return QUEUE_URL;
  const params = new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) });
  if (institutionSlug !== undefined) params.set("institution", institutionSlug);
  return `${QUEUE_URL}?${params}`;
};

// The staff Laporan queue: open reports grouped by competition and the frozen competitions, each
// decided through its own route.
// The two lists of the Laporan queue, each on its own page.
export type ReportQueueSection = "groups" | "frozen";

export function ReportQueue({
  section,
  institutionSlug,
}: {
  section?: ReportQueueSection;
  // Narrows the list of frozen competitions to those of this institution.
  institutionSlug?: string;
} = {}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const router = useRouter();
  const language = useLanguage();
  const words = useWords(REPORT_QUEUE_WORDS);
  // The loader reads the language from here, so a change of language does not load the queue again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    queue.status === "ready" ? queue.total : null,
  );
  const queueUrl = queueUrlOf(section, page, pageSize, institutionSlug);

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  const fetchReportQueue = useCallback(async (): Promise<ReportQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        const message = reportWordsIn(languageRef.current).loadFailed;
        addToast({ type: "error", message });
        return null;
      }
      const payload = (await response.json()) as {
        reportQueue: ReportQueueItems;
        total?: number;
      };
      return { items: payload.reportQueue, total: payload.total ?? 0 };
    } catch {
      const message = reportWordsIn(languageRef.current).loadConnectionFailed;
      addToast({ type: "error", message });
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
          const { fallback } = decision;
          const message = await decisionRefusalOf(response, fallback, languageRef.current);
          return { ok: false, message };
        }
        const answer: unknown = await response.json().catch(() => null);
        addToast({ type: "success", message: decision.successMessageOf(answer) });
        void reload();
        // Other staff pages read what a decision changes on the server, and the browser keeps them.
        router.refresh();
        return { ok: true };
      } catch {
        return { ok: false, message: reportWordsIn(languageRef.current).networkFailed };
      }
    },
    [addToast, reload, router],
  );

  const openClose = (group: ReportQueueGroup) => {
    openModal({
      title: words.close.title(group.reports.length),
      wide: true,
      formId: CLOSE_FORM_ID,
      body: (
        <DecisionForm
          formId={CLOSE_FORM_ID}
          sentence={words.close.sentence}
          warning={null}
          needsGuideline={false}
          showsOrganizerHelp={false}
          onSubmit={(_guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(group.competitionId, "reports/close"),
              body: { reportIds: reportIdsOf(group.reports), note },
              successMessageOf: () => words.close.done(group.reports.length),
              fallback: words.close.fallback,
            })
          }
        />
      ),
      actions: [{ label: words.goBackButton }, { label: words.closeButton, variant: "primary" }],
    });
  };

  const openFreeze = (group: ReportQueueGroup) => {
    openModal({
      title: words.freeze.title,
      wide: true,
      formId: FREEZE_FORM_ID,
      body: (
        <DecisionForm
          formId={FREEZE_FORM_ID}
          sentence={words.freeze.sentence}
          warning={null}
          needsGuideline
          showsOrganizerHelp
          onSubmit={(guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(group.competitionId, "freeze"),
              body: { reportIds: reportIdsOf(group.reports), guidelineItem, note },
              successMessageOf: () => words.freeze.done,
              fallback: words.freeze.fallback,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.freezeButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openRepostTakedown = (group: ReportQueueGroup) => {
    openModal({
      title: words.repostTakedown.title,
      wide: true,
      formId: REPOST_TAKEDOWN_FORM_ID,
      body: (
        <RepostTakedownNoteForm
          formId={REPOST_TAKEDOWN_FORM_ID}
          sentence={words.repostTakedown.sentence}
          isReadOutsideStaff={group.channel === "manual_repost"}
          fixedLinksHelp={words.repostTakedown.linksHelp}
          onSubmit={(note) =>
            sendDecision({
              url: `${REPOSTS_URL}/${encodeURIComponent(group.competitionId)}/moderation-takedown`,
              body: { note },
              successMessageOf: () => words.repostTakedown.done,
              fallback: words.repostTakedown.fallback,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.takeDownButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openLift = (item: ReportQueueFrozen) => {
    const liftSuccessMessageOf = (answer: unknown): string => {
      const dateCheckRequired = (answer as { dateCheckRequired?: boolean } | null)
        ?.dateCheckRequired;
      return dateCheckRequired === true ? words.lift.doneWaiting : words.lift.done;
    };
    openModal({
      title: words.lift.title,
      wide: true,
      formId: LIFT_FORM_ID,
      body: (
        <DecisionForm
          formId={LIFT_FORM_ID}
          sentence={words.lift.sentence}
          warning={null}
          needsGuideline={false}
          showsOrganizerHelp
          onSubmit={(_guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(item.competitionId, "unfreeze"),
              body: { note },
              successMessageOf: liftSuccessMessageOf,
              fallback: words.lift.fallback,
            })
          }
        />
      ),
      actions: [{ label: words.goBackButton }, { label: words.liftButton, variant: "primary" }],
    });
  };

  const openFraudCancel = (item: ReportQueueFrozen) => {
    openModal({
      title: words.fraud.title,
      wide: true,
      formId: FRAUD_FORM_ID,
      body: (
        <DecisionForm
          formId={FRAUD_FORM_ID}
          sentence={words.fraud.sentence}
          warning={item.transferInFlight ? words.transferInFlight : null}
          needsGuideline
          showsOrganizerHelp
          onSubmit={(guidelineItem, note) =>
            sendDecision({
              url: decisionUrlOf(item.competitionId, "fraud-cancel"),
              body: { reportIds: openReportIdsOf(item.reports), guidelineItem, note },
              successMessageOf: () => words.fraud.done,
              fallback: words.fraud.fallback,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.fraudButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label={words.loadingName}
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
        title={words.failedTitle}
        description={words.failedDescription}
        action={{ label: words.reloadButton, onSelect: () => void reload() }}
      />
    );
  }

  const { groups, frozen } = queue.items;
  const now = queue.loadedAt;
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: ReportQueueSection): boolean => section === undefined || section === list;

  return (
    <div className="stack-md">
      {institutionSlug === undefined ? null : (
        <p className="search-result-line" role="status">
          {words.frozenOfInstitution(institutionSlug)}
          <ButtonLink href={FROZEN_LIST_PATH} variant="link" size="sm">
            {words.showAll}
          </ButtonLink>
        </p>
      )}
      {shows("groups") ? (
        <ReportSection
          title={words.newHeading}
          emptySentence={words.noReports}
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
          title={words.frozenHeading}
          emptySentence={words.noFrozen}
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
          label={words.pagingName}
          className="card-list-paging"
          {...pagingPropsFor(shownCount)}
        />
      )}
    </div>
  );
}
