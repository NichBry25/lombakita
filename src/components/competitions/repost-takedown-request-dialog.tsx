"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  ChoiceCard,
  FormError,
  FormField,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextareaWithLimit,
  Icon,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import {
  COMPETITION_REQUEST_WORDS,
  type TakedownWords,
} from "@/lib/language/words/competition-request-words";
import { readErrorCode } from "@/lib/session/session-fetch";

const TAKEDOWN_FORM_ID = "repost-takedown-request-form";
const REASON_MAX_LENGTH = 1000;
const REQUESTER_EMAIL_MAX_LENGTH = 254;
const RATE_LIMITED_STATUS = 429;

const takedownErrorCopyOf = (words: TakedownWords): Partial<Record<string, string>> => ({
  repost_not_found: words.repostGone,
  repost_invalid_value: words.invalidValue,
  repost_takedown_contact_required: words.contactMissing,
  repost_takedown_contact_mismatch: words.contactMismatch,
});

type RequestScope = "whole_listing" | "own_contact_only";

export type TakedownRequestContact = { id: string; name: string; roleLabel: string | null };

type TakedownRequestInput = {
  requesterEmail: string;
  reason: string;
  scope: RequestScope;
  contactId: string | null;
};

type TakedownFormProps = {
  contacts: TakedownRequestContact[];
  onSubmit: (input: TakedownRequestInput) => Promise<ModalOutcome>;
};

// The pop-up footer submits this form. A missing field shows its error and sends nothing.
function TakedownRequestForm({ contacts, onSubmit }: TakedownFormProps) {
  const runModalTask = useModalTask();
  const words = useWords(COMPETITION_REQUEST_WORDS).takedown;
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<RequestScope | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedEmail = email.trim();
  const trimmedReason = reason.trim();
  const showsEmailError = hasTriedToSubmit && trimmedEmail.length === 0;
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;
  const showsScopeError = hasTriedToSubmit && scope === null;
  const showsContactError = hasTriedToSubmit && scope === "own_contact_only" && contactId === null;
  // A refused submit moves focus to the first field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const chooseScope = (next: RequestScope) => {
    setScope(next);
    if (next === "whole_listing") setContactId(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    const isContactMissing = scope === "own_contact_only" && contactId === null;
    if (trimmedEmail === "" || trimmedReason === "" || scope === null || isContactMissing) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    const input = { requesterEmail: trimmedEmail, reason: trimmedReason, scope, contactId };
    void runModalTask(() => onSubmit(input));
  };

  return (
    <form id={TAKEDOWN_FORM_ID} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{words.lead}</p>
      <FormField>
        <FormLabel htmlFor="repost-takedown-email" required>
          {words.emailLabel}
        </FormLabel>
        <FormInput
          id="repost-takedown-email"
          type="email"
          autoComplete="email"
          maxLength={REQUESTER_EMAIL_MAX_LENGTH}
          value={email}
          aria-invalid={showsEmailError ? true : undefined}
          aria-describedby={showsEmailError ? "repost-takedown-email-error" : undefined}
          onChange={(event) => setEmail(event.target.value)}
        />
        {showsEmailError ? (
          <FormError id="repost-takedown-email-error">{words.emailMissing}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="repost-takedown-reason" required>
          {words.reasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="repost-takedown-reason"
          value={reason}
          maxLength={REASON_MAX_LENGTH}
          rows={4}
          error={showsReasonError ? words.reasonMissing : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabelText as="p" id="repost-takedown-scope-label" required>
          {words.scopeGroupLabel}
        </FormLabelText>
        <div
          role="radiogroup"
          aria-labelledby="repost-takedown-scope-label"
          aria-invalid={showsScopeError ? true : undefined}
          aria-describedby={showsScopeError ? "repost-takedown-scope-error" : undefined}
          tabIndex={-1}
          className="stack-sm"
        >
          <ChoiceCard
            title={words.wholeListingChoice}
            selected={scope === "whole_listing"}
            onSelect={() => chooseScope("whole_listing")}
          />
          <ChoiceCard
            title={words.ownContactChoice}
            selected={scope === "own_contact_only"}
            disabled={contacts.length === 0}
            onSelect={() => chooseScope("own_contact_only")}
          />
        </div>
        {showsScopeError ? (
          <FormError id="repost-takedown-scope-error">{words.scopeMissing}</FormError>
        ) : null}
      </FormField>
      {scope === "own_contact_only" ? (
        <FormField>
          <FormLabelText as="p" id="repost-takedown-contact-label" required>
            {words.contactGroupLabel}
          </FormLabelText>
          <div
            role="radiogroup"
            aria-labelledby="repost-takedown-contact-label"
            aria-invalid={showsContactError ? true : undefined}
            aria-describedby={showsContactError ? "repost-takedown-contact-error" : undefined}
            tabIndex={-1}
            className="stack-sm"
          >
            {contacts.map((contact) => (
              <ChoiceCard
                key={contact.id}
                title={contact.name}
                description={contact.roleLabel ?? undefined}
                selected={contactId === contact.id}
                onSelect={() => setContactId(contact.id)}
              />
            ))}
          </div>
          {showsContactError ? (
            <FormError id="repost-takedown-contact-error">{words.contactMissing}</FormError>
          ) : null}
        </FormField>
      ) : null}
    </form>
  );
}

const refusalMessageOf = async (
  response: Response,
  words: TakedownWords,
  language: AppLanguage,
): Promise<string> => {
  if (response.status === RATE_LIMITED_STATUS) return words.rateLimited;
  const code = await readErrorCode(response);
  return errorMessageFor(code, takedownErrorCopyOf(words), words.sendFailed, language);
};

// The requester may be signed out and the request acts on no account, so this posts with plain
// fetch and sends no expected-user header. A refusal stays inside the pop-up.
export function RepostTakedownRequestButton({
  competitionId,
  contacts,
}: {
  competitionId: string;
  contacts: TakedownRequestContact[];
}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const words = useWords(COMPETITION_REQUEST_WORDS).takedown;
  const language = useLanguage();
  const { requestNotSent } = useWords(SHARED_REFUSAL_WORDS);

  const sendRequest = async (input: TakedownRequestInput): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`/api/v1/reposts/${competitionId}/takedown-requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok)
        return { ok: false, message: await refusalMessageOf(response, words, language) };
      addToast({ type: "success", message: words.sent });
      return { ok: true };
    } catch {
      return { ok: false, message: requestNotSent };
    }
  };

  const openRequest = () => {
    openModal({
      title: words.requestAction,
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: <TakedownRequestForm contacts={contacts} onSubmit={sendRequest} />,
      actions: [{ label: words.cancel }, { label: words.send, variant: "primary" }],
    });
  };

  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      leadingIcon={<Icon name="trash" size="sm" />}
      onClick={openRequest}
    >
      {words.requestAction}
    </Button>
  );
}
