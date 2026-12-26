"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Feedback, IconButton, InfoHint } from "@/components/ui";
import {
  ContactRowsEditor,
  EMPTY_CONTACT_ROW,
  type ContactRowValues,
} from "@/components/competitions/contact-rows-editor";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import {
  formatContactPhone,
  MAX_COMPETITION_CONTACTS,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_ROLE_LENGTH,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";

type ContactsLoad = {
  contacts: CompetitionContactView[];
  isDraft: boolean;
  suggestion: { mobileNumber: string | null } | null;
};

const DRAFT_NOTICE =
  "Dengan menerbitkan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.";
const LIVE_NOTICE =
  "Dengan menyimpan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.";
const SAVE_FALLBACK = "Kontak gagal disimpan. Coba lagi.";
export const COMPETITION_CONTACTS_HINT = `Orang yang bisa dihubungi peserta, sebanyak-banyaknya ${MAX_COMPETITION_CONTACTS}. Nomor tampil di halaman lomba dan membuka WhatsApp.`;

const CONTACTS_REQUIRED_MESSAGE = "Tambahkan minimal satu kontak panitia.";
const TOO_MANY_CONTACTS_MESSAGE = `Maksimal ${MAX_COMPETITION_CONTACTS} kontak panitia.`;
const NAME_REQUIRED_MESSAGE = "Nama kontak wajib diisi.";
const NAME_TOO_LONG_MESSAGE = `Nama kontak terlalu panjang. Maksimal ${MAX_CONTACT_NAME_LENGTH} karakter.`;
const ROLE_REQUIRED_MESSAGE = "Peran kontak wajib diisi.";
const ROLE_TOO_LONG_MESSAGE = `Peran kontak terlalu panjang. Maksimal ${MAX_CONTACT_ROLE_LENGTH} karakter.`;
const PHONE_INVALID_MESSAGE =
  "Nomor belum valid. Tulis nomor dengan awalan 0, 62, atau kode negara dengan tanda +, misalnya 0812 3456 7890.";
const PHONE_REMOVED_MESSAGE =
  "Nomor ini sudah dihapus atas permintaan pemiliknya dan tidak dapat ditampilkan lagi.";

const SAVE_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_host_check_pending: HOST_CHECK_PENDING_LOCK_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
  competition_not_found: "Lomba tidak ditemukan.",
  competition_invalid_payload:
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_contacts_required: CONTACTS_REQUIRED_MESSAGE,
};

const HOSTED_CONTACT_LABELS = {
  name: () => "Nama",
  phone: () => "WhatsApp atau telepon",
  role: () => "Peran",
};

const toRowValues = (contacts: CompetitionContactView[]): ContactRowValues[] =>
  contacts.map((contact) => ({
    name: contact.name,
    phone: formatContactPhone(contact.phone),
    roleLabel: contact.roleLabel,
  }));

// Equal for two lists that differ only in the outer spaces of their fields, which the server drops.
const outerTrimmedKeyOf = (rows: ContactRowValues[]): string =>
  JSON.stringify(rows, (_key, value) => (typeof value === "string" ? value.trim() : value));

// A draft that has no contact yet starts with one row holding the sign-up number, which is not
// saved until the host saves it.
const initialRowsOf = (loaded: ContactsLoad): ContactRowValues[] => {
  if (loaded.contacts.length > 0) return toRowValues(loaded.contacts);
  const suggestedPhone = loaded.suggestion?.mobileNumber ?? "";
  return [{ ...EMPTY_CONTACT_ROW, phone: suggestedPhone }];
};

const trimmedLengthOf = (value: string): number => value.trim().length;

// The sentence for a refused field. The server names the field and one code for every reason, so a
// name or role is told apart by what was sent.
const fieldMessageOf = (
  field: string,
  reason: string | null,
  sentRows: ContactRowValues[],
): string | null => {
  const [, positionText, key] = field.split(".");
  const row = sentRows[Number(positionText)];
  if (!row) return null;
  if (key === "phone") {
    return reason === "contact_number_removed" ? PHONE_REMOVED_MESSAGE : PHONE_INVALID_MESSAGE;
  }
  if (key === "name") {
    return trimmedLengthOf(row.name) === 0 ? NAME_REQUIRED_MESSAGE : NAME_TOO_LONG_MESSAGE;
  }
  if (key === "roleLabel") {
    return trimmedLengthOf(row.roleLabel) === 0 ? ROLE_REQUIRED_MESSAGE : ROLE_TOO_LONG_MESSAGE;
  }
  return null;
};

type SaveRefusal = { message: string; fieldErrors: RepostFieldErrors };

