"use client";

import { Button, FormField, FormInput, FormLabel, Icon, IconButton } from "@/components/ui";
import {
  FieldError,
  describedByOf,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";

export type ContactRowValues = { name: string; phone: string; roleLabel: string };

export type ContactRowLabels = {
  name: (position: number) => string;
  phone: (position: number) => string;
  role: (position: number) => string;
};

const EMPTY_ROW: ContactRowValues = { name: "", phone: "", roleLabel: "" };

type ContactRowKey = keyof ContactRowValues;

// The rows of a contact list: a repost's optional contacts and a hosted competition's committee
// contacts. A refusal about one field arrives keyed "contacts.<position>.<field>" and one about the
// whole list keyed "contacts".
export function ContactRowsEditor({
  rows,
  errors,
  onChange,
  idPrefix,
  phoneAndRoleRequired,
  maxContacts,
  labels,
}: {
  rows: ContactRowValues[];
  errors: RepostFieldErrors;
  onChange: (rows: ContactRowValues[]) => void;
  idPrefix: string;
  phoneAndRoleRequired: boolean;
  maxContacts: number;
  labels: ContactRowLabels;
}) {
  const setField = (position: number, key: ContactRowKey, value: string) => {
    onChange(rows.map((row, at) => (at === position ? { ...row, [key]: value } : row)));
  };
  const addRow = () => onChange([...rows, EMPTY_ROW]);
  const removeRow = (position: number) => onChange(rows.filter((_, at) => at !== position));
  const errorKeyOf = (position: number, key: ContactRowKey) => `contacts.${position}.${key}`;

  return (
    <>
      {rows.map((row, position) => (
        <div className="form-grid" key={position}>
          <FormField>
            <FormLabel htmlFor={`${idPrefix}-name-${position}`} required>
              {labels.name(position + 1)}
            </FormLabel>
            <FormInput
              id={`${idPrefix}-name-${position}`}
              value={row.name}
              onChange={(event) => setField(position, "name", event.target.value)}
              aria-invalid={errors[errorKeyOf(position, "name")] ? true : undefined}
              aria-describedby={describedByOf(errorKeyOf(position, "name"), errors)}
            />
            <FieldError errorKey={errorKeyOf(position, "name")} errors={errors} />
          </FormField>
          <FormField>
            <FormLabel
              htmlFor={`${idPrefix}-phone-${position}`}
              required={phoneAndRoleRequired}
              optional={!phoneAndRoleRequired}
            >
              {labels.phone(position + 1)}
            </FormLabel>
            <FormInput
              id={`${idPrefix}-phone-${position}`}
              type="tel"
              inputMode="tel"
              value={row.phone}
              onChange={(event) => setField(position, "phone", event.target.value)}
              aria-invalid={errors[errorKeyOf(position, "phone")] ? true : undefined}
              aria-describedby={describedByOf(errorKeyOf(position, "phone"), errors)}
            />
            <FieldError errorKey={errorKeyOf(position, "phone")} errors={errors} />
          </FormField>
          <FormField>
            <FormLabel
              htmlFor={`${idPrefix}-role-${position}`}
              required={phoneAndRoleRequired}
              optional={!phoneAndRoleRequired}
            >
              {labels.role(position + 1)}
            </FormLabel>
            <FormInput
              id={`${idPrefix}-role-${position}`}
              value={row.roleLabel}
              onChange={(event) => setField(position, "roleLabel", event.target.value)}
              aria-invalid={errors[errorKeyOf(position, "roleLabel")] ? true : undefined}
              aria-describedby={describedByOf(errorKeyOf(position, "roleLabel"), errors)}
            />
            <FieldError errorKey={errorKeyOf(position, "roleLabel")} errors={errors} />
          </FormField>
          <IconButton
            variant="outline"
            icon="trash"
            label={`Hapus kontak ${position + 1}`}
            onClick={() => removeRow(position)}
          />
        </div>
      ))}
      <FieldError errorKey="contacts" errors={errors} />
      {rows.length < maxContacts ? (
        <div>
          <Button variant="outline" leadingIcon={<Icon name="plus" />} onClick={addRow}>
            Tambah kontak
          </Button>
        </div>
      ) : null}
    </>
  );
}
