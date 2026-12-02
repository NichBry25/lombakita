"use client";

import {
  Button,
  ChoiceCard,
  FormError,
  FormField,
  FormHelp,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  SelectField,
  TagChoiceChip,
} from "@/components/ui";
import { CompetitionTopicsEditor } from "@/components/institution/competition-topics-editor";
import { COMPETITION_AUDIENCE_OPTIONS } from "@/lib/competitions/audiences";
import { COMPETITION_LOCATION_OPTIONS } from "@/lib/competitions/locations";
import { COMPETITION_MODE_OPTIONS } from "@/lib/competitions/modes";
import { MAX_REPOST_CONTACTS, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import {
  REPOST_FEE_BASIS_OPTIONS,
  REPOST_FEE_STATE_OPTIONS,
  REPOST_SOURCE_PLATFORM_OPTIONS,
} from "@/components/reposts/repost-form-options";
import {
  originalPostLinkIsOptional,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";

export type RepostFieldErrors = Partial<Record<string, string>>;

export type RepostSectionProps = {
  values: RepostFormValues;
  errors: RepostFieldErrors;
  onChange: <K extends keyof RepostFormValues>(key: K, value: RepostFormValues[K]) => void;
};

const fieldId = (field: string): string => `repost-${field}`;
const errorId = (field: string): string => `${fieldId(field)}-error`;

const describedBy = (field: string, errors: RepostFieldErrors): string | undefined =>
  errors[field] ? errorId(field) : undefined;

function FieldError({ field, errors }: { field: string; errors: RepostFieldErrors }) {
  const message = errors[field];
  if (!message) return null;
  return <FormError id={errorId(field)}>{message}</FormError>;
}

type TextFieldProps = RepostSectionProps & {
  field: keyof Pick<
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
    | "registrationEndDate"
    | "registrationEndTime"
    | "eventStartDate"
    | "eventEndDate"
    | "resultAnnouncementDate"
    | "locationCity"
    | "minTeamSize"
    | "maxTeamSize"
    | "feeAmount"
    | "prizeTotalAmount"
    | "firstPlaceAmount"
  >;
  label: string;
  required?: boolean;
  type?: "text" | "url" | "date" | "time" | "number";
  help?: string;
  inputMode?: "numeric" | "url";
};

function TextField({
  values,
  errors,
  onChange,
  field,
  label,
  required = false,
  type = "text",
  help,
  inputMode,
}: TextFieldProps) {
  return (
    <FormField>
      <FormLabel htmlFor={fieldId(field)} required={required} optional={!required}>
        {label}
      </FormLabel>
      <FormInput
        id={fieldId(field)}
        type={type}
        inputMode={inputMode}
        value={values[field]}
        onChange={(event) => onChange(field, event.target.value)}
        aria-invalid={errors[field] ? true : undefined}
        aria-describedby={describedBy(field, errors)}
      />
      {help ? <FormHelp>{help}</FormHelp> : null}
      <FieldError field={field} errors={errors} />
    </FormField>
  );
}

type ChoiceFieldProps = RepostSectionProps & {
  field: "sourcePlatform" | "mode" | "location" | "feeBasis";
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  required?: boolean;
};

function ChoiceField({
  values,
  errors,
  onChange,
  field,
  label,
  options,
  required,
}: ChoiceFieldProps) {
  return (
    <FormField>
      <FormLabelText id={`${fieldId(field)}-label`} required={required} optional={!required}>
        {label}
      </FormLabelText>
      <SelectField
        id={fieldId(field)}
        label={label}
        required={required}
        optional={!required}
        placeholder="Pilih"
        options={[...options]}
        value={values[field]}
        onChange={(value) => onChange(field, value)}
        aria-invalid={errors[field] ? true : undefined}
        aria-describedby={describedBy(field, errors)}
      />
      <FieldError field={field} errors={errors} />
    </FormField>
  );
}

export function RepostSourceSection({
  values,
  errors,
  onChange,
  caption,
  onCaptionChange,
}: RepostSectionProps & { caption: string; onCaptionChange: (caption: string) => void }) {
  const sectionProps = { values, errors, onChange };
  const linkIsOptional = originalPostLinkIsOptional(values.sourcePlatform);

  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>Postingan asli</h2>
        </div>
      </div>
      <div className="form-grid">
        <ChoiceField
          {...sectionProps}
          field="sourcePlatform"
          label="Platform"
          options={REPOST_SOURCE_PLATFORM_OPTIONS}
          required
        />
        {values.sourcePlatform === "other" ? (
          <TextField {...sectionProps} field="sourcePlatformOther" label="Nama platform" required />
        ) : null}
        <TextField
          {...sectionProps}
          field="sourceAccount"
          label="Akun sumber"
          required
          help="Untuk WhatsApp, isi nama grup atau saluran, bukan nomor pribadi."
        />
        <TextField
          {...sectionProps}
          field="originalPostUrl"
          label="Tautan postingan asli"
          type="url"
          inputMode="url"
          required={!linkIsOptional}
          help={linkIsOptional ? "Siaran WhatsApp tidak punya tautan publik." : undefined}
        />
        <TextField
          {...sectionProps}
          field="sourceTakenOn"
          label="Tanggal postingan diambil"
          type="date"
          required
        />
      </div>
      <FormField>
        <FormLabel htmlFor={fieldId("caption")} optional>
          Keterangan postingan
        </FormLabel>
        <FormTextarea
          id={fieldId("caption")}
          rows={5}
          value={caption}
          onChange={(event) => onCaptionChange(event.target.value)}
          aria-describedby={`${fieldId("caption")}-help`}
        />
        <p className="form-help" id={`${fieldId("caption")}-help`}>
          Tempel keterangan dari postingan di sini. Teks ini tidak disimpan di listing.
        </p>
      </FormField>
    </section>
  );
}

function AudiencePicker({ values, errors, onChange }: RepostSectionProps) {
  const toggle = (audience: string) => {
    const next = values.audience.includes(audience)
      ? values.audience.filter((item) => item !== audience)
      : [...values.audience, audience];
    onChange("audience", next);
  };

  return (
    <FormField>
      <FormLabelText id={`${fieldId("audience")}-label`} required>
        Audiens
      </FormLabelText>
      <div
        className="tag-choice-list"
        role="group"
        aria-labelledby={`${fieldId("audience")}-label`}
      >
        {COMPETITION_AUDIENCE_OPTIONS.map((option) => (
          <TagChoiceChip
            key={option.value}
            checked={values.audience.includes(option.value)}
            onChange={() => toggle(option.value)}
          >
            {option.label}
          </TagChoiceChip>
        ))}
      </div>
      <FieldError field="audience" errors={errors} />
    </FormField>
  );
}

export function RepostInfoSection(props: RepostSectionProps) {
  const { values, errors, onChange } = props;
  const isTeamMode = values.mode === "team" || values.mode === "both";
  const isOnline = values.location === "online";

  return (
    <>
      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Informasi lomba</h2>
          </div>
        </div>
        <TextField {...props} field="title" label="Judul" required />
        <TextField {...props} field="organizerDisplayName" label="Nama penyelenggara" required />
        <TextField
          {...props}
          field="organizerWebsiteUrl"
          label="Situs penyelenggara"
          type="url"
          inputMode="url"
        />
        <FormField>
          <FormLabel htmlFor={fieldId("description")} optional>
            Deskripsi
          </FormLabel>
          <FormTextareaWithLimit
            id={fieldId("description")}
            rows={5}
            value={values.description}
            maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
            error={errors.description}
            onChange={(event) => onChange("description", event.target.value)}
          />
        </FormField>
        <AudiencePicker {...props} />
        <div className="form-grid">
          <ChoiceField
            {...props}
            field="mode"
            label="Individu atau tim"
            options={COMPETITION_MODE_OPTIONS}
            required
          />
          <ChoiceField
            {...props}
            field="location"
            label="Lokasi"
            options={COMPETITION_LOCATION_OPTIONS}
            required
          />
          {isOnline || values.location === "" ? null : (
            <TextField {...props} field="locationCity" label="Kota" required />
          )}
        </div>
        {isTeamMode ? (
          <div className="form-grid">
            <TextField
              {...props}
              field="minTeamSize"
              label="Anggota tim minimum"
              type="number"
              inputMode="numeric"
            />
            <TextField
              {...props}
              field="maxTeamSize"
              label="Anggota tim maksimum"
              type="number"
              inputMode="numeric"
            />
          </div>
        ) : null}
      </section>
      <div>
        <CompetitionTopicsEditor
          value={values.topics}
          onChange={(topics) => onChange("topics", topics)}
        />
        <FieldError field="topics" errors={errors} />
      </div>
    </>
  );
}

export function RepostScheduleSection(props: RepostSectionProps) {
  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>Pendaftaran dan jadwal</h2>
        </div>
      </div>
      <TextField
        {...props}
        field="registrationUrl"
        label="Tautan pendaftaran"
        type="url"
        inputMode="url"
        required
      />
      <TextField
        {...props}
        field="guidebookUrl"
        label="Tautan buku panduan"
        type="url"
        inputMode="url"
      />
      <div className="form-grid">
        <TextField
          {...props}
          field="registrationStartDate"
          label="Pendaftaran dibuka"
          type="date"
        />
        <TextField
          {...props}
          field="registrationEndDate"
          label="Pendaftaran ditutup"
          type="date"
          required
        />
        <TextField
          {...props}
          field="registrationEndTime"
          label="Jam penutupan"
          type="time"
          help="Kosongkan bila hanya tanggal yang disebutkan. Tutup pukul 23.59 WIB."
        />
        <TextField {...props} field="eventStartDate" label="Acara mulai" type="date" />
        <TextField {...props} field="eventEndDate" label="Acara selesai" type="date" />
        <TextField {...props} field="resultAnnouncementDate" label="Pengumuman hasil" type="date" />
      </div>
    </section>
  );
}

