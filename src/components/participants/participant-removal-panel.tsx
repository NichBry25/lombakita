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
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  PARTICIPANT_REMOVAL_WORDS,
  type ParticipantRemovalWords,
} from "@/lib/language/words/participant-removal-words";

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
  expectedUserId: string;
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
const NEEDS_WHOLE_TEAM_CODE = "team_removal_needs_whole_team";

type RefusalPayload = { error?: { code?: string; message?: string } } | null;

// A code of the removal has a sentence on the page, and a code that any route can send has the
// shared one. An Indonesian page words the rest by the server's message, an English page never does.
const refusalMessageOf = (
  error: { code?: string; message?: string } | undefined,
  words: ParticipantRemovalWords,
  fallback: string,
  language: AppLanguage,
): string => {
  const sentences: Partial<Record<string, string>> = words.refusals;
  const pageSentence = error?.code === undefined ? undefined : sentences[error.code];
  if (pageSentence !== undefined) return words.refusalSentence(pageSentence, error?.message);
  const unlistedSentence = language === "id" ? (error?.message ?? fallback) : fallback;
  return errorMessageFor(error?.code, {}, unlistedSentence, language);
};

const readRefusal = async (
  response: Response,
  words: ParticipantRemovalWords,
  fallback: string,
  language: AppLanguage,
) => {
  const payload = (await response.json().catch(() => null)) as RefusalPayload;
  const message = refusalMessageOf(payload?.error, words, fallback, language);
  return { code: payload?.error?.code ?? null, message };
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
  const words = useWords(PARTICIPANT_REMOVAL_WORDS);
  const language = useLanguage();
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
    setMainActionLabel(removesWholeTeam ? words.removeTeamButton : words.removeButton);
  }, [removesWholeTeam, setMainActionLabel, words]);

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
      <p>{words.explanation(shownStoredText(state.participantName, language))}</p>

      {state.isTeamMember ? (
        <>
          <FormField>
            <FormLabel htmlFor={SCOPE_FIELD_ID} required>
              {words.scopeLabel}
            </FormLabel>
            <SelectField
              id={SCOPE_FIELD_ID}
              label={words.scopeLabel}
              required
              options={[
                { value: "member", label: words.scopes.member },
                { value: "team", label: words.scopes.team },
              ]}
              value={scope}
              onChange={chooseScope}
            />
            <FormHelp>
              {state.teamName === null ? null : (
                <>
                  {words.teamLead}
                  <span className="team-name">{state.teamName}</span>.{" "}
                </>
              )}
              {words.teamWarning}
            </FormHelp>
          </FormField>
          {switchedByRefusal && removesWholeTeam ? (
            <Feedback tone="info">{words.switchedToTeam}</Feedback>
          ) : null}
        </>
      ) : null}

      {asksForNewCaptain ? (
        <FormField>
          <FormLabel htmlFor={CAPTAIN_FIELD_ID} required>
            {words.captainLabel}
          </FormLabel>
          <SelectField
            id={CAPTAIN_FIELD_ID}
            label={words.captainLabel}
            required
            options={state.otherMembers.map((member) => ({
              value: member.userId,
              label: shownStoredText(member.name, language),
            }))}
            value={newCaptainUserId}
            onChange={setNewCaptainUserId}
            aria-invalid={showsCaptainError}
            aria-describedby={showsCaptainError ? CAPTAIN_ERROR_ID : undefined}
          />
          {showsCaptainError ? (
            <FormError id={CAPTAIN_ERROR_ID}>{words.captainMissing}</FormError>
          ) : null}
        </FormField>
      ) : null}

      <FormField>
        <FormLabel htmlFor={REASON_FIELD_ID} required>
          {words.reasonLabel}
        </FormLabel>
        <FormHelp>{words.reasonHelp}</FormHelp>
        <FormTextareaWithLimit
          id={REASON_FIELD_ID}
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          rows={4}
          error={showsReasonError ? words.reasonInvalid : undefined}
          required
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
  );
}

type RemovalTargetProps = Pick<
  PanelProps,
  "expectedUserId" | "institutionSlug" | "competitionId" | "registrationId"
>;

// The two dialogs and the two requests behind them, shared by the participant page and the unmet
// documents list.
function useParticipantRemovalDialogs({
  expectedUserId,
  institutionSlug,
  competitionId,
  registrationId,
}: RemovalTargetProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(PARTICIPANT_REMOVAL_WORDS);
  const language = useLanguage();

  const endpoint = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/removal`;

  const sendRemoval = async (body: RemovalBody): Promise<RemovalAnswer> => {
    try {
      const response = await sessionFetch(expectedUserId, endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response, words, words.removeFailed, language);
        return { outcome: { ok: false, message: refusal.message }, code: refusal.code };
      }
      addToast({ type: "success", message: words.removed });
      router.refresh();
      return { outcome: { ok: true }, code: null };
    } catch {
      return { outcome: { ok: false, message: words.connectionFailed }, code: null };
    }
  };

  const sendUndo = async (): Promise<ModalOutcome> => {
    try {
      const response = await sessionFetch(expectedUserId, `${endpoint}/undo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response, words, words.undoFailed, language);
        return { ok: false, message: refusal.message };
      }
      addToast({ type: "success", message: words.undone });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.connectionFailed };
    }
  };

  const openRemoval = (removable: RemovableState) => {
    openModal({
      title: words.dialogTitle,
      wide: true,
      formId: REMOVE_FORM_ID,
      body: <RemovalForm state={removable} onSubmit={sendRemoval} />,
      actions: [
        { label: words.keepButton },
        { label: words.removeButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openUndo = () => {
    openModal({
      title: words.undoDialog.title,
      body: words.undoDialog.body,
      alert: true,
      actions: [
        { label: words.keepButton },
        { label: words.undoButton, variant: "primary", onClick: sendUndo },
      ],
    });
  };

  return { openRemoval, openUndo };
}

/**
 * The host's removal of one participant, on that participant's page: the action while a removal is
 * allowed, and the reason with the undo while one stands. The server decides every refusal. This
 * only offers what it would accept.
 */
export function ParticipantRemovalPanel({ state, ...target }: PanelProps) {
  const { openRemoval, openUndo } = useParticipantRemovalDialogs(target);
  const words = useWords(PARTICIPANT_REMOVAL_WORDS);

  if (state.kind === "removed") {
    return (
      <section className="page-card" aria-labelledby="participant-removal-heading">
        <div className="page-card-head">
          <h2 id="participant-removal-heading">{words.removedHeading}</h2>
        </div>
        <Feedback tone="warning">
          <span className="data-text">
            <LocalDate value={state.removedAt} format="longDateTime" />
          </span>
          {words.removedReasonLead}
          {state.reason}
        </Feedback>
        {state.canUndo ? (
          <div className="card-actions">
            <Button variant="outline" onClick={openUndo}>
              {words.undoButton}
            </Button>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className="page-card" aria-labelledby="participant-removal-heading">
      <div className="page-card-head">
        <h2 id="participant-removal-heading">{words.cardHeading}</h2>
      </div>
      <p className="muted-copy">{words.cardIntro}</p>
      <div className="card-actions">
        <Button variant="outline" tone="danger" onClick={() => openRemoval(state)}>
          {words.removeButton}
        </Button>
      </div>
    </section>
  );
}
