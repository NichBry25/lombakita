"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
import {
  StaffTextLanguageNote,
  useStaffTextLanguageNoteId,
} from "@/components/admin/staff-text-language-note";
import { joinIds } from "@/components/reposts/repost-field-controls";
import { getAppRoleLabel } from "@/lib/access/role-labels";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { MODERATION_WORDS } from "@/lib/language/words/moderation-words";
import { STAFF_INSTITUTION_WORDS } from "@/lib/language/words/staff-institution-words";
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

const moderationWordsIn = (language: AppLanguage) => wordsIn(MODERATION_WORDS, language);

// What runs after a wait or inside an effect reads the language from here, so a change of language
// loads nothing again.
function useLanguageRef() {
  const language = useLanguage();
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  return languageRef;
}

async function readError(res: Response, fallback: string, language: AppLanguage): Promise<string> {
  const data = await res.json().catch(() => null);
  const code = typeof data?.error?.code === "string" ? data.error.code : null;
  return errorMessageFor(code, moderationWordsIn(language).refusals, fallback, language);
}

function NoteRow({ note, onSaved }: { note: NoteItem; onSaved: () => void }) {
  const { addToast } = useToast();
  const words = useWords(MODERATION_WORDS).notes;
  const language = useLanguage();
  const languageRef = useLanguageRef();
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
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).notes.saveFailed;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      setEditing(false);
      onSaved();
    } catch {
      const message = moderationWordsIn(languageRef.current).notes.saveNetworkFailed;
      addToast({ type: "error", message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="moderation-note-row">
      {editing ? (
        <div className="moderation-note-edit">
          <FormInput
            aria-label={words.editFieldName}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
          />
          <Button variant="outline" loading={busy} onClick={() => void save()}>
            {words.saveButton}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setEditing(false);
              setEditText(note.note);
            }}
          >
            {words.cancelButton}
          </Button>
        </div>
      ) : (
        <div className="moderation-note-content">
          <span>{note.note}</span>
          <span className="record-meta data-text">
            — {shownStoredText(note.createdByName ?? note.createdById, language)} ·{" "}
            <LocalDate value={note.createdAt} format="numericDateTime" />
          </span>
          <IconButton
            icon="edit"
            variant="outline"
            label={words.editButtonName}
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

// What the server adds to a refusal of the deletion, so its sentence can be worded here.
type DeidentifyRefusalDetails = {
  institutionSlugs?: unknown;
  teamCount?: unknown;
  filesDeleted?: unknown;
};

const isKeyOf = <Words extends object>(
  words: Words,
  key: string,
): key is Extract<keyof Words, string> => Object.hasOwn(words, key);

/** The sentence worded from the detail of a refusal, or null when the answer has no such detail. */
const detailedDeidentifyRefusalOf = (
  code: string,
  details: DeidentifyRefusalDetails,
  language: AppLanguage,
): string | null => {
  const words = moderationWordsIn(language).deidentify;
  if (code === "deidentify_retry") {
    return details.filesDeleted === true ? words.refusals.deidentify_commit_failed : null;
  }
  if (code === "deidentify_team_captain") {
    const { teamCount } = details;
    return typeof teamCount === "number" ? words.teamCaptainRefusal(teamCount) : null;
  }
  if (!isKeyOf(words.institutionRefusals, code)) return null;
  const { institutionSlugs } = details;
  if (!Array.isArray(institutionSlugs) || institutionSlugs.length === 0) return null;
  return words.institutionRefusals[code](institutionSlugs.map(String));
};

async function readDeidentifyError(res: Response, language: AppLanguage): Promise<string> {
  const { refusals, undetailedRefusals, fallback } = moderationWordsIn(language).deidentify;
  try {
    const data = await res.json();
    const code = typeof data?.error?.code === "string" ? data.error.code : "";
    const message = typeof data?.error?.message === "string" ? data.error.message : "";

    const detailed = detailedDeidentifyRefusalOf(code, data?.error?.details ?? {}, language);
    if (detailed !== null) return detailed;
    if (isKeyOf(undetailedRefusals, code)) return undetailedRefusals[code](message || fallback);

    return errorMessageFor(code, refusals, fallback, language);
  } catch {
    return fallback;
  }
}

function RecruiterTierAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(MODERATION_WORDS).levelRaise;
  const languageRef = useLanguageRef();

  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const elevate = async (): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/recruiter-tier`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tier: ELEVATION_TARGET_TIER }),
      });
      if (!res.ok) {
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).levelRaise.fallback;
        return { ok: false, message: await readError(res, fallback, language) };
      }
      const data = await res.json();
      const { alreadyFull, done } = moderationWordsIn(languageRef.current).levelRaise;
      addToast({ type: "success", message: data?.changed === false ? alreadyFull : done });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: moderationWordsIn(languageRef.current).networkFailed };
    }
  };

  return (
    <Button
      onClick={() =>
        openModal({
          title: words.title,
          body: words.body,
          actions: [
            { label: words.dismissButton },
            { label: words.confirmButton, variant: "primary", onClick: elevate },
          ],
        })
      }
    >
      {words.openButton}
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
  const { trustRemoval: words, refusals } = useWords(MODERATION_WORDS);
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={HOST_TRUST_REMOVAL_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>{words.sentence}</p>
      <FormField>
        <FormLabel htmlFor="host-trust-removal-reason" required>
          {words.reasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="host-trust-removal-reason"
          value={reason}
          maxLength={HOST_TRUST_REASON_MAX_LENGTH}
          rows={3}
          aria-describedby={joinIds("host-trust-removal-reason-help", languageNoteId)}
          error={showsReasonError ? refusals.reason_required : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="form-help" id="host-trust-removal-reason-help">
          {words.reasonHelp}
        </p>
        <StaffTextLanguageNote id={languageNoteId} />
      </FormField>
    </form>
  );
}

function HostTrustRemovalAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(MODERATION_WORDS).trustRemoval;
  const languageRef = useLanguageRef();

  // The reason pop-up shows the waiting and the failure, so this reports an outcome.
  const removeTrust = async (reason: string): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/host-trust-removal`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).trustRemoval.fallback;
        return { ok: false, message: await readError(res, fallback, language) };
      }
      const message = moderationWordsIn(languageRef.current).trustRemoval.done;
      addToast({ type: "success", message });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: moderationWordsIn(languageRef.current).networkFailed };
    }
  };

  return (
    <Button
      variant="outline"
      tone="danger"
      onClick={() =>
        openModal({
          title: words.title(account.username),
          wide: true,
          alert: true,
          formId: HOST_TRUST_REMOVAL_FORM_ID,
          body: <HostTrustRemovalForm onSubmit={removeTrust} />,
          actions: [
            { label: words.dismissButton },
            { label: words.confirmButton, variant: "primary", tone: "danger" },
          ],
        })
      }
      aria-label={words.buttonName}
    >
      {words.button}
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
  const words = useWords(MODERATION_WORDS).deidentify;
  const language = useLanguage();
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
      <p className="queue-card-meta">{`${account.email} · ${getAppRoleLabel(account.appRole, language)}`}</p>
      <Feedback tone="warning">{words.warning(account.username)}</Feedback>
      <FormField>
        <FormLabel htmlFor="deidentify-confirm-username" required>
          {words.confirmUsernameLabel} <strong>{account.username}</strong>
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
          {words.reasonLabel}
        </FormLabel>
        <FormInput
          id="deidentify-reason"
          value={reason}
          autoComplete="off"
          maxLength={500}
          placeholder={words.reasonPlaceholder}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </form>
  );
}

