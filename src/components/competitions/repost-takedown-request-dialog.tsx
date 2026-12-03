"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { readErrorCode } from "@/lib/session/session-fetch";

const TAKEDOWN_FORM_ID = "repost-takedown-request-form";
const REASON_MAX_LENGTH = 1000;
const REQUESTER_EMAIL_MAX_LENGTH = 254;
const RATE_LIMITED_STATUS = 429;

const SENT_MESSAGE = "Permintaan terkirim. Tim Lombakita akan memeriksa dan membalas lewat email.";
const RATE_LIMITED_MESSAGE = "Terlalu banyak permintaan. Coba lagi nanti.";
const FALLBACK_MESSAGE = "Permintaan gagal dikirim. Coba lagi.";
const EMAIL_MISSING_MESSAGE = "Isi email yang bisa kami hubungi.";
const REASON_MISSING_MESSAGE = "Isi alasan, maksimal 1000 karakter.";
const SCOPE_MISSING_MESSAGE = "Pilih apa yang ingin diturunkan.";
const CONTACT_MISSING_MESSAGE = "Pilih kontak yang ingin dihapus.";

const TAKEDOWN_ERROR_COPY: Partial<Record<string, string>> = {
  repost_not_found: "Repost ini sudah tidak tayang.",
  repost_invalid_value: "Periksa lagi isian kamu.",
  repost_takedown_contact_required: CONTACT_MISSING_MESSAGE,
  repost_takedown_contact_mismatch: "Kontak tidak ditemukan di lomba ini.",
};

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
      <p>
        Permintaan dibaca tim Lombakita. Kami membalas lewat email dan tidak menampilkan email kamu
        di halaman lomba.
      </p>
      <FormField>
        <FormLabel htmlFor="repost-takedown-email" required>
          Email kamu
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
          <FormError id="repost-takedown-email-error">{EMAIL_MISSING_MESSAGE}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="repost-takedown-reason" required>
          Alasan
        </FormLabel>
        <FormTextareaWithLimit
          id="repost-takedown-reason"
          value={reason}
          maxLength={REASON_MAX_LENGTH}
          rows={4}
          error={showsReasonError ? REASON_MISSING_MESSAGE : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      <FormField>
        <FormLabelText as="p" id="repost-takedown-scope-label" required>
          Yang diminta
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
            title="Turunkan seluruh repost"
            selected={scope === "whole_listing"}
            onSelect={() => chooseScope("whole_listing")}
          />
          <ChoiceCard
            title="Hapus kontak saya saja"
            selected={scope === "own_contact_only"}
            disabled={contacts.length === 0}
            onSelect={() => chooseScope("own_contact_only")}
          />
        </div>
        {showsScopeError ? (
          <FormError id="repost-takedown-scope-error">{SCOPE_MISSING_MESSAGE}</FormError>
        ) : null}
      </FormField>
      {scope === "own_contact_only" ? (
        <FormField>
          <FormLabelText as="p" id="repost-takedown-contact-label" required>
            Kontak yang dihapus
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
            <FormError id="repost-takedown-contact-error">{CONTACT_MISSING_MESSAGE}</FormError>
          ) : null}
        </FormField>
      ) : null}
    </form>
  );
}

const refusalMessageOf = async (response: Response): Promise<string> => {
  if (response.status === RATE_LIMITED_STATUS) return RATE_LIMITED_MESSAGE;
  const code = await readErrorCode(response);
  return errorMessageFor(code, TAKEDOWN_ERROR_COPY, FALLBACK_MESSAGE);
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

  const sendRequest = async (input: TakedownRequestInput): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`/api/v1/reposts/${competitionId}/takedown-requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) return { ok: false, message: await refusalMessageOf(response) };
      addToast({ type: "success", message: SENT_MESSAGE });
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
  };

  const openRequest = () => {
    openModal({
      title: "Minta penurunan",
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: <TakedownRequestForm contacts={contacts} onSubmit={sendRequest} />,
      actions: [{ label: "Batal" }, { label: "Kirim permintaan", variant: "primary" }],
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
      Minta penurunan
    </Button>
  );
}
