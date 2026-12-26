"use client";

import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Feedback,
  FormInput,
  FormTextareaWithLimit,
  IconButton,
  TagChoiceChip,
} from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import {
  CabangCard,
  CabangFeeFields,
  CabangRow,
  CabangScheduleTable,
  closeAndSubmissionLinesOf,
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
  emptyRepostCabang,
  modeHasTeamSize,
  type RepostCabangValues,
} from "@/components/reposts/repost-form-values";
import type { RepostCheckNotes } from "@/components/reposts/repost-reading-check-rows";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import {
  categoryFieldKey,
  type REPOST_CATEGORY_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CATEGORIES, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";

export const STALE_CATEGORY_CLOSE_MESSAGE =
  "Tanggal penutupan cabang ini sudah lewat. Periksa apakah post ini masih berlaku.";

const STALE_ONLY_CABANG_CLOSE_MESSAGE =
  "Tanggal penutupan pendaftaran sudah lewat. Periksa apakah post ini masih berlaku.";

const CABANG_HINT = `Satu cabang untuk setiap lomba yang disebut di post, sebanyak-banyaknya ${MAX_REPOST_CATEGORIES}.`;

const HEADING_ID = "repost-categories-heading";

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

const keyOf = (position: number, field: CategoryField): string => categoryFieldKey(position, field);

// Ticking Tidak disebut empties the list beside it, because the save refuses a list with the flag.
const audienceNotStatedPatch = (checked: boolean): Partial<RepostCabangValues> =>
  checked ? { audienceNotStated: true, audience: [] } : { audienceNotStated: false };

const topicsNotStatedPatch = (checked: boolean): Partial<RepostCabangValues> =>
  checked ? { topicsNotStated: true, topics: [] } : { topicsNotStated: false };

type CabangFieldsProps = {
  category: RepostCabangValues;
  position: number;
  errors: RepostFieldErrors;
  onChange: (patch: Partial<RepostCabangValues>) => void;
};

type CabangCheckNotes = RepostCheckNotes["cabang"][string];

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

function PrizeFields({
  category,
  position,
  errors,
  onChange,
  notes,
}: CabangFieldsProps & { notes: CabangCheckNotes }) {
  return (
    <div className="form-grid">
      <NumberField
        position={position}
        errors={errors}
        field="prizeTotalAmount"
        value={category.prizeTotalAmount}
        onChange={(prizeTotalAmount) => onChange({ prizeTotalAmount })}
        checkNote={category.prizeTotalAmount === "" ? notes.prizeTotalAmount : undefined}
      />
      <NumberField
        position={position}
        errors={errors}
        field="prizeFirstAmount"
        value={category.prizeFirstAmount}
        onChange={(prizeFirstAmount) => onChange({ prizeFirstAmount })}
        checkNote={category.prizeFirstAmount === "" ? notes.prizeFirstAmount : undefined}
      />
    </div>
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
}: CabangFieldsProps & {
  // Today as a WIB calendar date, for the warning on a close that has passed.
  today: string;
  showsName: boolean;
  notes: CabangCheckNotes;
}) {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const fieldLabels = useWords(COMPETITION_FIELD_WORDS).branch;
  const fieldProps = { category, position, errors, onChange };
  const titleKey = keyOf(position, "title");
  const titleNote = category.title === "" ? notes.title : undefined;
  const feeNote = category.feeState === "" ? notes.fee : undefined;
  const scheduleNotes = {
    [keyOf(position, "registrationEnd")]:
      category.registrationEndDate === "" ? notes.registrationEnd : undefined,
    [keyOf(position, "submissionDeadline")]:
      category.submissionDate === "" ? notes.submissionDeadline : undefined,
  };
  const topicKey = keyOf(position, "topics");
  const topicLabelId = `${fieldIdOf(topicKey)}-label`;
  const feeLabelId = `${fieldIdOf(keyOf(position, "feeState"))}-label`;
  const feeNoteId = checkNoteIdOf(keyOf(position, "feeState"));
  const descriptionKey = keyOf(position, "description");
  return (
    <div className="stack-md">
      {isCloseInThePast(category, today) ? (
        <Feedback tone="warning">
          {showsName ? STALE_CATEGORY_CLOSE_MESSAGE : STALE_ONLY_CABANG_CLOSE_MESSAGE}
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
        <CabangRow label={showsName ? words.scheduleRow : "Jadwal"}>
          <CabangScheduleTable
            lines={closeAndSubmissionLinesOf(category, language)}
            position={position}
            errors={errors}
            onChange={onChange}
            notes={scheduleNotes}
          />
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
        <CabangRow label={fieldLabels.topics} labelId={topicLabelId} required>
          <TopicFieldHead pickedCount={category.topics.length} />
          <TopicPicker
            picked={category.topics}
            onChange={(topics) => onChange({ topics, topicsNotStated: false })}
            labelId={topicLabelId}
            describedBy={describedByOf(topicKey, errors)}
            invalid={Boolean(errors[topicKey])}
          />
          <div
            className="tag-choice-list"
            role="group"
            aria-labelledby={topicLabelId}
            aria-describedby={describedByOf(topicKey, errors)}
          >
            <TagChoiceChip
              checked={category.topicsNotStated}
              onChange={(event) => onChange(topicsNotStatedPatch(event.target.checked))}
            >
              {words.notStatedChoice}
            </TagChoiceChip>
          </div>
          <FieldError errorKey={topicKey} errors={errors} />
        </CabangRow>
        <CabangRow label={fieldLabels.description} labelFor={fieldIdOf(descriptionKey)}>
          <FormTextareaWithLimit
            id={fieldIdOf(descriptionKey)}
            rows={4}
            value={category.description}
            maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
            error={errors[descriptionKey]}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        </CabangRow>
        <CabangRow label={words.prizesRow}>
          <PrizeFields {...fieldProps} notes={notes} />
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
  return (
    <>
      <IconButton
        variant="outline"
        icon="arrow-left"
        label="Geser cabang ke kiri"
        disabled={position === 0}
        onClick={() => onMove(-1)}
      />
      <IconButton
        variant="outline"
        icon="arrow-right"
        label="Geser cabang ke kanan"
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
}: {
  categories: RepostCabangValues[];
  errors: RepostFieldErrors;
  checkNotes: RepostCheckNotes["cabang"];
  today: string;
  // A cabang of a published repost is on the public page, which its removal note says.
  isPublished: boolean;
  // A cabang was added, removed or moved: errors filed under a position no longer point at the same cabang.
  onStructureChange: (categories: RepostCabangValues[]) => void;
  onCategoryChange: (position: number, patch: Partial<RepostCabangValues>) => void;
}) {
  const { openModal } = useModal();
  const addCategory = () => onStructureChange([...categories, emptyRepostCabang()]);
  const removeCategory = (position: number) =>
    onStructureChange(categories.filter((_, at) => at !== position));
  const confirmRemoval = (position: number) => {
    openModal({
      title: `Hapus cabang ${position + 1}?`,
      body: isPublished
        ? "Cabang ini hilang dari halaman publik setelah Anda menekan Simpan."
        : "Semua isian cabang ini ikut terhapus.",
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Hapus cabang",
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
      hint={categories.length === 1 ? undefined : CABANG_HINT}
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
        />
      )}
    />
  );
}