function DeidentifyAction({ account, onDone }: { account: UserResult; onDone: () => void }) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(MODERATION_WORDS).deidentify;
  const languageRef = useLanguageRef();

  const deidentify = async (confirmUsername: string, reason: string): Promise<ModalOutcome> => {
    try {
      const res = await fetch(`/api/platform-ops/accounts/${account.id}/deidentify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmUsername, reason }),
      });
      if (!res.ok) {
        return { ok: false, message: await readDeidentifyError(res, languageRef.current) };
      }
      const data = await res.json();
      const { done } = moderationWordsIn(languageRef.current).deidentify;
      addToast({ type: "success", message: done(data?.objectsDeleted ?? 0) });
      onDone();
      return { ok: true };
    } catch {
      return { ok: false, message: moderationWordsIn(languageRef.current).networkFailed };
    }
  };

  return (
    <Button
      variant="outline"
      tone="danger"
      aria-label={words.buttonName}
      onClick={() =>
        openModal({
          title: words.title(account.name ?? `@${account.username}`),
          wide: true,
          alert: true,
          formId: DEIDENTIFY_FORM_ID,
          body: <DeidentifyForm account={account} onSubmit={deidentify} />,
          actions: [
            { label: words.dismissButton },
            { label: words.confirmButton, variant: "primary", tone: "danger" },
          ],
        })
      }
    >
      {words.button}
    </Button>
  );
}

function NotesPanel({
  target,
}: {
  target: { targetUserId?: string; targetInstitutionId?: string };
}) {
  const { addToast } = useToast();
  const words = useWords(MODERATION_WORDS).notes;
  const languageRef = useLanguageRef();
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
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).notes.loadFailed;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      const data = await res.json();
      setNotes(data.notes ?? []);
    } catch {
      const message = moderationWordsIn(languageRef.current).notes.loadNetworkFailed;
      addToast({ type: "error", message });
    }
  }, [query, addToast, languageRef]);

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
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).notes.addFailed;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      setNoteInput("");
      await load();
    } catch {
      const message = moderationWordsIn(languageRef.current).notes.addNetworkFailed;
      addToast({ type: "error", message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="moderation-column" aria-labelledby={`${query}-notes-heading`}>
      <h3 id={`${query}-notes-heading`} className="moderation-column-heading">
        {words.heading}
      </h3>
      <div className="moderation-inline-form">
        <FormInput
          placeholder={words.newPlaceholder}
          aria-label={words.newName}
          value={noteInput}
          onChange={(e) => setNoteInput(e.target.value)}
        />
        <Button variant="outline" loading={busy} onClick={() => void addNote()}>
          {words.saveButton}
        </Button>
      </div>
      {notes.length === 0 ? (
        <p className="record-meta">{words.empty}</p>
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

// The tone of the button is chosen by its Indonesian label, whichever language is shown.
function ActionForm({
  indonesianLabel,
  words,
  onSubmit,
}: {
  indonesianLabel: "Tangguhkan" | "Cabut penangguhan" | "Pulihkan";
  words: {
    button: string;
    reasonFieldName: string;
    reasonPlaceholder: string;
    effectLine?: string;
  };
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const effectLineId = useId();
  return (
    <>
      {words.effectLine ? (
        <p className="record-meta" id={effectLineId}>
          {words.effectLine}
        </p>
      ) : null}
      <div className="moderation-inline-form">
        <FormInput
          placeholder={words.reasonPlaceholder}
          aria-label={words.reasonFieldName}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button
          variant={indonesianLabel === "Tangguhkan" ? "outline" : "primary"}
          loading={busy}
          aria-describedby={words.effectLine ? effectLineId : undefined}
          onClick={async () => {
            setBusy(true);
            try {
              await onSubmit(reason);
            } finally {
              setBusy(false);
            }
          }}
        >
          {words.button}
        </Button>
      </div>
    </>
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
  const words = useWords(MODERATION_WORDS).suspension;
  const placeClassName = `moderation-status-${place}`;
  if (suspendedAt) {
    return (
      <span className={`status-badge ${placeClassName}`} data-status="closing">
        {words.suspended}
      </span>
    );
  }
  return (
    <span className={`status-badge ${placeClassName}`} data-status="open">
      {words.active}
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
  const words = useWords(MODERATION_WORDS).suspension;
  const language = useLanguage();
  if (!suspendedAt) return null;
  const shownReason = reason === null ? words.noReason : shownStoredText(reason, language);
  return <p className="record-meta">{words.reasonLine(shownReason)}</p>;
}

const isOpsAccount = (account: UserResult): boolean =>
  account.appRole === "platform_ops" || account.appRole === "finance_ops";

const isTrustedHost = (account: UserResult): boolean =>
  account.recruiterVerificationTier === ELEVATION_TARGET_TIER;

function UserMeta({ account }: { account: UserResult }) {
  const words = useWords(MODERATION_WORDS).userSearch;
  const language = useLanguage();
  return (
    <span className="moderation-meta">
      <span>{account.email}</span>
      <span className="status-badge">{getAppRoleLabel(account.appRole, language)}</span>
      {isTrustedHost(account) && account.status !== "deactivated" ? (
        <span className="status-badge" data-status="verified">
          <Icon name="check" size="sm" aria-hidden="true" />
          <span className="sr-only">{words.trustedMark}</span>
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
  const languageRef = useLanguageRef();
  const [result, setResult] = useState<UserResult | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (result && isOpsAccount(result)) {
      const language = languageRef.current;
      const roleLabel = getAppRoleLabel(result.appRole, language);
      const message = moderationWordsIn(language).userSearch.opsAccountNotice(roleLabel);
      addToast({ type: "error", message });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const lookup = async (email: string) => {
    setResult(null);
    setSearching(true);
    try {
      const res = await fetch(`/api/platform-ops/users/lookup?email=${encodeURIComponent(email)}`);
      if (!res.ok) {
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).userSearch.fallback;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      const data = await res.json();
      setResult(data.user);
    } catch {
      const message = moderationWordsIn(languageRef.current).networkFailed;
      addToast({ type: "error", message });
    } finally {
      setSearching(false);
    }
  };

  return { result, searching, lookup, clear: () => setResult(null) };
}

function useInstitutionLookup(slug: string): SearchState<InstitutionResult> {
  const { addToast } = useToast();
  const languageRef = useLanguageRef();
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
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).institutionSearch.fallback;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      const data = await res.json();
      setResult(data.institution);
    } catch {
      const message = moderationWordsIn(languageRef.current).networkFailed;
      addToast({ type: "error", message });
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
  const languageRef = useLanguageRef();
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
        const language = languageRef.current;
        const fallback = moderationWordsIn(language).competitionSearch.fallback;
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      const data = await res.json();
      setResult(data.competition);
    } catch {
      const message = moderationWordsIn(languageRef.current).networkFailed;
      addToast({ type: "error", message });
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
  const words = useWords(MODERATION_WORDS).search;
  return (
    <Button type="submit" loading={searching}>
      {words.button}
    </Button>
  );
}

// A search card is a form, so Enter in any of its fields runs the search as its button does.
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
    kind: "",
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
  const words = useWords(MODERATION_WORDS).userSearch;
  const suggestionsInLanguage = suggestions.map((suggestion) => ({
    ...suggestion,
    kind: words.suggestionKind,
  }));

  return (
    <SearchSuggest
      label={words.fieldLabel}
      placeholder={words.fieldPlaceholder}
      value={email}
      onValueChange={onEmailChange}
      suggestions={suggestionsInLanguage}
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
  const words = useWords(MODERATION_WORDS).institutionSearch;
  return (
    <SearchForm onSearch={() => void search.lookup()}>
      <FormLabel htmlFor="institution-lookup-slug" required>
        {words.fieldLabel}
      </FormLabel>
      <div className="moderation-search-row">
        <SearchInput
          id="institution-lookup-slug"
          value={slug}
          onChange={(e) => onSlugChange(e.target.value)}
          placeholder={words.fieldPlaceholder}
          aria-label={words.fieldName}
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
  const words = useWords(MODERATION_WORDS).competitionSearch;
  return (
    <SearchForm onSearch={() => void search.lookup()}>
      <div className="moderation-search-row">
        <FormField>
          <FormLabel htmlFor="competition-lookup-institution" required>
            {words.institutionSlugLabel}
          </FormLabel>
          <SearchInput
            id="competition-lookup-institution"
            value={institutionSlug}
            onChange={(e) => onInstitutionSlugChange(e.target.value)}
            placeholder={words.institutionSlugPlaceholder}
            aria-label={words.institutionSlugName}
          />
        </FormField>
        <FormField>
          <FormLabel htmlFor="competition-lookup-slug" required>
            {words.competitionSlugLabel}
          </FormLabel>
          <SearchInput
            id="competition-lookup-slug"
            value={competitionSlug}
            onChange={(e) => onCompetitionSlugChange(e.target.value)}
            placeholder={words.competitionSlugPlaceholder}
            aria-label={words.competitionSlugName}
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
  const words = useWords(MODERATION_WORDS);
  const isActiveAccount = account.status !== "deactivated";
  const showsSuspension = !isOpsAccount(account) && isActiveAccount;

  return (
    <section className="moderation-column" aria-labelledby="user-status-heading">
      <h3 id="user-status-heading" className="moderation-column-heading">
        {words.userSearch.statusHeading}
      </h3>
      <SuspensionReasonLine suspendedAt={account.suspendedAt} reason={account.suspensionReason} />
      {showsSuspension ? (
        account.suspendedAt ? (
          <ActionForm
            indonesianLabel="Cabut penangguhan"
            words={words.userActions.unsuspend}
            onSubmit={(reason) => onSuspensionAction("unsuspend", reason)}
          />
        ) : (
          <ActionForm
            indonesianLabel="Tangguhkan"
            words={words.userActions.suspend}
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
  const words = useWords(MODERATION_WORDS);
  if (!showsTierElevation && !showsTrustRemoval) return null;

  return (
    <div className="moderation-setting-rows">
      {showsTierElevation ? (
        <SettingRow
          title={words.levelRaise.rowTitle}
          action={<RecruiterTierAction account={account} onDone={onChanged} />}
        />
      ) : null}
      {showsTrustRemoval ? (
        <SettingRow
          title={words.trustRemoval.rowTitle}
          description={words.trustRemoval.rowDescription}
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
  const words = useWords(MODERATION_WORDS);
  const language = useLanguage();
  const languageRef = useLanguageRef();

  const runAction = async (action: "suspend" | "unsuspend", reason: string) => {
    try {
      const res = await fetch(`/api/platform-ops/users/${account.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const language = languageRef.current;
        const { fallback } = moderationWordsIn(language).userActions[action];
        addToast({ type: "error", message: await readError(res, fallback, language) });
        return;
      }
      const { done } = moderationWordsIn(languageRef.current).userActions[action];
      addToast({ type: "success", message: done });
      await onLookupAgain();
    } catch {
      const message = moderationWordsIn(languageRef.current).networkFailed;
      addToast({ type: "error", message });
    }
  };

  const canDelete = !isOpsAccount(account) && account.status !== "deactivated";

  return (
    <QueueCard
      as="section"
      title={
        account.name === null ? words.userSearch.noName : shownStoredText(account.name, language)
      }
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
            <p className="moderation-setting-title">{words.deidentify.rowTitle}</p>
            <p className="record-meta">{words.deidentify.rowDescription}</p>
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

const verificationLabelOf = (institution: InstitutionResult, language: AppLanguage): string =>
  wordsIn(STAFF_INSTITUTION_WORDS, language).list.statusNames[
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
  const router = useRouter();
  const words = useWords(MODERATION_WORDS);
  const language = useLanguage();
  const verificationLabel = verificationLabelOf(institution, language);
  const languageRef = useLanguageRef();

  const runAction = async (action: "suspend" | "reinstate", reason: string) => {
    try {
      const res = await fetch(`/api/platform-ops/institutions/${institution.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const language = languageRef.current;
        const { fallback } = moderationWordsIn(language).institutionActions[action];
        const message = await readError(res, fallback, language);
        addToast({ type: "error", message });
        return;
      }
      const { done } = moderationWordsIn(languageRef.current).institutionActions[action];
      addToast({ type: "success", message: done });
      // The page reads the list of competitions still frozen on the server.
      if (action === "reinstate") router.refresh();
      await onLookupAgain();
    } catch {
      const message = moderationWordsIn(languageRef.current).networkFailed;
      addToast({ type: "error", message });
    }
  };

  return (
    <QueueCard
      as="section"
      title={shownStoredText(institution.name, language)}
      meta={
        <span className="moderation-meta">
          <span>{institution.slug}</span>
          <span className="status-badge">{verificationLabel}</span>
          <SuspensionStatusPill suspendedAt={institution.suspendedAt} place="meta-row" />
        </span>
      }
      titleNote={words.institutionSearch.ownerLine(
        institution.ownerName ?? "—",
        institution.ownerEmail ?? "—",
      )}
      headerAside={
        <SuspensionStatusPill suspendedAt={institution.suspendedAt} place="header-aside" />
      }
      main={
        <div className="moderation-columns">
          <section className="moderation-column" aria-labelledby="institution-status-heading">
            <h3 id="institution-status-heading" className="moderation-column-heading">
              {words.institutionSearch.statusHeading}
            </h3>
            <SuspensionReasonLine
              suspendedAt={institution.suspendedAt}
              reason={institution.suspensionReason}
            />
            {institution.suspendedAt ? (
              <ActionForm
                indonesianLabel="Pulihkan"
                words={words.institutionActions.reinstate}
                onSubmit={(reason) => runAction("reinstate", reason)}
              />
            ) : (
              <ActionForm
                indonesianLabel="Tangguhkan"
                words={words.institutionActions.suspend}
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
  const words = useWords(MODERATION_WORDS).competitionSearch;
  const language = useLanguage();
  return (
    <QueueCard
      as="section"
      title={competition.title}
      meta={shownStoredText(competition.institutionName, language)}
      main={
        <section className="moderation-column" aria-labelledby="competition-removal-heading">
          <h3 id="competition-removal-heading" className="moderation-column-heading">
            {words.removalsHeading}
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
  const words = useWords(MODERATION_WORDS);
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
      label: words.userSearch.tabName,
      panel: <UserSearchForm email={email} onEmailChange={setEmail} search={userSearch} />,
    },
    {
      id: "institusi",
      label: words.institutionSearch.tabName,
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
      label: words.competitionSearch.tabName,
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
          label={words.search.tabListName}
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
