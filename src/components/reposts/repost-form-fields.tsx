"use client";

import type { ReactNode } from "react";
import { useWords } from "@/components/language/use-words";
import {
  Feedback,
  FormField,
  FormInput,
  FormLabel,
  FormTextarea,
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
import type { RepostFormValues } from "@/components/reposts/repost-form-values";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { MAX_REPOST_CONTACTS } from "@/lib/reposts/repost-limits";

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
>;

type LombaTextFieldProps = RepostSectionProps & {
  field: LombaTextField;
  required?: boolean;
  type?: "text" | "url" | "date";
  help?: string;
  inputMode?: "url";
  isLocked?: boolean;
};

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
}: LombaTextFieldProps) {
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).repost;
  if (isLocked) {
    return (
      <LockedField
        field={field}
        label={fieldLabels[field]}
        value={values[field]}
        required={required}
      />
    );
  }
  return (
    <RepostTextField
      errorKey={field}
      errors={errors}
      label={fieldLabels[field]}
      value={values[field]}
      onChange={(value) => onChange(field, value)}
      required={required}
      type={type}
      help={help}
      inputMode={inputMode}
    />
  );
}

/** One card of the form: its heading, then its fields. */
function FormCard({
  headingId,
  heading,
  children,
}: {
  headingId: string;
  heading: string;
  children: ReactNode;
}) {
  return (
    <section className="content-section stack-md" aria-labelledby={headingId}>
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id={headingId}>{heading}</h2>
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
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).repost;
  if (isLocked) {
    const chosen = sourcePlatformOptions.find((option) => option.value === values.sourcePlatform);
    return (
      <LockedField
        field="sourcePlatform"
        label={fieldLabels.sourcePlatform}
        value={chosen?.label ?? ""}
      />
    );
  }
  return (
    <RepostChoiceField
      errorKey="sourcePlatform"
      errors={errors}
      label={fieldLabels.sourcePlatform}
      value={values.sourcePlatform}
      onChange={(value) => onChange("sourcePlatform", value)}
      options={sourcePlatformOptions}
    />
  );
}

export type RepostPostAsControl = {
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
};

function OrganizerNameField({
  isLocked,
  ...sectionProps
}: RepostSectionProps & { isLocked: boolean }) {
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).repost;
  const { organizerNeededHelp } = useWords(REPOST_FORM_WORDS).fields;
  if (!isLocked) {
    return (
      <LombaTextField {...sectionProps} field="organizerDisplayName" help={organizerNeededHelp} />
    );
  }
  return (
    <LockedField
      field="organizerDisplayName"
      label={fieldLabels.organizerDisplayName}
      value={sectionProps.values.organizerDisplayName}
    />
  );
}

function CaptionField({
  caption,
  onCaptionChange,
}: {
  caption: string;
  onCaptionChange: (caption: string) => void;
}) {
  const words = useWords(REPOST_FORM_WORDS).fields;
  return (
    <FormField>
      <span className="form-label-row">
        <FormLabel htmlFor={fieldIdOf("caption")} optional>
          {words.captionLabel}
        </FormLabel>
        <InfoHint id={helpIdOf("caption")} text={words.captionHint} />
      </span>
      <FormTextarea
        id={fieldIdOf("caption")}
        rows={5}
        value={caption}
        onChange={(event) => onCaptionChange(event.target.value)}
        aria-describedby={helpIdOf("caption")}
      />
    </FormField>
  );
}

/** The box of the poster and of the reading of the documents. */
function DocumentsPanel({
  posterPart,
  readingControl,
}: {
  posterPart: ReactNode;
  readingControl: ReactNode;
}) {
  const documentsHeading = useWords(COMPETITION_EDITOR_WORDS).sections.documents;
  const documentsHelp = useWords(COMPETITION_SECTION_WORDS).documentsPart.helpLine;
  return (
    <section className="repost-dokumen-panel stack-md" aria-labelledby="repost-dokumen-heading">
      <span className="form-label-row">
        <h3 className="section-title" id="repost-dokumen-heading">
          {documentsHeading}
        </h3>
        <InfoHint text={documentsHelp} />
      </span>
      {posterPart}
      {readingControl}
    </section>
  );
}

/** Where the organiser's post stands, who posted it and when it was taken. */
function SourceFields({
  areSourceFieldsLocked,
  ...sectionProps
}: RepostSectionProps & { areSourceFieldsLocked: boolean }) {
  const { values } = sectionProps;
  const words = useWords(REPOST_FORM_WORDS).fields;
  const isWhatsApp = values.sourcePlatform === "whatsapp";
  return (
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
        help={words.sourceAccountHelp}
        isLocked={areSourceFieldsLocked}
      />
      <LombaTextField
        {...sectionProps}
        field="originalPostUrl"
        type="url"
        inputMode="url"
        help={isWhatsApp ? words.noPublicLinkHelp : undefined}
        isLocked={areSourceFieldsLocked}
      />
      <LombaTextField {...sectionProps} field="sourceTakenOn" type="date" />
    </div>
  );
}

function ContactsPart({ values, errors, onChange }: RepostSectionProps) {
  const contactWords = useWords(COMPETITION_SECTION_WORDS).contacts;
  const words = useWords(REPOST_FORM_WORDS).fields;
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).repost;
  const isFull = values.contacts.length >= MAX_REPOST_CONTACTS;
  return (
    <section className="stack-md" aria-labelledby="repost-contacts-heading">
      <div className="section-heading cabang-card-heading">
        <span className="form-label-row">
          <h3 className="section-title" id="repost-contacts-heading">
            {fieldLabels.contacts}
          </h3>
          <InfoHint text={words.contactsHint(MAX_REPOST_CONTACTS)} />
        </span>
        <span className="cabang-card-actions">
          <span className="form-counter">{`${values.contacts.length}/${MAX_REPOST_CONTACTS}`}</span>
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label={contactWords.addName}
            tooltip={isFull ? words.contactLimit(MAX_REPOST_CONTACTS) : undefined}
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
        labels={words.contactLabels}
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
  ...sectionProps
}: RepostSectionProps & {
  caption: string;
  onCaptionChange: (caption: string) => void;
  posterPart: ReactNode;
  readingControl: ReactNode;
  postAs?: RepostPostAsControl | null;
  isOrganizerNameLocked?: boolean;
  areSourceFieldsLocked?: boolean;
}) {
  const { errors } = sectionProps;
  const words = useWords(REPOST_FORM_WORDS).fields;
  return (
    <>
      {areSourceFieldsLocked ? <Feedback tone="info">{words.lockedByClaim}</Feedback> : null}
      <FormCard headingId="repost-about-heading" heading={words.aboutHeading}>
        <LombaTextField {...sectionProps} field="title" required />
        <CaptionField caption={caption} onCaptionChange={onCaptionChange} />
        <DocumentsPanel posterPart={posterPart} readingControl={readingControl} />
        {postAs ? (
          <RepostChoiceField
            errorKey="postAsInstitutionId"
            errors={errors}
            label={words.postAsLabel}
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
        <SourceFields {...sectionProps} areSourceFieldsLocked={areSourceFieldsLocked} />
        <ContactsPart {...sectionProps} />
      </FormCard>
    </>
  );
}
