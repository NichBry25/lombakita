"use client";

import type { ReactNode } from "react";
import { useWords } from "@/components/language/use-words";
import { Feedback, FormField, FormInput, FormLabel, IconButton, InfoHint } from "@/components/ui";
import {
  ContactRowsEditor,
  EMPTY_CONTACT_ROW,
} from "@/components/competitions/contact-rows-editor";
import {
  RepostChoiceField,
  RepostTextField,
  fieldIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import type { RepostFormValues } from "@/components/reposts/repost-form-values";
import {
  OWN_CHECK_SENTENCE_ID,
  OwnCheckMark,
  OwnCheckSentence,
} from "@/components/reposts/repost-own-check-mark";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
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
  marksOwnCheck?: boolean;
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
  marksOwnCheck = false,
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
      mark={
        marksOwnCheck
          ? { label: <OwnCheckMark />, describedById: OWN_CHECK_SENTENCE_ID }
          : undefined
      }
    />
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

const ORGANIZER_HEADING_ID = "repost-organizer-heading";

/** Who runs the competition: the name, and the account and website it posts from. */
function OrganizerPart({
  isOrganizerNameLocked,
  areSourceFieldsLocked,
  marksOwnCheckFields,
  saysWebsiteClaim,
  ...sectionProps
}: RepostSectionProps & {
  isOrganizerNameLocked: boolean;
  areSourceFieldsLocked: boolean;
  marksOwnCheckFields: boolean;
  // Says under the website that its email owners may claim the repost.
  saysWebsiteClaim: boolean;
}) {
  const { values } = sectionProps;
  const words = useWords(REPOST_FORM_WORDS).fields;
  return (
    <section className="stack-md repost-lomba-group" aria-labelledby={ORGANIZER_HEADING_ID}>
      <h3 className="section-title" id={ORGANIZER_HEADING_ID}>
        {words.organizerHeading}
      </h3>
      <OrganizerNameField {...sectionProps} isLocked={isOrganizerNameLocked} />
      {marksOwnCheckFields ? <OwnCheckSentence /> : null}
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
          field="organizerWebsiteUrl"
          type="url"
          inputMode="url"
          isLocked={areSourceFieldsLocked}
          marksOwnCheck={marksOwnCheckFields}
        />
      </div>
      {saysWebsiteClaim ? (
        <p className="form-help" data-tone="attention">
          {words.typedWebsiteClaim}
        </p>
      ) : null}
    </section>
  );
}

const SOURCE_POST_HEADING_ID = "repost-source-post-heading";

/** Where the organiser's post stands and when it was taken. */
function SourcePostPart({
  areSourceFieldsLocked,
  ...sectionProps
}: RepostSectionProps & { areSourceFieldsLocked: boolean }) {
  const { values } = sectionProps;
  const words = useWords(REPOST_FORM_WORDS).fields;
  const isWhatsApp = values.sourcePlatform === "whatsapp";
  return (
    <section className="stack-md repost-lomba-group" aria-labelledby={SOURCE_POST_HEADING_ID}>
      <h3 className="section-title" id={SOURCE_POST_HEADING_ID}>
        {words.sourcePostHeading}
      </h3>
      <div className="form-grid">
        <LombaTextField
          {...sectionProps}
          field="originalPostUrl"
          type="url"
          inputMode="url"
          help={isWhatsApp ? words.noPublicLinkHelp : words.sourcePostPrivateHelp}
          isLocked={areSourceFieldsLocked}
        />
        <LombaTextField {...sectionProps} field="sourceTakenOn" type="date" />
      </div>
    </section>
  );
}

function ContactsPart({ values, errors, onChange }: RepostSectionProps) {
  const contactWords = useWords(COMPETITION_SECTION_WORDS).contacts;
  const words = useWords(REPOST_FORM_WORDS).fields;
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).repost;
  const isFull = values.contacts.length >= MAX_REPOST_CONTACTS;
  return (
    <section className="stack-md repost-lomba-group" aria-labelledby="repost-contacts-heading">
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

const ABOUT_HEADING_ID = "repost-about-heading";

export function RepostLombaSection({
  headingRowOf,
  posterPart,
  guidebooksPart,
  postAs = null,
  isOrganizerNameLocked = false,
  areSourceFieldsLocked = false,
  marksOwnCheckFields = false,
  saysWebsiteClaim = false,
  ...sectionProps
}: RepostSectionProps & {
  // The row of the card's heading, drawn around the heading by whoever puts a control beside it.
  headingRowOf: (heading: ReactNode) => ReactNode;
  posterPart: ReactNode;
  guidebooksPart: ReactNode;
  postAs?: RepostPostAsControl | null;
  isOrganizerNameLocked?: boolean;
  areSourceFieldsLocked?: boolean;
  marksOwnCheckFields?: boolean;
  saysWebsiteClaim?: boolean;
}) {
  const { errors } = sectionProps;
  const words = useWords(REPOST_FORM_WORDS).fields;
  return (
    <>
      {areSourceFieldsLocked ? <Feedback tone="info">{words.lockedByClaim}</Feedback> : null}
      <section className="content-section stack-md" aria-labelledby={ABOUT_HEADING_ID}>
        {headingRowOf(<h2 id={ABOUT_HEADING_ID}>{words.aboutHeading}</h2>)}
        <LombaTextField {...sectionProps} field="title" required />
        {posterPart}
        {guidebooksPart}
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
        <OrganizerPart
          {...sectionProps}
          isOrganizerNameLocked={isOrganizerNameLocked}
          areSourceFieldsLocked={areSourceFieldsLocked}
          marksOwnCheckFields={marksOwnCheckFields}
          saysWebsiteClaim={saysWebsiteClaim}
        />
        <SourcePostPart {...sectionProps} areSourceFieldsLocked={areSourceFieldsLocked} />
        <ContactsPart {...sectionProps} />
      </section>
    </>
  );
}
