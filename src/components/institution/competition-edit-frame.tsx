"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { Icon, SideScrollRow, Spinner, TileHeader } from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import {
  COMPETITION_STEP_COUNT,
  type CompetitionStep,
} from "@/components/institution/competition-steps";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";

/** One card of an edit step, as the left list links to it. */
export type EditSectionLink = { id: string; label: string; isMissing: boolean };

/** One step of the left list, with where it links and whether it still misses a required field. */
export type EditStepLink = {
  step: CompetitionStep;
  href: string;
  isMissing: boolean;
};

// --------------------------------------------------------------------------------- Header

/** The square before the title, drawn in the colour of the competition's first topic. */
export function CompetitionTopicTile({ topic }: { topic: string | null }) {
  return (
    <span className="competition-edit-tile" data-topic={topic ?? "other"} aria-hidden="true">
      <span className="competition-edit-tile-stripes" />
      <span className="competition-edit-tile-dot" />
    </span>
  );
}

/**
 * The editor's header: the topic tile, the title with its status pill, and one line under it.
 * `subLine` is absent where nothing goes under the title, as on a frozen competition.
 */
export function CompetitionEditHeader({
  title,
  topic,
  statusPill,
  subLine,
}: {
  title: string;
  topic: string | null;
  statusPill: ReactNode;
  subLine: ReactNode;
}) {
  return (
    <TileHeader
      tile={<CompetitionTopicTile topic={topic} />}
      title={title}
      mark={statusPill}
      subLine={subLine}
    />
  );
}

/**
 * "Langkah N dari 5 · <step> · * wajib diisi", the last part only where the step has one, then
 * the sentence that names an empty required field when the step holds one.
 */
export function DraftStepSubLine({
  step,
  hasRequiredFields,
  hasMissingRequiredField = false,
}: {
  step: CompetitionStep;
  hasRequiredFields: boolean;
  hasMissingRequiredField?: boolean;
}) {
  const { stepTitles, frame } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <>
      {frame.stepPosition(step, COMPETITION_STEP_COUNT)}
      <strong>{stepTitles[step]}</strong>
      {hasRequiredFields ? (
        <>
          {" · "}
          <span className="form-label-marker" aria-hidden="true">
            *
          </span>
          {frame.requiredLegend}
        </>
      ) : null}
      {hasMissingRequiredField ? ` · ${frame.missingFieldSentence}` : null}
    </>
  );
}

// ------------------------------------------------------------------------------ Left list

// The card nearest the top of the screen is the current one, so its link carries the pill.
function useCurrentSectionId(sections: EditSectionLink[]): string | null {
  const firstId = sections[0]?.id ?? null;
  const [currentId, setCurrentId] = useState<string | null>(firstId);
  const idsKey = sections.map((section) => section.id).join(" ");

  useEffect(() => {
    const ids = idsKey === "" ? [] : idsKey.split(" ");
    if (ids.length === 0) return;
    const readCurrent = () => {
      const passed = ids.filter((id) => {
        const element = document.getElementById(id);
        return element !== null && element.getBoundingClientRect().top <= window.innerHeight / 3;
      });
      setCurrentId(passed.at(-1) ?? ids[0] ?? null);
    };
    readCurrent();
    window.addEventListener("scroll", readCurrent, { passive: true });
    window.addEventListener("resize", readCurrent);
    return () => {
      window.removeEventListener("scroll", readCurrent);
      window.removeEventListener("resize", readCurrent);
    };
  }, [idsKey]);

  return currentId;
}

function MissingDot({ label }: { label: string }) {
  return (
    <span className="competition-edit-nav-dot" role="img" aria-label={label}>
      <span aria-hidden="true" />
    </span>
  );
}

function SectionLinks({ sections }: { sections: EditSectionLink[] }) {
  const { missingFieldDotName } = useWords(COMPETITION_EDITOR_WORDS).frame;
  const currentId = useCurrentSectionId(sections);
  if (sections.length < 2) return null;
  return (
    <ul className="competition-edit-nav-sections">
      {sections.map((section) => (
        <li key={section.id}>
          <a
            href={`#${section.id}`}
            className="competition-edit-nav-section"
            aria-current={section.id === currentId ? "location" : undefined}
          >
            {section.label}
            {section.isMissing ? <MissingDot label={missingFieldDotName} /> : null}
          </a>
        </li>
      ))}
    </ul>
  );
}

type StepState = "done" | "current" | "upcoming";

const stepStateOf = (step: CompetitionStep, currentStep: CompetitionStep): StepState => {
  if (step === currentStep) return "current";
  return step < currentStep ? "done" : "upcoming";
};

function StepMark({ step, state }: { step: CompetitionStep; state: StepState }) {
  return (
    <span className="competition-edit-step-mark" data-state={state} aria-hidden="true">
      {state === "done" ? <Icon name="check" size="sm" /> : step}
    </span>
  );
}

/**
 * Where the step row scrolls sideways (a phone), the current step is brought to the middle of the
 * row so it is never left out of sight.
 */
function useCurrentStepCentred(currentStep: CompetitionStep) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !current) return;
    const listBox = list.getBoundingClientRect();
    const currentBox = current.getBoundingClientRect();
    const currentCentre = currentBox.left - listBox.left + list.scrollLeft + currentBox.width / 2;
    list.scrollLeft = currentCentre - listBox.width / 2;
  }, [currentStep]);
  return listRef;
}

