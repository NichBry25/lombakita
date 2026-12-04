"use client";

import type { ReactNode } from "react";
import {
  Button,
  Feedback,
  FormField,
  FormInput,
  FormLabel,
  FormTextarea,
  FormTextareaWithLimit,
  Icon,
  IconButton,
} from "@/components/ui";
import {
  FieldError,
  RepostChoiceField,
  RepostTextField,
  fieldIdOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import { REPOST_SOURCE_PLATFORM_OPTIONS } from "@/components/reposts/repost-form-options";
import {
  originalPostLinkIsOptional,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { COMPETITION_LOCATION_OPTIONS } from "@/lib/competitions/locations";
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
  | "locationCity"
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
      inputMode={inputMode}
    />
  );
}

function SourcePlatformField({
  isLocked,
  ...sectionProps
}: RepostSectionProps & { isLocked: boolean }) {
  const { values, errors, onChange } = sectionProps;
  if (isLocked) {
    const chosen = REPOST_SOURCE_PLATFORM_OPTIONS.find(
      (option) => option.value === values.sourcePlatform,
    );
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
      options={REPOST_SOURCE_PLATFORM_OPTIONS}
      required
    />
  );
}

function SourceGroup({
  caption,
  onCaptionChange,
  readingControl,
  areSourceFieldsLocked,
  ...sectionProps
}: RepostSectionProps & {
  caption: string;
  onCaptionChange: (caption: string) => void;
  readingControl: ReactNode;
  areSourceFieldsLocked: boolean;
}) {
  const { values } = sectionProps;
  const linkIsOptional = originalPostLinkIsOptional(values.sourcePlatform);

  return (
    <div className="stack-md">
      <h3 className="section-title">Postingan asli</h3>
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
        <FormLabel htmlFor={fieldIdOf("caption")} optional>
          Keterangan postingan
        </FormLabel>
        <FormTextarea
          id={fieldIdOf("caption")}
          rows={5}
          value={caption}
          onChange={(event) => onCaptionChange(event.target.value)}
          aria-describedby={`${fieldIdOf("caption")}-help`}
        />
        <p className="form-help" id={`${fieldIdOf("caption")}-help`}>
          Tempel keterangan dari postingan di sini. Teks ini tidak disimpan di listing.
        </p>
      </FormField>
      {readingControl}
    </div>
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
  ...sectionProps
}: AboutGroupProps) {
  const { values, errors, onChange } = sectionProps;
  const isOnline = values.location === "online";

  return (
    <div className="stack-md">
      <h3 className="section-title">Tentang lomba</h3>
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
        />
        {isOnline || values.location === "" ? null : (
          <LombaTextField {...sectionProps} field="locationCity" />
        )}
      </div>
    </div>
  );
}

function ScheduleGroup(sectionProps: RepostSectionProps) {
  return (
    <div className="stack-md">
      <h3 className="section-title">Pendaftaran dan jadwal</h3>
      <LombaTextField
        {...sectionProps}
        field="registrationUrl"
        type="url"
        inputMode="url"
        required
      />
      <LombaTextField {...sectionProps} field="guidebookUrl" type="url" inputMode="url" />
      <div className="form-grid">
        <LombaTextField {...sectionProps} field="registrationStartDate" type="date" />
        <LombaTextField {...sectionProps} field="eventStartDate" type="date" />
        <LombaTextField {...sectionProps} field="eventEndDate" type="date" />
        <LombaTextField {...sectionProps} field="resultAnnouncementDate" type="date" />
      </div>
      <p className="form-help">
        Tanggal penutupan pendaftaran diisi pada setiap cabang lomba. Lomba ditutup pada penutupan
        cabang yang paling akhir.
      </p>
    </div>
  );
}

function ContactsGroup({ values, errors, onChange }: RepostSectionProps) {
  const setContact = (index: number, key: "name" | "phone" | "roleLabel", value: string) => {
    onChange(
      "contacts",
      values.contacts.map((contact, position) =>
        position === index ? { ...contact, [key]: value } : contact,
      ),
    );
  };
  const addContact = () =>
    onChange("contacts", [...values.contacts, { name: "", phone: "", roleLabel: "" }]);
  const removeContact = (index: number) =>
    onChange(
      "contacts",
      values.contacts.filter((_, position) => position !== index),
    );

  return (
    <div className="stack-md">
      <h3 className="section-title">{REPOST_FIELD_LABELS.contacts}</h3>
      <p className="form-help">
        Orang yang bisa dihubungi, sebanyak-banyaknya {MAX_REPOST_CONTACTS}.
      </p>
      {values.contacts.map((contact, index) => (
        <div className="form-grid" key={index}>
          <FormField>
            <FormLabel htmlFor={`repost-contact-name-${index}`} required>
              {`Nama kontak ${index + 1}`}
            </FormLabel>
            <FormInput
              id={`repost-contact-name-${index}`}
              value={contact.name}
              onChange={(event) => setContact(index, "name", event.target.value)}
            />
          </FormField>
          <FormField>
            <FormLabel htmlFor={`repost-contact-phone-${index}`} optional>
              {`Telepon kontak ${index + 1}`}
            </FormLabel>
            <FormInput
              id={`repost-contact-phone-${index}`}
              type="tel"
              inputMode="tel"
              value={contact.phone}
              onChange={(event) => setContact(index, "phone", event.target.value)}
            />
          </FormField>
          <FormField>
            <FormLabel htmlFor={`repost-contact-role-${index}`} optional>
              {`Peran kontak ${index + 1}`}
            </FormLabel>
            <FormInput
              id={`repost-contact-role-${index}`}
              value={contact.roleLabel}
              onChange={(event) => setContact(index, "roleLabel", event.target.value)}
            />
          </FormField>
          <IconButton
            variant="outline"
            icon="trash"
            label={`Hapus kontak ${index + 1}`}
            onClick={() => removeContact(index)}
          />
        </div>
      ))}
      <FieldError errorKey="contacts" errors={errors} />
      {values.contacts.length < MAX_REPOST_CONTACTS ? (
        <div>
          <Button variant="outline" leadingIcon={<Icon name="plus" />} onClick={addContact}>
            Tambah kontak
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function RepostLombaSection({
  caption,
  onCaptionChange,
  readingControl,
  postAs = null,
  isOrganizerNameLocked = false,
  areSourceFieldsLocked = false,
  ...sectionProps
}: RepostSectionProps & {
  caption: string;
  onCaptionChange: (caption: string) => void;
  readingControl: ReactNode;
  postAs?: RepostPostAsControl | null;
  isOrganizerNameLocked?: boolean;
  areSourceFieldsLocked?: boolean;
}) {
  return (
    <section className="content-section stack-lg" aria-labelledby="repost-lomba-heading">
      <div className="section-heading">
        <div>
          <h2 id="repost-lomba-heading">Info lomba</h2>
        </div>
      </div>
      {areSourceFieldsLocked ? (
        <Feedback tone="info">{SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE}</Feedback>
      ) : null}
      <SourceGroup
        {...sectionProps}
        caption={caption}
        onCaptionChange={onCaptionChange}
        readingControl={readingControl}
        areSourceFieldsLocked={areSourceFieldsLocked}
      />
      <AboutGroup
        {...sectionProps}
        postAs={postAs}
        isOrganizerNameLocked={isOrganizerNameLocked}
        areSourceFieldsLocked={areSourceFieldsLocked}
      />
      <ScheduleGroup {...sectionProps} />
      <ContactsGroup {...sectionProps} />
    </section>
  );
}
