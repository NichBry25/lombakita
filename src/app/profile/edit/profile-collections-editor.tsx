"use client";

import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  Button,
  CheckboxField,
  Icon,
  IconButton,
  RemovableChip,
  UploadProgressBar,
  type IconName,
} from "@/components/ui";
import { FormField, FormInput, FormLabel, FormTextarea, SelectField } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { ownerFetch, uploadProfileFile } from "./profile-file-upload";
import { errorMessageFor, refusalCopyKey } from "@/lib/errors/error-copy";
import { PROFILE_COLLECTION_WORDS } from "@/lib/language/words/profile-collection-words";
import { PROFILE_FILE_WORDS } from "@/lib/language/words/profile-file-words";
import { PROFILE_WORDS } from "@/lib/language/words/profile-words";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";
import {
  SOCIAL_PLATFORMS,
  type CertificationEntry,
  type EducationEntry,
  type ExperienceEntry,
  type ProfileCollections,
  type SkillEntry,
  type SkillLinkEntry,
  type SocialLinkEntry,
  type SocialPlatform,
} from "@/server/user-profile/profile-collections-core";

export const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  linkedin: "LinkedIn",
  github: "GitHub",
  instagram: "Instagram",
  x: "X",
  website: "Website",
};

const BASE = "/api/v1/users/me/profile";

// "YYYY-MM-DD" (stored) <-> "YYYY-MM" (month input).
const toMonthInput = (value: string | null): string => (value ? value.slice(0, 7) : "");
const fromMonthInput = (value: string): string | null => (value ? `${value}-01` : null);

type MutationMethod = "POST" | "PUT" | "PATCH" | "DELETE";

type MutationResult = { ok: boolean; entry?: unknown; code: string | null; message: string };
type Mutate = (method: MutationMethod, path: string, body?: unknown) => Promise<MutationResult>;
type AddToast = (t: { type: "success" | "error"; message: string }) => void;

type FormProps<D> = {
  initial: D;
  submitLabel: string;
  busy: boolean;
  onSubmit: (payload: unknown) => void;
  onCancel: () => void;
};

/** What the page asks of the editors: whether an entry form is open or a field holds text. */
export type OpenInputHandle = { hasOpenInput: () => boolean };

// What every editor takes from the orchestrator for a CV import, which replaces the lists.
type CvImportProps = {
  handleRef: Ref<OpenInputHandle>;
  // While true no entry form can be opened and nothing can be typed.
  isCvImportPending: boolean;
};

// --------------------------------------------------------------------------- shared plumbing

// Owns one collection's items + edit state and wires add/update/delete through the mutate helper.
// `addResetKey` bumps after a successful add so the add form (keyed by it) remounts cleared.
function useEditableCollection<T extends { id: string }>(
  initialItems: T[],
  collection: string,
  mutate: Mutate,
  addToast: AddToast,
  labels: { added: string; updated: string },
) {
  const { openModal } = useModal();
  const words = useWords(PROFILE_COLLECTION_WORDS);
  const [items, setItems] = useState<T[]>(initialItems);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addResetKey, setAddResetKey] = useState(0);
  const [isAdding, setIsAdding] = useState(false);

  const openAddForm = () => setIsAdding(true);
  const closeAddForm = () => setIsAdding(false);

  const add = async (payload: unknown): Promise<boolean> => {
    setBusy(true);
    const result = await mutate("POST", `/${collection}`, payload);
    setBusy(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return false;
    }
    setItems((prev) => [result.entry as T, ...prev]);
    setAddResetKey((k) => k + 1);
    setIsAdding(false);
    addToast({ type: "success", message: labels.added });
    return true;
  };

  const update = async (id: string, payload: unknown): Promise<void> => {
    setBusy(true);
    const result = await mutate("PATCH", `/${collection}/${id}`, payload);
    setBusy(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    setItems((prev) => prev.map((item) => (item.id === id ? (result.entry as T) : item)));
    setEditingId(null);
    addToast({ type: "success", message: labels.updated });
  };

  // The entry leaves the page only after the server has confirmed the delete.
  const requestRemove = async (id: string): Promise<ModalOutcome> => {
    const result = await mutate("DELETE", `/${collection}/${id}`);
    if (!result.ok) return { ok: false, message: result.message };
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (editingId === id) setEditingId(null);
    addToast({ type: "success", message: words.entryDeleted });
    return { ok: true };
  };

  const remove = async (id: string): Promise<void> => {
    const outcome = await requestRemove(id);
    if (!outcome.ok) addToast({ type: "error", message: outcome.message });
  };

  // Deleting a saved entry is immediate and permanent, so it asks first. The section's words name
  // what is deleted in the title and on the button.
  const confirmRemove = (
    id: string,
    entryName: string,
    section: { removeQuestion: string; removeButton: string },
  ) => {
    openModal({
      title: section.removeQuestion,
      body: words.removeBody(entryName),
      alert: true,
      actions: [
        { label: words.cancelButton },
        {
          label: section.removeButton,
          variant: "primary",
          tone: "danger",
          onClick: () => requestRemove(id),
        },
      ],
    });
  };

  return {
    items,
    editingId,
    setEditingId,
    busy,
    addResetKey,
    isAdding,
    hasOpenForm: isAdding || editingId !== null,
    openAddForm,
    closeAddForm,
    add,
    update,
    remove,
    confirmRemove,
  };
}