const readRefusal = async (
  response: Response,
  sentRows: ContactRowValues[],
): Promise<SaveRefusal> => {
  let code: string | null = null;
  let field: string | null = null;
  let reason: string | null = null;
  try {
    const body = await response.json();
    code = typeof body?.error?.code === "string" ? body.error.code : null;
    const fields = body?.error?.details?.fields;
    field = Array.isArray(fields) && typeof fields[0] === "string" ? fields[0] : null;
    reason = typeof body?.error?.details?.reason === "string" ? body.error.details.reason : null;
  } catch {
    // An unreadable body shows the fallback sentence.
  }
  if (code === "competition_contacts_invalid" && field !== null) {
    const isListRefusal = field === `contacts.${MAX_COMPETITION_CONTACTS}`;
    const message = isListRefusal
      ? TOO_MANY_CONTACTS_MESSAGE
      : fieldMessageOf(field, reason, sentRows);
    if (message !== null) {
      return { message, fieldErrors: { [isListRefusal ? "contacts" : field]: message } };
    }
  }
  const message = errorMessageFor(code, SAVE_COPY, SAVE_FALLBACK);
  const isListRefusal = code === "competition_contacts_required";
  return { message, fieldErrors: isListRefusal ? { contacts: message } : {} };
};

export const CompetitionContactsEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const [rows, setRows] = useState<ContactRowValues[]>([]);
  // Read when a save answers, because the save function holds only the rows it sent.
  const rowsOnScreenRef = useRef(rows);
  useLayoutEffect(() => {
    rowsOnScreenRef.current = rows;
  });
  const [baselineKey, setBaselineKey] = useState("[]");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  const [isDraft, setIsDraft] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const contactsUrl = `/api/v1/competitions/${encodeURIComponent(competitionId)}/contacts`;

  const showRows = useCallback((next: ContactRowValues[]) => {
    setRows(next);
    setBaselineKey(JSON.stringify(next));
    setErrors({});
  }, []);

  const loadContacts = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(contactsUrl, { cache: "no-store", credentials: "include" });
      if (!response.ok) return;
      const loaded = (await response.json()) as ContactsLoad;
      setIsDraft(loaded.isDraft);
      showRows(initialRowsOf(loaded));
      setHasLoaded(true);
    } catch {
      // The failure shows in place of the fields, below.
    } finally {
      setIsLoading(false);
    }
  }, [contactsUrl, showRows]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  const isDirty = JSON.stringify(rows) !== baselineKey;

  // Moves the baseline to what is saved now. The rows on screen are replaced only when nothing was
  // typed, added or removed since they were sent. A null list is an answer without a usable one.
  const applySavedContacts = async (
    sentRows: ContactRowValues[],
    storedContacts: CompetitionContactView[] | null,
  ) => {
    const sentKey = JSON.stringify(sentRows);
    const isUnchangedSinceSent = JSON.stringify(rowsOnScreenRef.current) === sentKey;
    if (storedContacts === null) {
      // The baseline moves before the reload, so a reload that fails leaves nothing to send again.
      setBaselineKey(sentKey);
      setErrors({});
      if (isUnchangedSinceSent) await loadContacts();
      return;
    }
    const storedRows = toRowValues(storedContacts);
    const isStoredAsSent = outerTrimmedKeyOf(storedRows) === outerTrimmedKeyOf(sentRows);
    if (isUnchangedSinceSent && !isStoredAsSent) return showRows(storedRows);
    // The rows on screen stay. Untouched ones are saved as they are, outer spaces included.
    setBaselineKey(isUnchangedSinceSent ? sentKey : JSON.stringify(storedRows));
    setErrors({});
  };

  const saveContacts = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows;
    try {
      const response = await sessionFetch(expectedUserId, contactsUrl, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contacts: sentRows }),
      });
      if (!response.ok) {
        const refusal = await readRefusal(response, sentRows);
        setErrors(refusal.fieldErrors);
        return { ok: false, errorMessage: refusal.message };
      }
      const answer = (await response.json().catch(() => null)) as {
        contacts?: CompetitionContactView[];
      } | null;
      const storedContacts = Array.isArray(answer?.contacts) ? answer.contacts : null;
      await applySavedContacts(sentRows, storedContacts);
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: NETWORK_ERROR_MESSAGE };
    }
  };

  useCompetitionEditorPart("contact", isDirty, saveContacts, "Kontak panitia");

  return (
    <section className="content-section stack-md" aria-labelledby="competition-contacts-heading">
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id="competition-contacts-heading" className="section-title">
            Kontak panitia
          </h2>
          <InfoHint text={COMPETITION_CONTACTS_HINT} />
        </span>
        {hasLoaded && !isLoading && rows.length < MAX_COMPETITION_CONTACTS ? (
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label="Tambah kontak"
            onClick={() => setRows([...rows, EMPTY_CONTACT_ROW])}
          />
        ) : null}
      </div>

      {isLoading ? (
        <p className="muted-copy">Memuat…</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("contact", "id")}</Feedback>
      ) : (
        <div className="stack-md">
          <ContactRowsEditor
            rows={rows}
            errors={errors}
            onChange={setRows}
            idPrefix="competition-contact"
            phoneAndRoleRequired
            labels={HOSTED_CONTACT_LABELS}
          />
          {/* The consent stays in view, last in the section, so nothing above it moves when it shows. */}
          <p className="form-help">{isDraft ? DRAFT_NOTICE : LIVE_NOTICE}</p>
        </div>
      )}
    </section>
  );
};
