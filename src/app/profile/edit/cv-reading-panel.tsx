"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, CheckboxField, Panel, Spinner } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PROFILE_FILE_WORDS } from "@/lib/language/words/profile-file-words";
import type { CvProposal } from "@/server/user-profile/cv-reader-core";
import { PLATFORM_LABELS } from "./profile-collections-editor";
import { ownerFetch, readStoredResume } from "./profile-file-upload";

type SectionKey = keyof CvProposal;

type SectionView = { key: SectionKey; label: string; lines: string[] };

const joinParts = (...parts: Array<string | null>): string =>
  parts.filter((part): part is string => Boolean(part)).join(" · ");

const sectionViewsOf = (proposal: CvProposal, language: AppLanguage): SectionView[] => {
  const words = wordsIn(PROFILE_FILE_WORDS, language).cvReading;
  const views: SectionView[] = [];
  if (proposal.bio) {
    views.push({ key: "bio", label: words.bioSection, lines: [proposal.bio] });
  }
  if (proposal.experiences) {
    views.push({
      key: "experiences",
      label: words.experiencesSection(proposal.experiences.length),
      lines: proposal.experiences.map((item) => joinParts(item.title, item.organizationName)),
    });
  }
  if (proposal.educations) {
    views.push({
      key: "educations",
      label: words.educationsSection(proposal.educations.length),
      lines: proposal.educations.map((item) => joinParts(item.school, item.degree)),
    });
  }
  if (proposal.skills) {
    views.push({
      key: "skills",
      label: words.skillsSection(proposal.skills.length),
      lines: [proposal.skills.map((item) => item.name).join(", ")],
    });
  }
  if (proposal.certifications) {
    views.push({
      key: "certifications",
      label: words.certificationsSection(proposal.certifications.length),
      lines: proposal.certifications.map((item) => joinParts(item.name, item.issuer)),
    });
  }
  if (proposal.socialLinks) {
    views.push({
      key: "socialLinks",
      label: words.socialLinksSection(proposal.socialLinks.length),
      lines: proposal.socialLinks.map((item) =>
        joinParts(PLATFORM_LABELS[item.platform], item.url),
      ),
    });
  }
  return views;
};

const pickCheckedSections = (
  proposal: CvProposal,
  views: SectionView[],
  checked: Record<string, boolean>,
): CvProposal => {
  const picked: Record<string, unknown> = {};
  for (const view of views) {
    if (checked[view.key]) picked[view.key] = proposal[view.key];
  }
  return picked as CvProposal;
};

type Props = {
  expectedUserId: string;
  // Called after a save, with the bio when the import carried one, so the edit form shows it.
  onImported: (importedBio: string | undefined) => void;
  // Called when the reading is over: nothing found, a read failure, dismissed, or saved.
  onFinished: () => void;
  // Asked at Simpan: true while the page holds input that the import would throw away.
  hasOpenInput: () => boolean;
  onImportStarted: () => void;
  onImportFailed: () => void;
};

// Reads the resume just uploaded and, when the server finds profile sections in it, shows them
// for the candidate to keep or leave out. Nothing is saved until Simpan is pressed.
export function CvReadingPanel({
  expectedUserId,
  onImported,
  onFinished,
  hasOpenInput,
  onImportStarted,
  onImportFailed,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const fileWords = useWords(PROFILE_FILE_WORDS);
  const words = fileWords.cvReading;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hasStartedReading = useRef(false);

  const [proposal, setProposal] = useState<CvProposal | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (hasStartedReading.current) return;
    hasStartedReading.current = true;

    const readResume = async () => {
      const result = await readStoredResume(expectedUserId, language);
      if (!result.ok) {
        addToast({ type: "error", message: result.message });
        onFinished();
        return;
      }
      const found = sectionViewsOf(result.proposal, language);
      if (found.length === 0) {
        addToast({ type: "info", message: words.nothingFound });
        onFinished();
        return;
      }
      setChecked(Object.fromEntries(found.map((view) => [view.key, true])));
      setProposal(result.proposal);
    };
    void readResume();
  }, [expectedUserId, addToast, onFinished, language, words]);

  const hasProposal = proposal !== null;
  useEffect(() => {
    if (hasProposal) headingRef.current?.focus();
  }, [hasProposal]);

  if (proposal === null) {
    return (
      <p className="cv-reading-pending" role="status">
        <Spinner size="sm" />
        {words.pending}
      </p>
    );
  }

  const views = sectionViewsOf(proposal, language);
  const nothingChecked = views.every((view) => !checked[view.key]);
  const listsCertifications = views.some((view) => view.key === "certifications");

  const save = async () => {
    if (hasOpenInput()) {
      addToast({ type: "error", message: words.formStillOpen });
      return;
    }
    onImportStarted();
    setSaving(true);
    const sections = pickCheckedSections(proposal, views, checked);
    const result = await ownerFetch(
      expectedUserId,
      "/resume-import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sections),
      },
      fileWords.cvImportFailed,
      language,
    );
    setSaving(false);
    if (!result.ok) {
      onImportFailed();
      addToast({ type: "error", message: result.message });
      return;
    }
    addToast({ type: "success", message: words.imported });
    onImported(sections.bio);
    router.refresh();
    onFinished();
  };

  return (
    <Panel className="cv-reading" role="region" aria-labelledby={headingId}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>
        {words.heading}
      </h3>
      <p className="pf-entry-sub">
        {words.intro}
        {listsCertifications ? ` ${words.keptCertificateFiles}` : null}
      </p>
      {views.map((view) => (
        <CvReadingSection
          key={view.key}
          view={view}
          checked={Boolean(checked[view.key])}
          disabled={saving}
          onChange={(isChecked) => setChecked((current) => ({ ...current, [view.key]: isChecked }))}
        />
      ))}
      <div className="pf-editor-form-actions cv-reading-actions">
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onFinished}>
          {words.dismissButton}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={saving}
          disabled={nothingChecked}
          onClick={save}
          aria-describedby={nothingChecked ? `${headingId}-hint` : undefined}
        >
          {words.saveButton}
        </Button>
      </div>
      {nothingChecked ? (
        <p className="pf-media-hint" id={`${headingId}-hint`}>
          {words.nothingChecked}
        </p>
      ) : null}
    </Panel>
  );
}

function CvReadingSection({
  view,
  checked,
  disabled,
  onChange,
}: {
  view: SectionView;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const listId = useId();
  return (
    <div className="cv-reading-section">
      <CheckboxField
        className="pf-editor-check"
        checked={checked}
        disabled={disabled}
        aria-describedby={listId}
        onChange={(event) => onChange(event.target.checked)}
      >
        {view.label}
      </CheckboxField>
      <ul className="cv-reading-list" id={listId}>
        {view.lines.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
