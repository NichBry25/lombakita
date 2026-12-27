"use client";

import { useWords } from "@/components/language/use-words";
import { FormField, FormInputWithLimit, FormLabel, IconButton } from "@/components/ui";
import type { HostedGroupLinkValues } from "@/components/institution/competition-cabang-values";
import {
  describedByOf,
  FieldError,
  fieldIdOf,
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  MAX_GROUP_LINK_DESCRIPTION_LENGTH,
  MAX_GROUP_LINKS_PER_CABANG,
} from "@/lib/competitions/group-links";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { categoryFieldKey, groupLinkFieldKey } from "@/lib/reposts/repost-field-labels";

type GroupLinkListProps = {
  position: number;
  labelId: string;
  links: HostedGroupLinkValues[];
  errors: RepostFieldErrors;
  onChange: (links: HostedGroupLinkValues[]) => void;
};

const emptyGroupLink = (): HostedGroupLinkValues => ({ url: "", description: "" });

/** The group links of one cabang: the + at the top right, then one row per link with its bin. */
export function GroupLinkList({ position, labelId, links, errors, onChange }: GroupLinkListProps) {
  const words = useWords(COMPETITION_FIELD_WORDS).groupLinks;
  const setLink = (index: number, patch: Partial<HostedGroupLinkValues>) => {
    onChange(links.map((link, at) => (at === index ? { ...link, ...patch } : link)));
  };
  const removeLink = (index: number) => {
    onChange(links.filter((_, at) => at !== index));
  };
  return (
    <div className="stack-md" role="group" aria-labelledby={labelId}>
      {links.length < MAX_GROUP_LINKS_PER_CABANG ? (
        <div className="list-editor-add">
          <IconButton
            type="button"
            variant="outline"
            icon="plus"
            label={words.addName}
            onClick={() => onChange([...links, emptyGroupLink()])}
          />
        </div>
      ) : null}
      {links.map((link, index) => {
        const descriptionKey = groupLinkFieldKey(position, index, "description");
        return (
          <div key={index} className="group-link-row">
            <RepostTextField
              errorKey={groupLinkFieldKey(position, index, "url")}
              errors={errors}
              label={words.linkLabel(index + 1)}
              value={link.url}
              onChange={(url) => setLink(index, { url })}
              type="url"
              inputMode="url"
              required
            />
            <FormField>
              <FormLabel htmlFor={fieldIdOf(descriptionKey)} optional>
                {words.noteLabel(index + 1)}
              </FormLabel>
              <FormInputWithLimit
                id={fieldIdOf(descriptionKey)}
                value={link.description}
                maxLength={MAX_GROUP_LINK_DESCRIPTION_LENGTH}
                placeholder={words.notePlaceholder}
                onChange={(event) => setLink(index, { description: event.target.value })}
                aria-invalid={errors[descriptionKey] ? true : undefined}
                aria-describedby={describedByOf(descriptionKey, errors)}
              />
              <FieldError errorKey={descriptionKey} errors={errors} />
            </FormField>
            <IconButton
              type="button"
              variant="outline"
              icon="trash"
              label={words.removeName(index + 1)}
              onClick={() => removeLink(index)}
            />
          </div>
        );
      })}
      <FieldError errorKey={categoryFieldKey(position, "groupLinks")} errors={errors} />
    </div>
  );
}