// Wraps a freshly opened add form and puts focus on its first field when it mounts. The callback
// ref has a stable identity, so it runs once per mount and not on every render.
function FocusFirstFieldOnMount({ children }: { children: React.ReactNode }) {
  const focusFirstField = useCallback((wrapper: HTMLDivElement | null) => {
    wrapper?.querySelector<HTMLElement>("input, textarea, select")?.focus();
  }, []);

  return <div ref={focusFirstField}>{children}</div>;
}

// The "+" at the right end of the heading row is how a repeating section gets a new entry.
function SectionShell({
  title,
  addLabel,
  onAdd,
  isAddDisabled,
  children,
}: {
  title: string;
  addLabel?: string;
  onAdd?: () => void;
  isAddDisabled?: boolean;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="page-card pf-editor-section" aria-labelledby={headingId}>
      <div className="page-card-head">
        <h2 id={headingId}>{title}</h2>
        {addLabel && onAdd ? (
          <span className="page-card-head-action">
            <IconButton
              icon="plus"
              variant="outline"
              label={addLabel}
              disabled={isAddDisabled}
              onClick={onAdd}
            />
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

// One entry of a repeating section: a hairline row with the section's icon, the entry, and its
// edit and delete buttons together in one group at the far end. The edit button is absent while
// the entry's form is open. The entry's number is kept for screen readers only.
function EntryPanel({
  heading,
  icon,
  onDelete,
  deleteLabel,
  onEdit,
  editLabel,
  isEditDisabled,
  children,
}: {
  heading: string;
  icon: IconName;
  onDelete?: () => void;
  deleteLabel?: string;
  onEdit?: () => void;
  editLabel?: string;
  isEditDisabled?: boolean;
  children: React.ReactNode;
}) {
  const showEdit = Boolean(onEdit && editLabel);
  const showDelete = Boolean(onDelete && deleteLabel);
  return (
    <li className="pf-entry-row">
      <span className="sr-only">{heading}</span>
      <span className="file-row-tile" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="pf-entry-row-body">{children}</div>
      {showEdit || showDelete ? (
        <div className="pf-entry-actions">
          {showEdit ? (
            <IconButton
              icon="edit"
              label={editLabel!}
              variant="outline"
              disabled={isEditDisabled}
              onClick={onEdit}
            />
          ) : null}
          {showDelete ? (
            <IconButton
              icon="trash"
              label={deleteLabel!}
              variant="outline"
              tone="danger"
              onClick={onDelete}
            />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

// A summary of an entry that is not being edited. An optional `footer` sits under the text
// (used by certifications for their file control).
function EntrySummary({
  title,
  subtitle,
  footer,
}: {
  title: string;
  subtitle?: string | null;
  footer?: React.ReactNode;
}) {
  return (
    <div className="pf-editor-item-main">
      <div className="pf-entry-text">
        <p className="pf-entry-title">{title}</p>
        {subtitle ? <p className="pf-entry-sub">{subtitle}</p> : null}
      </div>
      {footer}
    </div>
  );
}

// The empty entry that the section's "+" opens, under a hairline. It has no delete: Batal in its
// form closes it.
function NewEntryPanel({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <div className="pf-entry-new">
      <p className="pf-entry-panel-heading">{heading}</p>
      <FocusFirstFieldOnMount>{children}</FocusFirstFieldOnMount>
    </div>
  );
}

function FormActions({
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  submitLabel: string;
  busy: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const { cancelButton } = useWords(PROFILE_COLLECTION_WORDS);
  return (
    <div className="pf-editor-form-actions">
      <Button type="button" variant="outline" size="sm" loading={busy} onClick={onSubmit}>
        {submitLabel}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onCancel}>
        {cancelButton}
      </Button>
    </div>
  );
}

// --------------------------------------------------------------------------- Experience

type ExperienceDraft = {
  title: string;
  organizationName: string;
  location: string;
  start: string;
  end: string;
  isCurrent: boolean;
  description: string;
};

const emptyExperienceDraft = (): ExperienceDraft => ({
  title: "",
  organizationName: "",
  location: "",
  start: "",
  end: "",
  isCurrent: false,
  description: "",
});

const experienceDraftFrom = (entry: ExperienceEntry): ExperienceDraft => ({
  title: entry.title,
  organizationName: entry.organizationName ?? "",
  location: entry.location ?? "",
  start: toMonthInput(entry.startDate),
  end: toMonthInput(entry.endDate),
  isCurrent: entry.isCurrent,
  description: entry.description ?? "",
});

const experienceDraftToPayload = (d: ExperienceDraft) => ({
  title: d.title,
  organizationName: d.organizationName || null,
  location: d.location || null,
  startDate: fromMonthInput(d.start),
  endDate: d.isCurrent ? null : fromMonthInput(d.end),
  isCurrent: d.isCurrent,
  description: d.description || null,
});

function ExperienceForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: FormProps<ExperienceDraft>) {
  const uid = useId();
  const { experience: words } = useWords(PROFILE_COLLECTION_WORDS);
  const [d, setD] = useState(initial);
  const set = (patch: Partial<ExperienceDraft>) => setD((prev) => ({ ...prev, ...patch }));

  return (
    <div className="pf-editor-form">
      <FormField>
        <FormLabel htmlFor={`${uid}-title`} required>
          {words.titleLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-title`}
          value={d.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-org`} optional>
          {words.organizationLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-org`}
          value={d.organizationName}
          onChange={(e) => set({ organizationName: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-loc`} optional>
          {words.locationLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-loc`}
          value={d.location}
          onChange={(e) => set({ location: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-start`} optional>
          {words.startLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-start`}
          type="month"
          value={d.start}
          onChange={(e) => set({ start: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-end`} optional>
          {words.endLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-end`}
          type="month"
          value={d.end}
          disabled={d.isCurrent}
          onChange={(e) => set({ end: e.target.value })}
        />
      </FormField>
      <CheckboxField
        className="pf-editor-check"
        checked={d.isCurrent}
        onChange={(e) => set({ isCurrent: e.target.checked })}
      >
        {words.currentLabel}
      </CheckboxField>
      <FormField>
        <FormLabel htmlFor={`${uid}-desc`} optional>
          {words.descriptionLabel}
        </FormLabel>
        <FormTextarea
          id={`${uid}-desc`}
          value={d.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </FormField>
      <FormActions
        submitLabel={submitLabel}
        busy={busy}
        onSubmit={() => onSubmit(experienceDraftToPayload(d))}
        onCancel={onCancel}
      />
    </div>
  );
}

function ExperienceEditor({
  initial,
  mutate,
  addToast,
  onItemsChange,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  initial: ExperienceEntry[];
  mutate: Mutate;
  addToast: AddToast;
  // Tells the skills section which experiences it can link, including one added on this visit.
  onItemsChange: (items: ExperienceEntry[]) => void;
}) {
  const collectionWords = useWords(PROFILE_COLLECTION_WORDS);
  const words = collectionWords.experience;
  const { experienceHeading } = useWords(PROFILE_WORDS);
  const c = useEditableCollection(initial, "experiences", mutate, addToast, words);
  useEffect(() => onItemsChange(c.items), [c.items, onItemsChange]);
  useImperativeHandle(handleRef, () => ({ hasOpenInput: () => c.hasOpenForm }));

  return (
    <SectionShell
      title={experienceHeading}
      addLabel={words.addName}
      onAdd={c.openAddForm}
      isAddDisabled={isCvImportPending}
    >
      <ul className="pf-editor-list">
        {c.items.map((entry, index) => (
          <EntryPanel
            key={entry.id}
            heading={words.entryHeading(index + 1)}
            icon="briefcase"
            onDelete={() => c.confirmRemove(entry.id, entry.title, words)}
            deleteLabel={words.deleteName(entry.title)}
            onEdit={c.editingId === entry.id ? undefined : () => c.setEditingId(entry.id)}
            editLabel={words.editName(entry.title)}
            isEditDisabled={isCvImportPending}
          >
            {c.editingId === entry.id ? (
              <ExperienceForm
                initial={experienceDraftFrom(entry)}
                submitLabel={collectionWords.saveButton}
                busy={c.busy}
                onSubmit={(p) => c.update(entry.id, p)}
                onCancel={() => c.setEditingId(null)}
              />
            ) : (
              <EntrySummary title={entry.title} subtitle={entry.organizationName} />
            )}
          </EntryPanel>
        ))}
      </ul>
      {c.isAdding ? (
        <NewEntryPanel heading={words.entryHeading(c.items.length + 1)}>
          <ExperienceForm
            key={c.addResetKey}
            initial={emptyExperienceDraft()}
            submitLabel={collectionWords.saveButton}
            busy={c.busy}
            onSubmit={(p) => c.add(p)}
            onCancel={c.closeAddForm}
          />
        </NewEntryPanel>
      ) : null}
    </SectionShell>
  );
}

// --------------------------------------------------------------------------- Education

type EducationDraft = {
  school: string;
  degree: string;
  fieldOfStudy: string;
  startYear: string;
  endYear: string;
};

const emptyEducationDraft = (): EducationDraft => ({
  school: "",
  degree: "",
  fieldOfStudy: "",
  startYear: "",
  endYear: "",
});

const educationDraftFrom = (entry: EducationEntry): EducationDraft => ({
  school: entry.school,
  degree: entry.degree ?? "",
  fieldOfStudy: entry.fieldOfStudy ?? "",
  startYear: entry.startYear?.toString() ?? "",
  endYear: entry.endYear?.toString() ?? "",
});

const parseYear = (v: string): number | null => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? null : n;
};

const educationDraftToPayload = (d: EducationDraft) => ({
  school: d.school,
  degree: d.degree || null,
  fieldOfStudy: d.fieldOfStudy || null,
  startYear: parseYear(d.startYear),
  endYear: parseYear(d.endYear),
});

function EducationForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: FormProps<EducationDraft>) {
  const uid = useId();
  const { education: words } = useWords(PROFILE_COLLECTION_WORDS);
  const [d, setD] = useState(initial);
  const set = (patch: Partial<EducationDraft>) => setD((prev) => ({ ...prev, ...patch }));

  return (
    <div className="pf-editor-form">
      <FormField>
        <FormLabel htmlFor={`${uid}-school`} required>
          {words.schoolLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-school`}
          value={d.school}
          onChange={(e) => set({ school: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-degree`} optional>
          {words.degreeLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-degree`}
          value={d.degree}
          onChange={(e) => set({ degree: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-field`} optional>
          {words.fieldOfStudyLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-field`}
          value={d.fieldOfStudy}
          onChange={(e) => set({ fieldOfStudy: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-start`} optional>
          {words.startYearLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-start`}
          type="number"
          value={d.startYear}
          onChange={(e) => set({ startYear: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-end`} optional>
          {words.endYearLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-end`}
          type="number"
          value={d.endYear}
          onChange={(e) => set({ endYear: e.target.value })}
        />
      </FormField>
      <FormActions
        submitLabel={submitLabel}
        busy={busy}
        onSubmit={() => onSubmit(educationDraftToPayload(d))}
        onCancel={onCancel}
      />
    </div>
  );
}

function EducationEditor({
  initial,
  mutate,
  addToast,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  initial: EducationEntry[];
  mutate: Mutate;
  addToast: AddToast;
}) {
  const collectionWords = useWords(PROFILE_COLLECTION_WORDS);
  const words = collectionWords.education;
  const { educationHeading } = useWords(PROFILE_WORDS);
  const c = useEditableCollection(initial, "educations", mutate, addToast, words);
  useImperativeHandle(handleRef, () => ({ hasOpenInput: () => c.hasOpenForm }));

  return (
    <SectionShell
      title={educationHeading}
      addLabel={words.addName}
      onAdd={c.openAddForm}
      isAddDisabled={isCvImportPending}
    >
      <ul className="pf-editor-list">
        {c.items.map((entry, index) => (
          <EntryPanel
            key={entry.id}
            heading={words.entryHeading(index + 1)}
            icon="graduation-cap"
            onDelete={() => c.confirmRemove(entry.id, entry.school, words)}
            deleteLabel={words.deleteName(entry.school)}
            onEdit={c.editingId === entry.id ? undefined : () => c.setEditingId(entry.id)}
            editLabel={words.editName(entry.school)}
            isEditDisabled={isCvImportPending}
          >
            {c.editingId === entry.id ? (
              <EducationForm
                initial={educationDraftFrom(entry)}
                submitLabel={collectionWords.saveButton}
                busy={c.busy}
                onSubmit={(p) => c.update(entry.id, p)}
                onCancel={() => c.setEditingId(null)}
              />
            ) : (
              <EntrySummary title={entry.school} subtitle={entry.fieldOfStudy ?? entry.degree} />
            )}
          </EntryPanel>
        ))}
      </ul>
      {c.isAdding ? (
        <NewEntryPanel heading={words.entryHeading(c.items.length + 1)}>
          <EducationForm
            key={c.addResetKey}
            initial={emptyEducationDraft()}
            submitLabel={collectionWords.saveButton}
            busy={c.busy}
            onSubmit={(p) => c.add(p)}
            onCancel={c.closeAddForm}
          />
        </NewEntryPanel>
      ) : null}
    </SectionShell>
  );
}

// --------------------------------------------------------------------------- Skills

type SkillLinkTarget = { kind: SkillLinkEntry["kind"]; id: string; title: string };

const linkTargetKey = (target: { kind: string; id: string }): string =>
  `${target.kind}:${target.id}`;

// Moves the skill at `from` to `to`, keeping every other skill in its order.
export const moveSkill = (items: SkillEntry[], from: number, to: number): SkillEntry[] => {
  if (from === to || to < 0 || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (!moved) return items;
  next.splice(to, 0, moved);
  return next;
};

// One skill: a drag handle that also moves with the arrow keys, the name, what it is linked to,
// a select that links it to an experience or a certification, and its delete.
function SkillRowEditor({
  entry,
  index,
  linkTargets,
  busy,
  onMoveBy,
  onLink,
  onUnlink,
  onRemove,
  dragHandlers,
}: {
  entry: SkillEntry;
  index: number;
  linkTargets: SkillLinkTarget[];
  busy: boolean;
  onMoveBy: (index: number, step: number) => void;
  onLink: (entry: SkillEntry, target: SkillLinkTarget) => void;
  onUnlink: (entry: SkillEntry, link: SkillLinkEntry) => void;
  onRemove: (entry: SkillEntry) => void;
  dragHandlers: {
    onDragStart: () => void;
    onDragOver: (event: React.DragEvent<HTMLLIElement>) => void;
    onDrop: () => void;
    onDragEnd: () => void;
    isDragging: boolean;
  };
}) {
  const { skill: words } = useWords(PROFILE_COLLECTION_WORDS);
  const { linkedToName } = useWords(PROFILE_WORDS);
  const linkedKeys = new Set(entry.links.map((link) => linkTargetKey(link)));
  const openTargets = linkTargets.filter((target) => !linkedKeys.has(linkTargetKey(target)));
  const onHandleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    onMoveBy(index, event.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <li
      className="pf-skill-edit-row"
      draggable
      data-dragging={dragHandlers.isDragging || undefined}
      onDragStart={dragHandlers.onDragStart}
      onDragOver={dragHandlers.onDragOver}
      onDrop={dragHandlers.onDrop}
      onDragEnd={dragHandlers.onDragEnd}
    >
      <button
        type="button"
        className="pf-skill-handle"
        aria-label={words.handleName(entry.name, index + 1)}
        onKeyDown={onHandleKeyDown}
      >
        <span className="pf-skill-handle-number data-text" aria-hidden="true">
          {index + 1}
        </span>
        <Icon name="arrow-up-down" size="sm" aria-hidden="true" />
      </button>
      <div className="pf-skill-edit-body">
        <span className="pf-entry-title">{entry.name}</span>
        {entry.links.length > 0 ? (
          <ul className="pf-skill-links" aria-label={linkedToName(entry.name)}>
            {entry.links.map((link) => (
              <li key={linkTargetKey(link)}>
                <RemovableChip
                  leading={
                    <Icon
                      name={link.kind === "experience" ? "briefcase" : "award"}
                      size="sm"
                      aria-hidden="true"
                    />
                  }
                  title={link.title}
                  disabled={busy}
                  removeLabel={words.unlinkName(link.title, entry.name)}
                  onRemove={() => onUnlink(entry, link)}
                >
                  {link.title}
                </RemovableChip>
              </li>
            ))}
          </ul>
        ) : null}
        {openTargets.length > 0 ? (
          <SelectField
            className="pf-skill-link-select"
            label={words.linkName(entry.name)}
            placeholder={words.linkPlaceholder}
            value=""
            disabled={busy}
            options={openTargets.map((target) => ({
              value: linkTargetKey(target),
              label:
                target.kind === "experience"
                  ? words.experienceOption(target.title)
                  : words.certificationOption(target.title),
            }))}
            onChange={(value) => {
              const target = openTargets.find((option) => linkTargetKey(option) === value);
              if (target) onLink(entry, target);
            }}
          />
        ) : null}
      </div>
      <IconButton
        icon="trash"
        variant="outline"
        label={words.deleteName(entry.name)}
        onClick={() => onRemove(entry)}
      />
    </li>
  );
}

// Keahlian in the owner's order (DEC-0345): drag a row or use the arrow keys on its handle, and
// the whole order is saved at once. A failed save puts the earlier order back.
function SkillEditor({
  initial,
  linkTargets,
  mutate,
  addToast,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  initial: SkillEntry[];
  linkTargets: SkillLinkTarget[];
  mutate: Mutate;
  addToast: AddToast;
}) {
  const collectionWords = useWords(PROFILE_COLLECTION_WORDS);
  const words = collectionWords.skill;
  const { skillsHeading } = useWords(PROFILE_WORDS);
  const [items, setItems] = useState<SkillEntry[]>(initial);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  useImperativeHandle(handleRef, () => ({ hasOpenInput: () => name.trim() !== "" }));

  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const result = await mutate("POST", "/skills", { name });
    setBusy(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    setItems((prev) => [...prev, { ...(result.entry as SkillEntry), links: [] }]);
    setName("");
    addToast({ type: "success", message: words.added });
  };

  const saveOrder = async (next: SkillEntry[], previous: SkillEntry[]) => {
    setItems(next);
    const result = await mutate("PUT", "/skill-order", { skillIds: next.map((item) => item.id) });
    if (result.ok) return;
    setItems(previous);
    addToast({ type: "error", message: result.message });
  };

  const moveBy = (index: number, step: number) => {
    const next = moveSkill(items, index, index + step);
    if (next !== items) void saveOrder(next, items);
  };

  const dropAt = (index: number) => {
    if (dragIndex === null) return;
    const next = moveSkill(items, dragIndex, index);
    setDragIndex(null);
    if (next !== items) void saveOrder(next, items);
  };

  const replaceLinks = (skillId: string, links: SkillLinkEntry[]) =>
    setItems((prev) => prev.map((item) => (item.id === skillId ? { ...item, links } : item)));

  const link = async (entry: SkillEntry, target: SkillLinkTarget) => {
    setBusy(true);
    const result = await mutate("POST", "/skill-links", {
      skillId: entry.id,
      kind: target.kind,
      itemId: target.id,
    });
    setBusy(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    replaceLinks(entry.id, [...entry.links, target]);
  };

  const unlink = async (entry: SkillEntry, linked: SkillLinkEntry) => {
    setBusy(true);
    const result = await mutate("DELETE", "/skill-links", {
      skillId: entry.id,
      kind: linked.kind,
      itemId: linked.id,
    });
    setBusy(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    replaceLinks(
      entry.id,
      entry.links.filter((item) => linkTargetKey(item) !== linkTargetKey(linked)),
    );
  };

  const remove = async (entry: SkillEntry) => {
    const result = await mutate("DELETE", `/skills/${entry.id}`);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    setItems((prev) => prev.filter((item) => item.id !== entry.id));
    addToast({ type: "success", message: collectionWords.entryDeleted });
  };

  return (
    <SectionShell title={skillsHeading}>
      {items.length > 0 ? (
        <ol className="pf-skill-edit-rows">
          {items.map((entry, index) => (
            <SkillRowEditor
              key={entry.id}
              entry={entry}
              index={index}
              linkTargets={linkTargets}
              busy={busy}
              onMoveBy={moveBy}
              onLink={(skill, target) => void link(skill, target)}
              onUnlink={(skill, linked) => void unlink(skill, linked)}
              onRemove={(skill) => void remove(skill)}
              dragHandlers={{
                onDragStart: () => setDragIndex(index),
                onDragOver: (event) => event.preventDefault(),
                onDrop: () => dropAt(index),
                onDragEnd: () => setDragIndex(null),
                isDragging: dragIndex === index,
              }}
            />
          ))}
        </ol>
      ) : null}
      <div className="field-with-action pf-skill-add">
        <FormInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={words.addPlaceholder}
          aria-label={words.nameLabel}
          disabled={isCvImportPending}
        />
        <IconButton
          icon="plus"
          label={words.addName}
          variant="outline"
          disabled={busy || isCvImportPending}
          onClick={() => void add()}
        />
      </div>
    </SectionShell>
  );
}

// --------------------------------------------------------------------------- Certifications

type CertificationDraft = {
  name: string;
  issuer: string;
  issueDate: string;
  expiryDate: string;
  credentialId: string;
  credentialUrl: string;
};

const emptyCertificationDraft = (): CertificationDraft => ({
  name: "",
  issuer: "",
  issueDate: "",
  expiryDate: "",
  credentialId: "",
  credentialUrl: "",
});

const certificationDraftFrom = (entry: CertificationEntry): CertificationDraft => ({
  name: entry.name,
  issuer: entry.issuer ?? "",
  issueDate: toMonthInput(entry.issueDate),
  expiryDate: toMonthInput(entry.expiryDate),
  credentialId: entry.credentialId ?? "",
  credentialUrl: entry.credentialUrl ?? "",
});

const certificationDraftToPayload = (d: CertificationDraft) => ({
  name: d.name,
  issuer: d.issuer || null,
  issueDate: fromMonthInput(d.issueDate),
  expiryDate: fromMonthInput(d.expiryDate),
  credentialId: d.credentialId || null,
  credentialUrl: d.credentialUrl || null,
});

function CertificationForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: FormProps<CertificationDraft>) {
  const uid = useId();
  const { certification: words } = useWords(PROFILE_COLLECTION_WORDS);
  const [d, setD] = useState(initial);
  const set = (patch: Partial<CertificationDraft>) => setD((prev) => ({ ...prev, ...patch }));

  return (
    <div className="pf-editor-form">
      <FormField>
        <FormLabel htmlFor={`${uid}-name`} required>
          {words.nameLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-name`}
          value={d.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-issuer`} optional>
          {words.issuerLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-issuer`}
          value={d.issuer}
          onChange={(e) => set({ issuer: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-issued`} optional>
          {words.issueDateLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-issued`}
          type="month"
          value={d.issueDate}
          onChange={(e) => set({ issueDate: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-expiry`} optional>
          {words.expiryDateLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-expiry`}
          type="month"
          value={d.expiryDate}
          onChange={(e) => set({ expiryDate: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-cred-id`} optional>
          {words.credentialIdLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-cred-id`}
          value={d.credentialId}
          onChange={(e) => set({ credentialId: e.target.value })}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-cred-url`} optional>
          {words.credentialUrlLabel}
        </FormLabel>
        <FormInput
          id={`${uid}-cred-url`}
          value={d.credentialUrl}
          onChange={(e) => set({ credentialUrl: e.target.value })}
        />
      </FormField>
      <FormActions
        submitLabel={submitLabel}
        busy={busy}
        onSubmit={() => onSubmit(certificationDraftToPayload(d))}
        onCancel={onCancel}
      />
    </div>
  );
}

type CertFileAction = "upload" | "remove";

// Per-certification file control. Manages its own local file state (the parent editor seeds its
// item list once on mount, so a router.refresh would not update it — local state is authoritative
// here). After an upload the download link is unavailable until the next full page load; the file
// is attached and shown by name immediately.
function CertFileControl({
  expectedUserId,
  certId,
  initialFileName,
  initialFileUrl,
  addToast,
}: {
  expectedUserId: string;
  certId: string;
  initialFileName: string | null;
  initialFileUrl: string | null;
  addToast: AddToast;
}) {
  const language = useLanguage();
  const { certification: words } = useWords(PROFILE_COLLECTION_WORDS);
  const { removeFailed } = useWords(PROFILE_FILE_WORDS);
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(initialFileName);
  const [fileUrl] = useState<string | null>(initialFileUrl);
  const [runningAction, setRunningAction] = useState<CertFileAction | null>(null);
  const uploadProgress = useUploadProgress();
  const isBusy = runningAction !== null;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setRunningAction("upload");
    uploadProgress.begin([file]);
    try {
      const result = await uploadProfileFile(
        expectedUserId,
        "certification",
        {
          uploadUrlPath: `/uploads/certifications/${certId}/upload-url`,
          recordPath: `/uploads/certifications/${certId}`,
        },
        file,
        uploadProgress,
        language,
      );
      if (inputRef.current) inputRef.current.value = "";
      if (!result.ok) {
        addToast({ type: "error", message: result.message });
        return;
      }
      setFileName(file.name);
      addToast({ type: "success", message: words.fileUploaded });
    } finally {
      uploadProgress.end();
      setRunningAction(null);
    }
  };

  const onRemove = async () => {
    setRunningAction("remove");
    const result = await ownerFetch(
      expectedUserId,
      `/uploads/certifications/${certId}`,
      { method: "DELETE" },
      removeFailed,
      language,
    );
    setRunningAction(null);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    setFileName(null);
    addToast({ type: "success", message: words.fileDeleted });
  };

  return (
    <div className="pf-cert-file">
      {fileName ? (
        <span className="pf-entry-meta">
          {words.fileLine(fileName)}
          {fileUrl ? (
            <>
              {" · "}
              <a href={fileUrl} target="_blank" rel="noopener noreferrer">
                {words.viewLink}
              </a>
            </>
          ) : null}
        </span>
      ) : (
        <span className="pf-entry-meta">{words.noFile}</span>
      )}
      <div className="stack-xs">
        <div className="pf-cert-file-actions">
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="pf-visually-hidden"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={runningAction === "upload"}
            disabled={isBusy && runningAction !== "upload"}
            leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
            aria-label={fileName ? words.replaceFileName : undefined}
            onClick={() => inputRef.current?.click()}
          >
            {words.chooseFileButton}
          </Button>
          {fileName && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="danger-link"
              loading={runningAction === "remove"}
              disabled={isBusy && runningAction !== "remove"}
              onClick={onRemove}
            >
              {words.deleteFileButton}
            </Button>
          )}
        </div>
        <UploadProgressBar progress={uploadProgress} />
      </div>
    </div>
  );
}

function CertificationEditor({
  expectedUserId,
  initial,
  mutate,
  addToast,
  onItemsChange,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  expectedUserId: string;
  initial: CertificationEntry[];
  mutate: Mutate;
  addToast: AddToast;
  // Tells the skills section which certifications it can link, including one added on this visit.
  onItemsChange: (items: CertificationEntry[]) => void;
}) {
  const collectionWords = useWords(PROFILE_COLLECTION_WORDS);
  const words = collectionWords.certification;
  const { certificationsHeading } = useWords(PROFILE_WORDS);
  const c = useEditableCollection(initial, "certifications", mutate, addToast, words);
  useEffect(() => onItemsChange(c.items), [c.items, onItemsChange]);
  useImperativeHandle(handleRef, () => ({ hasOpenInput: () => c.hasOpenForm }));

  return (
    <SectionShell
      title={certificationsHeading}
      addLabel={words.addName}
      onAdd={c.openAddForm}
      isAddDisabled={isCvImportPending}
    >
      <ul className="pf-editor-list">
        {c.items.map((entry, index) => (
          <EntryPanel
            key={entry.id}
            heading={words.entryHeading(index + 1)}
            icon="award"
            onDelete={() => c.confirmRemove(entry.id, entry.name, words)}
            deleteLabel={words.deleteName(entry.name)}
            onEdit={c.editingId === entry.id ? undefined : () => c.setEditingId(entry.id)}
            editLabel={words.editName(entry.name)}
            isEditDisabled={isCvImportPending}
          >
            {c.editingId === entry.id ? (
              <CertificationForm
                initial={certificationDraftFrom(entry)}
                submitLabel={collectionWords.saveButton}
                busy={c.busy}
                onSubmit={(p) => c.update(entry.id, p)}
                onCancel={() => c.setEditingId(null)}
              />
            ) : (
              <EntrySummary
                title={entry.name}
                subtitle={entry.issuer}
                footer={
                  <CertFileControl
                    expectedUserId={expectedUserId}
                    certId={entry.id}
                    initialFileName={entry.fileName}
                    initialFileUrl={entry.fileUrl}
                    addToast={addToast}
                  />
                }
              />
            )}
          </EntryPanel>
        ))}
      </ul>
      {c.isAdding ? (
        <NewEntryPanel heading={words.entryHeading(c.items.length + 1)}>
          <CertificationForm
            key={c.addResetKey}
            initial={emptyCertificationDraft()}
            submitLabel={collectionWords.saveButton}
            busy={c.busy}
            onSubmit={(p) => c.add(p)}
            onCancel={c.closeAddForm}
          />
        </NewEntryPanel>
      ) : null}
    </SectionShell>
  );
}

// --------------------------------------------------------------------------- Social links

type SocialLinkDraft = { platform: SocialPlatform; url: string };

const emptySocialLinkDraft = (): SocialLinkDraft => ({ platform: "linkedin", url: "" });

const socialLinkDraftFrom = (entry: SocialLinkEntry): SocialLinkDraft => ({
  platform: entry.platform,
  url: entry.url,
});

function SocialLinkForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: FormProps<SocialLinkDraft>) {
  const uid = useId();
  const [d, setD] = useState(initial);
  const set = (patch: Partial<SocialLinkDraft>) => setD((prev) => ({ ...prev, ...patch }));

  return (
    <div className="pf-editor-form">
      <FormField>
        <FormLabel htmlFor={`${uid}-platform`} required>
          Platform
        </FormLabel>
        <SelectField
          id={`${uid}-platform`}
          label="Platform"
          required
          value={d.platform}
          onChange={(value) => set({ platform: value as SocialPlatform })}
          options={SOCIAL_PLATFORMS.map((p) => ({ value: p, label: PLATFORM_LABELS[p] }))}
        />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${uid}-url`} required>
          URL
        </FormLabel>
        <FormInput
          id={`${uid}-url`}
          value={d.url}
          onChange={(e) => set({ url: e.target.value })}
          placeholder="https://"
        />
      </FormField>
      <FormActions
        submitLabel={submitLabel}
        busy={busy}
        onSubmit={() => onSubmit({ platform: d.platform, url: d.url })}
        onCancel={onCancel}
      />
    </div>
  );
}

function SocialLinkEditor({
  initial,
  mutate,
  addToast,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  initial: SocialLinkEntry[];
  mutate: Mutate;
  addToast: AddToast;
}) {
  const collectionWords = useWords(PROFILE_COLLECTION_WORDS);
  const words = collectionWords.socialLink;
  const { socialLinksHeading } = useWords(PROFILE_WORDS);
  const c = useEditableCollection(initial, "social-links", mutate, addToast, words);
  useImperativeHandle(handleRef, () => ({ hasOpenInput: () => c.hasOpenForm }));

  return (
    <SectionShell
      title={socialLinksHeading}
      addLabel={words.addName}
      onAdd={c.openAddForm}
      isAddDisabled={isCvImportPending}
    >
      <ul className="pf-editor-list">
        {c.items.map((entry, index) => (
          <EntryPanel
            key={entry.id}
            heading={words.entryHeading(index + 1)}
            icon="link"
            onDelete={() => c.confirmRemove(entry.id, PLATFORM_LABELS[entry.platform], words)}
            deleteLabel={words.deleteName(PLATFORM_LABELS[entry.platform])}
            onEdit={c.editingId === entry.id ? undefined : () => c.setEditingId(entry.id)}
            editLabel={words.editName(PLATFORM_LABELS[entry.platform])}
            isEditDisabled={isCvImportPending}
          >
            {c.editingId === entry.id ? (
              <SocialLinkForm
                initial={socialLinkDraftFrom(entry)}
                submitLabel={collectionWords.saveButton}
                busy={c.busy}
                onSubmit={(p) => c.update(entry.id, p)}
                onCancel={() => c.setEditingId(null)}
              />
            ) : (
              <EntrySummary title={PLATFORM_LABELS[entry.platform]} subtitle={entry.url} />
            )}
          </EntryPanel>
        ))}
      </ul>
      {c.isAdding ? (
        <NewEntryPanel heading={words.entryHeading(c.items.length + 1)}>
          <SocialLinkForm
            key={c.addResetKey}
            initial={emptySocialLinkDraft()}
            submitLabel={collectionWords.saveButton}
            busy={c.busy}
            onSubmit={(p) => c.add(p)}
            onCancel={c.closeAddForm}
          />
        </NewEntryPanel>
      ) : null}
    </SectionShell>
  );
}

// --------------------------------------------------------------------------- Orchestrator

export function ProfileCollectionsEditor({
  expectedUserId,
  initial,
  handleRef,
  isCvImportPending,
}: CvImportProps & {
  expectedUserId: string;
  initial: ProfileCollections;
}) {
  const { addToast } = useToast();
  const words = useWords(PROFILE_COLLECTION_WORDS);
  const language = useLanguage();
  const [experiences, setExperiences] = useState(initial.experiences);
  const [certifications, setCertifications] = useState(initial.certifications);
  const experienceInputRef = useRef<OpenInputHandle>(null);
  const educationInputRef = useRef<OpenInputHandle>(null);
  const certificationInputRef = useRef<OpenInputHandle>(null);
  const skillInputRef = useRef<OpenInputHandle>(null);
  const socialLinkInputRef = useRef<OpenInputHandle>(null);
  useImperativeHandle(handleRef, () => ({
    hasOpenInput: () =>
      [
        experienceInputRef,
        educationInputRef,
        certificationInputRef,
        skillInputRef,
        socialLinkInputRef,
      ].some((editorRef) => editorRef.current?.hasOpenInput() === true),
  }));

  // Single request helper. Normalizes the JSON envelope so callers only branch on ok/message.
  const mutate: Mutate = async (method, path, body) => {
    try {
      const res = await sessionFetch(expectedUserId, `${BASE}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      let data: {
        entry?: unknown;
        error?: { code?: string; details?: { fields?: string[] } };
      } = {};
      try {
        data = await res.json();
      } catch {
        /* empty body is fine */
      }
      if (!res.ok) {
        const code = data.error?.code ?? null;
        const copyKey = refusalCopyKey(
          data.error?.code,
          data.error?.details?.fields?.[0],
          words.refusals,
        );
        const message = errorMessageFor(copyKey, words.refusals, words.fallbacks[method], language);
        return { ok: false, code, message };
      }
      return { ok: true, entry: data.entry, code: null, message: "" };
    } catch {
      return { ok: false, code: "network", message: words.connectionFailed };
    }
  };

  return (
    <div className="pf-editor">
      <ExperienceEditor
        initial={initial.experiences}
        mutate={mutate}
        addToast={addToast}
        onItemsChange={setExperiences}
        handleRef={experienceInputRef}
        isCvImportPending={isCvImportPending}
      />
      <EducationEditor
        initial={initial.educations}
        mutate={mutate}
        addToast={addToast}
        handleRef={educationInputRef}
        isCvImportPending={isCvImportPending}
      />
      <CertificationEditor
        expectedUserId={expectedUserId}
        initial={initial.certifications}
        mutate={mutate}
        addToast={addToast}
        onItemsChange={setCertifications}
        handleRef={certificationInputRef}
        isCvImportPending={isCvImportPending}
      />
      <SkillEditor
        initial={initial.skills}
        linkTargets={[
          ...experiences.map((entry) => ({
            kind: "experience" as const,
            id: entry.id,
            title: entry.title,
          })),
          ...certifications.map((entry) => ({
            kind: "certification" as const,
            id: entry.id,
            title: entry.name,
          })),
        ]}
        mutate={mutate}
        addToast={addToast}
        handleRef={skillInputRef}
        isCvImportPending={isCvImportPending}
      />
      <SocialLinkEditor
        initial={initial.socialLinks}
        mutate={mutate}
        addToast={addToast}
        handleRef={socialLinkInputRef}
        isCvImportPending={isCvImportPending}
      />
    </div>
  );
}