export function RepostFeeSection(props: RepostSectionProps) {
  const { values, errors, onChange } = props;
  const isStated = values.feeState === "stated";

  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>Biaya dan hadiah</h2>
        </div>
      </div>
      <FormField>
        <FormLabelText id={`${fieldId("feeState")}-label`} required>
          Biaya pendaftaran
        </FormLabelText>
        <div
          role="radiogroup"
          aria-labelledby={`${fieldId("feeState")}-label`}
          className="stack-sm"
        >
          {REPOST_FEE_STATE_OPTIONS.map((option) => (
            <ChoiceCard
              key={option.value}
              title={option.label}
              selected={values.feeState === option.value}
              onSelect={() => onChange("feeState", option.value)}
            />
          ))}
        </div>
        <FieldError field="feeState" errors={errors} />
      </FormField>
      {isStated ? (
        <div className="form-grid">
          <TextField
            {...props}
            field="feeAmount"
            label="Biaya (rupiah)"
            type="number"
            inputMode="numeric"
            required
          />
          <ChoiceField
            {...props}
            field="feeBasis"
            label="Biaya dihitung"
            options={REPOST_FEE_BASIS_OPTIONS}
            required
          />
        </div>
      ) : null}
      <div className="form-grid">
        <TextField
          {...props}
          field="prizeTotalAmount"
          label="Total hadiah (rupiah)"
          type="number"
          inputMode="numeric"
        />
        <TextField
          {...props}
          field="firstPlaceAmount"
          label="Hadiah juara 1 (rupiah)"
          type="number"
          inputMode="numeric"
        />
      </div>
    </section>
  );
}

export function RepostContactsSection({ values, errors, onChange }: RepostSectionProps) {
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
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>Kontak</h2>
        </div>
      </div>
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
      <FieldError field="contacts" errors={errors} />
      {values.contacts.length < MAX_REPOST_CONTACTS ? (
        <Button variant="outline" leadingIcon={<Icon name="plus" />} onClick={addContact}>
          Tambah kontak
        </Button>
      ) : null}
    </section>
  );
}
