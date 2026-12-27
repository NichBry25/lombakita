"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Feedback, IconButton, InfoHint } from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  ContactRowsEditor,
  EMPTY_CONTACT_ROW,
  type ContactRowValues,
} from "@/components/competitions/contact-rows-editor";
import {
  describePartLoadFailure,
  useColleagueRefusal,
  useCompetitionEditorPart,
  useSharedEditedAt,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { readColleagueChange } from "@/components/institution/competition-colleague-change";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import {
  formatContactPhone,
  MAX_COMPETITION_CONTACTS,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { sessionFetch } from "@/lib/session/session-fetch";

type ContactsLoad = {
  editedAt: string | null;
  contacts: CompetitionContactView[];
  isDraft: boolean;
  suggestion: { mobileNumber: string | null } | null;
};

type ContactsWords = (typeof COMPETITION_SECTION_WORDS)[AppLanguage]["contacts"];

const hostedContactLabelsOf = (words: ContactsWords) => ({
  name: () => words.nameLabel,
  phone: () => words.phoneLabel,
  role: () => words.roleLabel,
});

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
  language: AppLanguage,
): string | null => {
  const words = wordsIn(COMPETITION_SECTION_WORDS, language).contacts;
  const [, positionText, key] = field.split(".");
  const row = sentRows[Number(positionText)];
  if (!row) return null;
  if (key === "phone") {
    return reason === "contact_number_removed" ? words.phoneRemoved : words.phoneInvalid;
  }
  if (key === "name") {
    return trimmedLengthOf(row.name) === 0 ? words.nameRequired : words.nameTooLong;
  }
  if (key === "roleLabel") {
    return trimmedLengthOf(row.roleLabel) === 0 ? words.roleRequired : words.roleTooLong;
  }
  return null;
};

type SaveRefusal = { message: string; fieldErrors: RepostFieldErrors };

const readRefusal = async (
  response: Response,
  sentRows: ContactRowValues[],
  language: AppLanguage,
): Promise<SaveRefusal> => {
  const words = wordsIn(COMPETITION_SECTION_WORDS, language).contacts;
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
      ? words.tooMany
      : fieldMessageOf(field, reason, sentRows, language);
    if (message !== null) {
      return { message, fieldErrors: { [isListRefusal ? "contacts" : field]: message } };
    }
  }
  const message = errorMessageFor(code, words.saveRefusals, words.saveFallback, language);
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
  const language = useLanguage();
  const sectionWords = useWords(COMPETITION_SECTION_WORDS);
  const words = sectionWords.contacts;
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

  // When the stored list was last edited, as of the read that filled the rows.
  const [editedAt, keepEditedAt] = useSharedEditedAt("contacts");

  const loadContacts = useCallback(async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const response = await fetch(contactsUrl, { cache: "no-store", credentials: "include" });
      if (!response.ok) return false;
      const loaded = (await response.json()) as ContactsLoad;
      setIsDraft(loaded.isDraft);
      showRows(initialRowsOf(loaded));
      keepEditedAt(loaded.editedAt);
      setHasLoaded(true);
      return true;
    } catch {
      // The failure shows below.
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [contactsUrl, showRows, keepEditedAt]);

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

  const { latestReadFailed, refusedForColleague } = useColleagueRefusal(loadContacts, keepEditedAt);

  const sendContacts = async (
    sentRows: ContactRowValues[],
    seenEditedAt: string | null,
  ): Promise<CompetitionPartSaveResult> => {
    try {
      const response = await sessionFetch(expectedUserId, contactsUrl, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contacts: sentRows, seenEditedAt }),
      });
      if (!response.ok) {
        const colleagueChange = await readColleagueChange(response);
        if (colleagueChange !== null) {
          return refusedForColleague(words.saveFallback, colleagueChange, (refusedEditedAt) =>
            sendContacts(sentRows, refusedEditedAt),
          );
        }
        const refusal = await readRefusal(response, sentRows, language);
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
      return { ok: false, errorMessage: words.networkFailed };
    }
  };

  const saveContacts = () => sendContacts(rows, editedAt);

  useCompetitionEditorPart("contact", isDirty, saveContacts, words.partLabel);

  return (
    <section className="content-section stack-md" aria-labelledby="competition-contacts-heading">
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id="competition-contacts-heading" className="section-title">
            {words.heading}
          </h2>
          <InfoHint text={words.hint} />
        </span>
        {hasLoaded && !isLoading && rows.length < MAX_COMPETITION_CONTACTS ? (
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label={words.addName}
            onClick={() => setRows([...rows, EMPTY_CONTACT_ROW])}
          />
        ) : null}
      </div>

      {latestReadFailed ? (
        <Feedback tone="error">{describePartLoadFailure("contact", language)}</Feedback>
      ) : null}

      {isLoading ? (
        <p className="muted-copy">{sectionWords.loading}</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("contact", language)}</Feedback>
      ) : (
        <div className="stack-md">
          <ContactRowsEditor
            rows={rows}
            errors={errors}
            onChange={setRows}
            idPrefix="competition-contact"
            phoneAndRoleRequired
            labels={hostedContactLabelsOf(words)}
          />
          {/* The consent stays in view, last in the section, so nothing above it moves when it shows. */}
          <p className="form-help">{isDraft ? words.draftNotice : words.liveNotice}</p>
        </div>
      )}
    </section>
  );
};
