"use client";

import { FormField, FormInput, FormLabel, IconButton } from "@/components/ui";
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
  addsBelow = true,
}: {
  rows: ContactRowValues[];
  errors: RepostFieldErrors;
  onChange: (rows: ContactRowValues[]) => void;
  idPrefix: string;
  phoneAndRoleRequired: boolean;
  maxContacts: number;
  labels: ContactRowLabels;
  // false when the caller puts the + in its own heading instead of under the list.
  addsBelow?: boolean;
}) {
  const setField = (position: number, key: ContactRowKey, value: string) => {
    onChange(rows.map((row, at) => (at === position ? { ...row, [key]: value } : row)));
  };
  const addRow = () => onChange([...rows, EMPTY_ROW]);
  const removeRow = (position: number) => onChange(rows.filter((_, at) => at !== position));
  const errorKeyOf = (position: number, key: ContactRowKey) => `contacts.${position}.${key}`;

  // Laid out like the prizes and documents of the competition editor: a number, the fields, then
  // the bin, and a plus under the list unless the caller's heading holds it.
  return (
    <>
      <ol className="edit-contact-list">
        {rows.map((row, position) => (
          <li className="edit-contact-entry" key={position}>
            <span className="edit-number-mark" aria-hidden="true">
              {position + 1}
            </span>
            <div className="edit-contact-fields">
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
            </div>
            <IconButton
              variant="outline"
              icon="trash"
              className="remove-row-button"
              label={`Hapus kontak ${position + 1}`}
              onClick={() => removeRow(position)}
            />
          </li>
        ))}
      </ol>
      <FieldError errorKey="contacts" errors={errors} />
      {addsBelow && rows.length < maxContacts ? (
        <div className="cluster">
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label="Tambah kontak"
            onClick={addRow}
          />
        </div>
      ) : null}
    </>
  );
}