/**
 * The left list of a draft: the five numbered steps, joined by a line. The current step lists its
 * cards under it. A link that leaves the step asks first while something is unsaved.
 */
export function DraftStepNav({
  steps,
  currentStep,
  sections,
  onStepLinkClick,
}: {
  steps: EditStepLink[];
  currentStep: CompetitionStep;
  sections: EditSectionLink[];
  onStepLinkClick: (event: MouseEvent<HTMLAnchorElement>, href: string, isCurrent: boolean) => void;
}) {
  const listRef = useCurrentStepCentred(currentStep);
  const { stepTitles, frame } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <nav className="competition-edit-nav" data-kind="steps" aria-label={frame.stepNavName}>
      <SideScrollRow as="ol" rowRef={listRef}>
        {steps.map(({ step, href, isMissing }) => {
          const state = stepStateOf(step, currentStep);
          const isCurrent = state === "current";
          return (
            <li key={step} data-state={state}>
              <Link
                href={href}
                className="competition-edit-nav-step"
                aria-current={isCurrent ? "step" : undefined}
                title={isMissing && !isCurrent ? frame.missingFieldSentence : undefined}
                onClick={(event) => onStepLinkClick(event, href, isCurrent)}
              >
                <StepMark step={step} state={state} />
                <span className="competition-edit-nav-label">
                  {stepTitles[step]}
                  {isMissing && !isCurrent ? (
                    <MissingDot label={frame.missingFieldDotName} />
                  ) : null}
                </span>
              </Link>
              {isCurrent ? <SectionLinks sections={sections} /> : null}
            </li>
          );
        })}
      </SideScrollRow>
    </nav>
  );
}

const DRAFT_STEPS: CompetitionStep[] = [1, 2, 3, 4, 5];

/**
 * The left list before the draft exists: step 1 is current and lists its cards, and the later
 * steps are named without a link, because they open once the draft is saved.
 */
export function UnsavedDraftStepNav({ sections }: { sections: EditSectionLink[] }) {
  const listRef = useCurrentStepCentred(1);
  const { stepTitles, frame } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <nav className="competition-edit-nav" data-kind="steps" aria-label={frame.stepNavName}>
      <SideScrollRow as="ol" rowRef={listRef}>
        {DRAFT_STEPS.map((step) => {
          const state = stepStateOf(step, 1);
          const isCurrent = state === "current";
          return (
            <li key={step} data-state={state}>
              <span
                className="competition-edit-nav-step"
                aria-current={isCurrent ? "step" : undefined}
              >
                <StepMark step={step} state={state} />
                <span className="competition-edit-nav-label">{stepTitles[step]}</span>
              </span>
              {isCurrent ? <SectionLinks sections={sections} /> : null}
            </li>
          );
        })}
      </SideScrollRow>
    </nav>
  );
}

/**
 * The left list of a published competition, drawn like a draft's: the numbered sections joined by
 * a line, the current one marked and listing its cards. A published competition has no step
 * order to finish, so no section gets the done tick.
 */
export function PublishedSectionNav({
  steps,
  currentStep,
  sections,
  onStepLinkClick,
}: {
  steps: EditStepLink[];
  currentStep: CompetitionStep;
  sections: EditSectionLink[];
  onStepLinkClick: (event: MouseEvent<HTMLAnchorElement>, href: string, isCurrent: boolean) => void;
}) {
  const listRef = useCurrentStepCentred(currentStep);
  const { stepTitles, frame } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <nav className="competition-edit-nav" data-kind="steps" aria-label={frame.sectionNavName}>
      <SideScrollRow as="ol" rowRef={listRef}>
        {steps.map(({ step, href, isMissing }) => {
          const isCurrent = step === currentStep;
          const state: StepState = isCurrent ? "current" : "upcoming";
          return (
            <li key={step} data-state={state}>
              <Link
                href={href}
                className="competition-edit-nav-step"
                aria-current={isCurrent ? "page" : undefined}
                title={isMissing && !isCurrent ? frame.missingFieldSentence : undefined}
                onClick={(event) => onStepLinkClick(event, href, isCurrent)}
              >
                <StepMark step={step} state={state} />
                <span className="competition-edit-nav-label">
                  {stepTitles[step]}
                  {isMissing && !isCurrent ? (
                    <MissingDot label={frame.missingFieldDotName} />
                  ) : null}
                </span>
              </Link>
              {isCurrent ? <SectionLinks sections={sections} /> : null}
            </li>
          );
        })}
      </SideScrollRow>
    </nav>
  );
}

// ----------------------------------------------------------------------------- Bottom bar

/**
 * The control at the left of the editor's bottom bar: an icon in a circle with its words beside
 * it, all one button or one link.
 */
export function EditBarLeaveControl({
  icon,
  label,
  href,
  onClick,
  loading = false,
  disabled = false,
}: {
  icon: "door-open";
  label: string;
  href?: string;
  onClick?: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const mark = (
    <span className="edit-bar-leave-mark" aria-hidden="true">
      {loading ? <Spinner size="sm" /> : <Icon name={icon} size="sm" />}
    </span>
  );
  if (href !== undefined) {
    return (
      <Link href={href} className="edit-bar-leave">
        {mark}
        <span className="edit-bar-leave-label">{label}</span>
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="edit-bar-leave"
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
    >
      {mark}
      <span className="edit-bar-leave-label">{label}</span>
    </button>
  );
}
