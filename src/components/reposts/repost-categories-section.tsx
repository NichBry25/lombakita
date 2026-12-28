"use client";

import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Feedback, FormInput, FormTextareaWithLimit, IconButton } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import {
  CabangCard,
  CabangFeeFields,
  CabangRow,
  competitionModeChoicesIn,
} from "@/components/institution/competition-cabang-section";
import { TopicFieldHead, TopicPicker } from "@/components/institution/competition-topics-editor";
import { AudiencePicker } from "@/components/reposts/repost-cabang-controls";
import {
  CheckNote,
  checkNoteIdOf,
  describedByOf,
  FieldError,
  fieldIdOf,
  joinIds,
  RepostChoiceField,
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import {
  cabangStartingFrom,
  modeHasTeamSize,
  placeHasCity,
  type RepostCabangValues,
  type RepostGuidebookFileValues,
} from "@/components/reposts/repost-form-values";
import {
  RepostGuidebookFile,
  type RepostGuidebookUploadRoute,
} from "@/components/reposts/repost-guidebook-file";
import { RepostPrizeRows } from "@/components/reposts/repost-prize-rows";
import type { RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import { RepostScheduleFields } from "@/components/reposts/repost-schedule-fields";
import { competitionLocationOptionsIn } from "@/lib/competitions/locations";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import {
  categoryFieldKey,
  type REPOST_CATEGORY_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import {
  MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  MAX_REPOST_CATEGORIES,
} from "@/lib/reposts/repost-limits";

export const STALE_CATEGORY_CLOSE_MESSAGE = REPOST_FORM_WORDS.id.branches.closePassed;

const HEADING_ID = "repost-categories-heading";

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

const keyOf = (position: number, field: CategoryField): string => categoryFieldKey(position, field);

// Ticking Tidak disebut empties the list beside it, because the save refuses a list with the flag.
const audienceNotStatedPatch = (checked: boolean): Partial<RepostCabangValues> =>
  checked ? { audienceNotStated: true, audience: [] } : { audienceNotStated: false };

type CabangFieldsProps = {
  category: RepostCabangValues;
  position: number;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCabangValues>) => void;
};

type CabangCheckNotes = RepostCheckNotes[string];

function NumberField({
  position,
  errors,
  field,
  value,
  onChange,
  checkNote,
}: Pick<CabangFieldsProps, "position" | "errors"> & {
  field: CategoryField;
  value: string;
  onChange: (value: string) => void;
  checkNote?: string;
}) {
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  return (
    <RepostTextField
      errorKey={keyOf(position, field)}
      errors={errors}
      label={fieldLabels[field]}
      value={value}
      onChange={onChange}
      type="number"
      inputMode="numeric"
      checkNote={checkNote}
    />
  );
}

/** Peserta: who may join, and whether alone or as a team of what size. */
function ParticipantFields({ category, position, errors, onChange }: CabangFieldsProps) {
  const language = useLanguage();
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  return (
    <div className="stack-md">
      <AudiencePicker
        position={position}
        category={category}
        errors={errors}
        onChange={(patch) => onChange({ ...patch, audienceNotStated: false })}
        notStated={{
          checked: category.audienceNotStated,
          onChange: (checked) => onChange(audienceNotStatedPatch(checked)),
        }}
      />
      <div className="form-grid">
        <RepostChoiceField
          errorKey={keyOf(position, "mode")}
          errors={errors}
          label={fieldLabels.mode}
          value={category.mode}
          onChange={(mode) => onChange({ mode })}
          options={competitionModeChoicesIn(language)}
        />
        {modeHasTeamSize(category.mode) ? (
          <>
            <NumberField
              position={position}
              errors={errors}
              field="minTeamSize"
              value={category.minTeamSize}
              onChange={(minTeamSize) => onChange({ minTeamSize })}
            />
            <NumberField
              position={position}
              errors={errors}
              field="maxTeamSize"
              value={category.maxTeamSize}
              onChange={(maxTeamSize) => onChange({ maxTeamSize })}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Tautan pendaftaran: the sign-up link of one cabang. */
function RegistrationLinkRow({
  category,
  position,
  errors,
  onChange,
  checkNote,
}: CabangFieldsProps & { checkNote: string | undefined }) {
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const { linkOrGuidebookHint } = useWords(REPOST_FORM_WORDS).branches;
  const linkKey = keyOf(position, "registrationUrl");
  const note = category.registrationUrl === "" ? checkNote : undefined;
  return (
    <CabangRow
      label={fieldLabels.registrationUrl}
      labelFor={fieldIdOf(linkKey)}
      hint={linkOrGuidebookHint}
    >
      <FormInput
        id={fieldIdOf(linkKey)}
        type="url"
        inputMode="url"
        value={category.registrationUrl}
        onChange={(event) => onChange({ registrationUrl: event.target.value })}
        aria-invalid={errors[linkKey] ? true : undefined}
        aria-describedby={joinIds(
          note ? checkNoteIdOf(linkKey) : undefined,
          describedByOf(linkKey, errors),
        )}
      />
      <CheckNote errorKey={linkKey} note={note} />
      <FieldError errorKey={linkKey} errors={errors} />
    </CabangRow>
  );
}

/** Tempat: where one cabang is held, and its city while the place has one. */
function PlaceFields({
  category,
  position,
  errors,
  onChange,
  checkNote,
}: CabangFieldsProps & { checkNote: string | undefined }) {
  const language = useLanguage();
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  return (
    <div className="form-grid">
      <RepostChoiceField
        errorKey={keyOf(position, "location")}
        errors={errors}
        label={fieldLabels.location}
        value={category.location}
        onChange={(location) => onChange({ location })}
        options={competitionLocationOptionsIn(language)}
        checkNote={category.location === "" ? checkNote : undefined}
      />
      {placeHasCity(category.location) ? (
        <RepostTextField
          errorKey={keyOf(position, "locationCity")}
          errors={errors}
          label={fieldLabels.locationCity}
          value={category.locationCity}
          onChange={(locationCity) => onChange({ locationCity })}
        />
      ) : null}
    </div>
  );
}

/** Topik, with what an empty list is saved as. */
function TopicsRow({ category, position, errors, onChange }: CabangFieldsProps) {
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const { topicsEmpty } = useWords(REPOST_FORM_WORDS).branches;
  const topicKey = keyOf(position, "topics");
  const topicLabelId = `${fieldIdOf(topicKey)}-label`;
  const emptyLineId = `${fieldIdOf(topicKey)}-empty`;
  const isEmpty = category.topics.length === 0;
  return (
    <CabangRow label={fieldLabels.topics} labelId={topicLabelId}>
      <TopicFieldHead pickedCount={category.topics.length} />
      <TopicPicker
        picked={category.topics}
        onChange={(topics) => onChange({ topics })}
        labelId={topicLabelId}
        describedBy={joinIds(isEmpty ? emptyLineId : undefined, describedByOf(topicKey, errors))}
        invalid={Boolean(errors[topicKey])}
      />
      {isEmpty ? (
        <p className="form-help" data-tone="attention" id={emptyLineId}>
          {topicsEmpty}
        </p>
      ) : null}
      <FieldError errorKey={topicKey} errors={errors} />
    </CabangRow>
  );
}

const isCloseInThePast = (category: RepostCabangValues, today: string): boolean =>
  category.registrationEndDate !== "" && category.registrationEndDate < today;

/** Every field of one repost cabang, as the label-column rows of the competition editor. */
function RepostCabangFields({
  category,
  position,
  errors,
  onChange,
  today,
  showsName,
  notes,
  guidebookUploadRoute,
  onGuidebookFileChange,
}: CabangFieldsProps & {
  // Today as a WIB calendar date, for the warning on a close that has passed.
  today: string;
  showsName: boolean;
  notes: CabangCheckNotes;
  guidebookUploadRoute: RepostGuidebookUploadRoute;
  onGuidebookFileChange: (file: RepostGuidebookFileValues | null) => void;
}) {
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const branchWords = useWords(REPOST_FORM_WORDS).branches;
  const fieldProps = { category, position, errors, onChange };
  const titleKey = keyOf(position, "title");
  const titleNote = category.title === "" ? notes.title : undefined;
  const feeNote = category.feeState === "" ? notes.fee : undefined;
  const feeLabelId = `${fieldIdOf(keyOf(position, "feeState"))}-label`;
  const feeNoteId = checkNoteIdOf(keyOf(position, "feeState"));
  const descriptionKey = keyOf(position, "description");
  return (
    <div className="stack-md">
      {isCloseInThePast(category, today) ? (
        <Feedback tone="warning">
          {showsName ? branchWords.closePassed : branchWords.onlyClosePassed}
        </Feedback>
      ) : null}
      <div className="cabang-rows">
        <CabangRow label={fieldLabels.title} labelFor={fieldIdOf(titleKey)} required>
          <FormInput
            id={fieldIdOf(titleKey)}
            value={category.title}
            onChange={(event) => onChange({ title: event.target.value, titleEdited: true })}
            aria-invalid={errors[titleKey] ? true : undefined}
            aria-describedby={joinIds(
              titleNote ? checkNoteIdOf(titleKey) : undefined,
              describedByOf(titleKey, errors),
            )}
          />
          <CheckNote errorKey={titleKey} note={titleNote} />
          <FieldError errorKey={titleKey} errors={errors} />
        </CabangRow>
        <RegistrationLinkRow {...fieldProps} checkNote={notes.registrationUrl} />
        <CabangRow label={branchWords.guidebookRow}>
          <div className="guidebook-parts">
            <RepostTextField
              errorKey={keyOf(position, "guidebookUrl")}
              errors={errors}
              label={fieldLabels.guidebookUrl}
              value={category.guidebookUrl}
              onChange={(guidebookUrl) => onChange({ guidebookUrl })}
              type="url"
              inputMode="url"
              checkNote={category.guidebookUrl === "" ? notes.guidebookUrl : undefined}
            />
            <RepostGuidebookFile
              position={position}
              file={category.guidebookFile}
              errors={errors}
              uploadRoute={guidebookUploadRoute}
              onChange={onGuidebookFileChange}
            />
          </div>
        </CabangRow>
        <CabangRow label={showsName ? words.scheduleRow : branchWords.onlyScheduleRow}>
          <RepostScheduleFields {...fieldProps} notes={notes} />
        </CabangRow>
        <CabangRow label={branchWords.placeRow}>
          <PlaceFields {...fieldProps} checkNote={notes.location} />
        </CabangRow>
        <CabangRow label={words.participantsRow}>
          <ParticipantFields {...fieldProps} />
        </CabangRow>
        <CabangRow label={fieldLabels.feeState} labelId={feeLabelId} required>
          <CabangFeeFields
            cabang={category}
            position={position}
            errors={errors}
            locked={false}
            onChange={onChange}
            labelId={feeLabelId}
            choices={words.feeStateOptions}
            checkNoteId={feeNote ? feeNoteId : undefined}
            paidDetails={
              <RepostChoiceField
                errorKey={keyOf(position, "feeBasis")}
                errors={errors}
                label={fieldLabels.feeBasis}
                value={category.feeBasis}
                onChange={(feeBasis) => onChange({ feeBasis })}
                options={words.feeBasisOptions}
              />
            }
          />
          <CheckNote errorKey={keyOf(position, "feeState")} note={feeNote} />
        </CabangRow>
        <TopicsRow {...fieldProps} />
        <CabangRow label={fieldLabels.prizes}>
          <RepostPrizeRows
            position={position}
            prizes={category.prizes}
            errors={errors}
            onChange={(prizes) => onChange({ prizes })}
            checkNote={notes.prizes}
          />
        </CabangRow>
        <CabangRow label={fieldLabels.description} labelFor={fieldIdOf(descriptionKey)}>
          <FormTextareaWithLimit
            id={fieldIdOf(descriptionKey)}
            rows={6}
            value={category.description}
            maxLength={MAX_REPOST_CABANG_DESCRIPTION_LENGTH}
            error={errors[descriptionKey]}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        </CabangRow>
      </div>
    </div>
  );
}

/** The order buttons of one cabang: the order of the cabang is the order the listing shows them in. */
function MoveButtons({
  position,
  total,
  onMove,
}: {
  position: number;
  total: number;
  onMove: (direction: -1 | 1) => void;
}) {
  const words = useWords(REPOST_FORM_WORDS).branches;
  return (
    <>
      <IconButton
        variant="outline"
        icon="arrow-left"
        label={words.moveLeftName}
        disabled={position === 0}
        onClick={() => onMove(-1)}
      />
      <IconButton
        variant="outline"
        icon="arrow-right"
        label={words.moveRightName}
        disabled={position === total - 1}
        onClick={() => onMove(1)}
      />
    </>
  );
}

/** The cabang of a repost, in the cabang card of the competition editor. */
export function RepostCategoriesSection({
  categories,
  errors,
  checkNotes,
  today,
  onStructureChange,
  onCategoryChange,
  isPublished,
  guidebookUploadRoute,
  onGuidebookFileChange,
}: {
  categories: RepostCabangValues[];
  errors: RepostFieldErrors;
  checkNotes: RepostCheckNotes;
  today: string;
  // A cabang of a published repost is on the public page, which its removal note says.
  isPublished: boolean;
  // A cabang was added, removed or moved: errors filed under a position no longer point at the same cabang.
  onStructureChange: (categories: RepostCabangValues[]) => void;
  onCategoryChange: (position: number, patch: Partial<RepostCabangValues>) => void;
  guidebookUploadRoute: RepostGuidebookUploadRoute;
  // An upload ends after the cabang may have moved, so the cabang is named by its key.
  onGuidebookFileChange: (
    cabangKey: string,
    position: number,
    file: RepostGuidebookFileValues | null,
  ) => void;
}) {
  const { openModal } = useModal();
  const words = useWords(REPOST_FORM_WORDS).branches;
  const addCategory = () => onStructureChange([...categories, cabangStartingFrom(categories[0])]);
  const removeCategory = (position: number) =>
    onStructureChange(categories.filter((_, at) => at !== position));
  const confirmRemoval = (position: number) => {
    openModal({
      title: words.removeDialog.title(position + 1),
      body: isPublished ? words.removeDialog.liveBody : words.removeDialog.draftBody,
      alert: true,
      actions: [
        { label: words.removeDialog.cancel },
        {
          label: words.removeDialog.confirm,
          variant: "primary",
          tone: "danger",
          onClick: () => removeCategory(position),
        },
      ],
    });
  };
  const moveCategory = (position: number, direction: -1 | 1) => {
    const target = position + direction;
    if (target < 0 || target >= categories.length) return;
    const reordered = [...categories];
    const moved = reordered[position];
    reordered[position] = reordered[target]!;
    reordered[target] = moved!;
    onStructureChange(reordered);
  };

  return (
    <CabangCard
      cabang={categories}
      errors={errors}
      locked={false}
      headingId={HEADING_ID}
      hint={categories.length === 1 ? undefined : words.hint(MAX_REPOST_CATEGORIES)}
      onAdd={addCategory}
      onRemove={confirmRemoval}
      removeTone="danger"
      tabRowActionsOf={(openPosition) => (
        <MoveButtons
          position={openPosition}
          total={categories.length}
          onMove={(direction) => moveCategory(openPosition, direction)}
        />
      )}
      fieldsOf={(category, position, showsName) => (
        <RepostCabangFields
          category={category}
          position={position}
          errors={errors}
          onChange={(patch) => onCategoryChange(position, patch)}
          today={today}
          showsName={showsName}
          notes={checkNotes[category.key] ?? {}}
          guidebookUploadRoute={guidebookUploadRoute}
          onGuidebookFileChange={(file) => onGuidebookFileChange(category.key, position, file)}
        />
      )}
    />
  );
}
