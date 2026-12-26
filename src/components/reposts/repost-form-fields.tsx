"use client";

import type { ReactNode } from "react";
import { useWords } from "@/components/language/use-words";
import {
  Feedback,
  FormField,
  FormInput,
  FormLabel,
  FormTextarea,
  FormTextareaWithLimit,
  IconButton,
  InfoHint,
} from "@/components/ui";
import {
  ContactRowsEditor,
  EMPTY_CONTACT_ROW,
} from "@/components/competitions/contact-rows-editor";
import {
  RepostChoiceField,
  RepostTextField,
  fieldIdOf,
  helpIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  originalPostLinkIsOptional,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import type { RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import {
  DOKUMEN_LOMBA_HEADING,
  DOKUMEN_LOMBA_HELP_LINE,
} from "@/components/institution/dokumen-lomba-texts";
import { COMPETITION_LOCATION_OPTIONS } from "@/lib/competitions/locations";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { REPOST_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CONTACTS, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE } from "@/lib/reposts/repost-source-fields";

export type RepostSectionProps = {
  values: RepostFormValues;
  errors: RepostFieldErrors;
  onChange: <K extends keyof RepostFormValues>(key: K, value: RepostFormValues[K]) => void;
};

type LombaTextField = keyof Pick<
  RepostFormValues,
  | "title"
  | "organizerDisplayName"
  | "organizerWebsiteUrl"
  | "originalPostUrl"
  | "sourcePlatformOther"
  | "sourceAccount"
  | "sourceTakenOn"
  | "registrationUrl"
  | "guidebookUrl"
  | "registrationStartDate"
  | "eventStartDate"
  | "eventEndDate"
  | "resultAnnouncementDate"
  | "awardingDate"
  | "locationCity"
>;

type LombaTextFieldProps = RepostSectionProps & {
  field: LombaTextField;
  required?: boolean;
  type?: "text" | "url" | "date";
  help?: string;
  inputMode?: "url";
  isLocked?: boolean;
  checkNote?: string;
};

type LombaCheckNotes = RepostCheckNotes["lomba"];

// The one read-only rendering of a field, for the organiser name and the source facts alike.
function LockedField({
  field,
  label,
  value,
  required = false,
}: {
  field: string;
  label: string;
  value: string;
  required?: boolean;
}) {
  return (
    <FormField>
      <FormLabel htmlFor={fieldIdOf(field)} required={required} optional={!required}>
        {label}
      </FormLabel>
      <FormInput id={fieldIdOf(field)} value={value} disabled />
    </FormField>
  );
}

function LombaTextField({
  values,
  errors,
  onChange,
  field,
  required,
  type,
  help,
  inputMode,
  isLocked = false,
  checkNote,
}: LombaTextFieldProps) {
  if (isLocked) {
    return (
      <LockedField
        field={field}
        label={REPOST_FIELD_LABELS[field]}
        value={values[field]}
        required={required}
      />
    );
  }
  return (
    <RepostTextField
      errorKey={field}
      errors={errors}
      label={REPOST_FIELD_LABELS[field]}
      value={values[field]}
      onChange={(value) => onChange(field, value)}
      required={required}
      type={type}
      help={help}
      checkNote={values[field] === "" ? checkNote : undefined}
      inputMode={inputMode}
    />
  );
}

/** One card of the form: its heading, then its fields. */
function FormCard({
  headingId,
  heading,
  hint,
  children,
}: {
  headingId: string;
  heading: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="content-section stack-md" aria-labelledby={headingId}>
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id={headingId}>{heading}</h2>
          {hint ? <InfoHint text={hint} /> : null}
        </span>
      </div>
      {children}
    </section>
  );
}

function SourcePlatformField({
  isLocked,
  ...sectionProps
}: RepostSectionProps & { isLocked: boolean }) {
  const { values, errors, onChange } = sectionProps;
  const { sourcePlatformOptions } = useWords(BRANCH_EDITOR_WORDS);
  if (isLocked) {
    const chosen = sourcePlatformOptions.find((option) => option.value === values.sourcePlatform);
    return (
      <LockedField
        field="sourcePlatform"
        label={REPOST_FIELD_LABELS.sourcePlatform}
        value={chosen?.label ?? ""}
        required
      />
    );
  }
  return (
    <RepostChoiceField
      errorKey="sourcePlatform"
      errors={errors}
      label={REPOST_FIELD_LABELS.sourcePlatform}
      value={values.sourcePlatform}
      onChange={(value) => onChange("sourcePlatform", value)}
      options={sourcePlatformOptions}
      required
    />
  );
}

const CAPTION_HINT =
  "Tempel keterangan dari postingan di sini. Teks ini tidak disimpan di listing.";

function SourceGroup({
  caption,
  onCaptionChange,
  posterPart,
  readingControl,
  areSourceFieldsLocked,
  ...sectionProps
}: RepostSectionProps & {
  caption: string;
  onCaptionChange: (caption: string) => void;
  posterPart: ReactNode;
  readingControl: ReactNode;
  areSourceFieldsLocked: boolean;
}) {
  const { values } = sectionProps;
  const linkIsOptional = originalPostLinkIsOptional(values.sourcePlatform);

  return (
    <FormCard headingId="repost-source-heading" heading="Postingan asli">
      <div className="form-grid">
        <SourcePlatformField {...sectionProps} isLocked={areSourceFieldsLocked} />
        {values.sourcePlatform === "other" ? (
          <LombaTextField
            {...sectionProps}
            field="sourcePlatformOther"
            required
            isLocked={areSourceFieldsLocked}
          />
        ) : null}
        <LombaTextField
          {...sectionProps}
          field="sourceAccount"
          required
          help="Untuk WhatsApp, isi nama grup atau saluran, bukan nomor pribadi."
          isLocked={areSourceFieldsLocked}
        />
        <LombaTextField
          {...sectionProps}
          field="originalPostUrl"
          type="url"
          inputMode="url"
          required={!linkIsOptional}
          help={linkIsOptional ? "Siaran WhatsApp tidak punya tautan publik." : undefined}
          isLocked={areSourceFieldsLocked}
        />
        <LombaTextField {...sectionProps} field="sourceTakenOn" type="date" required />
      </div>
      <FormField>
        <span className="form-label-row">
          <FormLabel htmlFor={fieldIdOf("caption")} optional>
            Keterangan postingan
          </FormLabel>
          <InfoHint id={helpIdOf("caption")} text={CAPTION_HINT} />
        </span>
        <FormTextarea
          id={fieldIdOf("caption")}
          rows={5}
          value={caption}
          onChange={(event) => onCaptionChange(event.target.value)}
          aria-describedby={helpIdOf("caption")}
        />
      </FormField>
      <section className="repost-dokumen-panel stack-md" aria-labelledby="repost-dokumen-heading">
        <span className="form-label-row">
          <h3 className="section-title" id="repost-dokumen-heading">
            {DOKUMEN_LOMBA_HEADING}
          </h3>
          <InfoHint text={DOKUMEN_LOMBA_HELP_LINE} />
        </span>
        {posterPart}
        {readingControl}
      </section>
    </FormCard>
  );
}

export type RepostPostAsControl = {
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
};

type AboutGroupProps = RepostSectionProps & {
  postAs: RepostPostAsControl | null;
  isOrganizerNameLocked: boolean;
  areSourceFieldsLocked: boolean;
  checkNotes: LombaCheckNotes;
};

function OrganizerNameField({
  isLocked,
  ...sectionProps
}: RepostSectionProps & { isLocked: boolean }) {
  if (!isLocked) return <LombaTextField {...sectionProps} field="organizerDisplayName" />;
  return (
    <LockedField
      field="organizerDisplayName"
      label={REPOST_FIELD_LABELS.organizerDisplayName}
      value={sectionProps.values.organizerDisplayName}
    />
  );
}

function AboutGroup({
  postAs,
  isOrganizerNameLocked,
  areSourceFieldsLocked,
  checkNotes,
  ...sectionProps
}: AboutGroupProps) {
  const { values, errors, onChange } = sectionProps;
  const isOnline = values.location === "online";

  return (
    <FormCard headingId="repost-about-heading" heading="Tentang lomba">
      <LombaTextField {...sectionProps} field="title" required />
      {postAs ? (
        <RepostChoiceField
          errorKey="postAsInstitutionId"
          errors={errors}
          label="Posting sebagai"
          value={postAs.value}
          onChange={postAs.onChange}
          options={postAs.options}
        />
      ) : null}
      <OrganizerNameField {...sectionProps} isLocked={isOrganizerNameLocked} />
      <LombaTextField
        {...sectionProps}
        field="organizerWebsiteUrl"
        type="url"
        inputMode="url"
        isLocked={areSourceFieldsLocked}
      />
      <FormField>
        <FormLabel htmlFor={fieldIdOf("description")} optional>
          {REPOST_FIELD_LABELS.description}
        </FormLabel>
        <FormTextareaWithLimit
          id={fieldIdOf("description")}
          rows={5}
          value={values.description}
          maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
          error={errors.description}
          onChange={(event) => onChange("description", event.target.value)}
        />
      </FormField>
      <div className="form-grid">
        <RepostChoiceField
          errorKey="location"
          errors={errors}
          label={REPOST_FIELD_LABELS.location}
          value={values.location}
          onChange={(value) => onChange("location", value)}
          options={COMPETITION_LOCATION_OPTIONS}
          checkNote={values.location === "" ? checkNotes.location : undefined}
        />
        {isOnline || values.location === "" ? null : (
          <LombaTextField {...sectionProps} field="locationCity" />
        )}
      </div>
    </FormCard>
  );
}

const CABANG_CLOSING_HINT =
  "Tanggal penutupan pendaftaran diisi pada setiap cabang lomba. Lomba ditutup pada penutupan cabang yang paling akhir.";

function ScheduleGroup({
  checkNotes,
  ...sectionProps
}: RepostSectionProps & { checkNotes: LombaCheckNotes }) {
  const hasSeveralCabang = sectionProps.values.categories.length >= 2;
  return (
    <FormCard
      headingId="repost-schedule-heading"
      heading="Pendaftaran dan jadwal"
      hint={hasSeveralCabang ? CABANG_CLOSING_HINT : undefined}
    >
      <LombaTextField
        {...sectionProps}
        field="registrationUrl"
        type="url"
        inputMode="url"
        required
        checkNote={checkNotes.registrationUrl}
      />
      <LombaTextField
        {...sectionProps}
        field="guidebookUrl"
        type="url"
        inputMode="url"
        checkNote={checkNotes.guidebookUrl}
      />
      <div className="form-grid">
        <LombaTextField
          {...sectionProps}
          field="registrationStartDate"
          type="date"
          checkNote={checkNotes.registrationStartDate}
        />
        <LombaTextField
          {...sectionProps}
          field="eventStartDate"
          type="date"
          checkNote={checkNotes.eventStartDate}
        />
        <LombaTextField
          {...sectionProps}
          field="eventEndDate"
          type="date"
          checkNote={checkNotes.eventEndDate}
        />
        <LombaTextField
          {...sectionProps}
          field="resultAnnouncementDate"
          type="date"
          checkNote={checkNotes.resultAnnouncementDate}
        />
        <LombaTextField
          {...sectionProps}
          field="awardingDate"
          type="date"
          checkNote={checkNotes.awardingDate}
        />
      </div>
    </FormCard>
  );
}

const CONTACTS_HINT = `Orang yang bisa dihubungi, sebanyak-banyaknya ${MAX_REPOST_CONTACTS}.`;

const REPOST_CONTACT_LABELS = {
  name: (position: number) => `Nama kontak ${position}`,
  phone: (position: number) => `Telepon kontak ${position}`,
  role: (position: number) => `Peran kontak ${position}`,
};

function ContactsGroup({ values, errors, onChange }: RepostSectionProps) {
  const contactWords = useWords(COMPETITION_SECTION_WORDS).contacts;
  const isFull = values.contacts.length >= MAX_REPOST_CONTACTS;
  return (
    <section className="content-section stack-md" aria-labelledby="repost-contacts-heading">
      <div className="section-heading cabang-card-heading">
        <span className="form-label-row">
          <h2 id="repost-contacts-heading">{REPOST_FIELD_LABELS.contacts}</h2>
          <InfoHint text={CONTACTS_HINT} />
        </span>
        <span className="cabang-card-actions">
          <span className="form-counter">{`${values.contacts.length}/${MAX_REPOST_CONTACTS}`}</span>
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label={contactWords.addName}
            tooltip={isFull ? `Paling banyak ${MAX_REPOST_CONTACTS} kontak` : undefined}
            disabled={isFull}
            onClick={() => onChange("contacts", [...values.contacts, EMPTY_CONTACT_ROW])}
          />
        </span>
      </div>
      <ContactRowsEditor
        rows={values.contacts}
        errors={errors}
        onChange={(contacts) => onChange("contacts", contacts)}
        idPrefix="repost-contact"
        phoneAndRoleRequired={false}
        labels={REPOST_CONTACT_LABELS}
      />
    </section>
  );
}

export function RepostLombaSection({
  caption,
  onCaptionChange,
  posterPart,
  readingControl,
  postAs = null,
  isOrganizerNameLocked = false,
  areSourceFieldsLocked = false,
  checkNotes,
  ...sectionProps
}: RepostSectionProps & {
  caption: string;
  onCaptionChange: (caption: string) => void;
  posterPart: ReactNode;
  readingControl: ReactNode;
  postAs?: RepostPostAsControl | null;
  isOrganizerNameLocked?: boolean;
  areSourceFieldsLocked?: boolean;
  checkNotes: LombaCheckNotes;
}) {
  return (
    <>
      {areSourceFieldsLocked ? (
        <Feedback tone="info">{SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE}</Feedback>
      ) : null}
      <SourceGroup
        {...sectionProps}
        caption={caption}
        onCaptionChange={onCaptionChange}
        posterPart={posterPart}
        readingControl={readingControl}
        areSourceFieldsLocked={areSourceFieldsLocked}
      />
      <AboutGroup
        {...sectionProps}
        postAs={postAs}
        isOrganizerNameLocked={isOrganizerNameLocked}
        areSourceFieldsLocked={areSourceFieldsLocked}
        checkNotes={checkNotes}
      />
      <ScheduleGroup {...sectionProps} checkNotes={checkNotes} />
      <ContactsGroup {...sectionProps} />
    </>
  );
}
