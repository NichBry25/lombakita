"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, CheckboxField, Panel, Spinner } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import type { CvProposal } from "@/server/user-profile/cv-reader-core";
import { PLATFORM_LABELS } from "./profile-collections-editor";
import { CV_IMPORT_FALLBACK, ownerFetch, readStoredResume } from "./profile-file-upload";

type SectionKey = keyof CvProposal;

type SectionView = { key: SectionKey; label: string; lines: string[] };

const NOTHING_FOUND_MESSAGE = "CV ini tidak bisa dibaca otomatis. Isi profil secara manual.";
const IMPORTED_MESSAGE = "Profil diperbarui dari CV.";
const KEPT_CERTIFICATE_FILES_SENTENCE = "Sertifikasi yang sudah memiliki berkas tetap disimpan.";

const joinParts = (...parts: Array<string | null>): string =>
  parts.filter((part): part is string => Boolean(part)).join(" · ");

const sectionViewsOf = (proposal: CvProposal): SectionView[] => {
  const views: SectionView[] = [];
  if (proposal.bio) {
    views.push({ key: "bio", label: "Ringkasan diri", lines: [proposal.bio] });
  }
  if (proposal.experiences) {
    views.push({
      key: "experiences",
      label: `Pengalaman (${proposal.experiences.length})`,
      lines: proposal.experiences.map((item) => joinParts(item.title, item.organizationName)),
    });
  }
  if (proposal.educations) {
    views.push({
      key: "educations",
      label: `Pendidikan (${proposal.educations.length})`,
      lines: proposal.educations.map((item) => joinParts(item.school, item.degree)),
    });
  }
  if (proposal.skills) {
    views.push({
      key: "skills",
      label: `Keahlian (${proposal.skills.length})`,
      lines: [proposal.skills.map((item) => item.name).join(", ")],
    });
  }
  if (proposal.certifications) {
    views.push({
      key: "certifications",
      label: `Sertifikasi (${proposal.certifications.length})`,
      lines: proposal.certifications.map((item) => joinParts(item.name, item.issuer)),
    });
  }
  if (proposal.socialLinks) {
    views.push({
      key: "socialLinks",
      label: `Tautan (${proposal.socialLinks.length})`,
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
};

// Reads the resume just uploaded and, when the server finds profile sections in it, shows them
// for the candidate to keep or leave out. Nothing is saved until Simpan is pressed.
export function CvReadingPanel({ expectedUserId, onImported, onFinished }: Props) {
  const router = useRouter();
  const { addToast } = useToast();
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
      const result = await readStoredResume(expectedUserId);
      if (!result.ok) {
        addToast({ type: "error", message: result.message });
        onFinished();
        return;
      }
      const found = sectionViewsOf(result.proposal);
      if (found.length === 0) {
        addToast({ type: "info", message: NOTHING_FOUND_MESSAGE });
        onFinished();
        return;
      }
      setChecked(Object.fromEntries(found.map((view) => [view.key, true])));
      setProposal(result.proposal);
    };
    void readResume();
  }, [expectedUserId, addToast, onFinished]);

  const hasProposal = proposal !== null;
  useEffect(() => {
    if (hasProposal) headingRef.current?.focus();
  }, [hasProposal]);

  if (proposal === null) {
    return (
      <p className="cv-reading-pending" role="status">
        <Spinner size="sm" />
        Membaca CV...
      </p>
    );
  }

  const views = sectionViewsOf(proposal);
  const nothingChecked = views.every((view) => !checked[view.key]);
  const listsCertifications = views.some((view) => view.key === "certifications");

  const save = async () => {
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
      CV_IMPORT_FALLBACK,
    );
    setSaving(false);
    if (!result.ok) {
      addToast({ type: "error", message: result.message });
      return;
    }
    addToast({ type: "success", message: IMPORTED_MESSAGE });
    onImported(sections.bio);
    router.refresh();
    onFinished();
  };

  return (
    <Panel className="cv-reading" role="region" aria-labelledby={headingId}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>
        CV
      </h3>
      <p className="pf-entry-sub">
        Bagian di bawah ini akan menggantikan isi profil Anda. Hapus centang pada bagian yang tidak
        ingin diganti.{listsCertifications ? ` ${KEPT_CERTIFICATE_FILES_SENTENCE}` : null}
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
          Abaikan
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
          Simpan
        </Button>
      </div>
      {nothingChecked ? (
        <p className="pf-media-hint" id={`${headingId}-hint`}>
          Centang setidaknya satu bagian untuk menyimpan.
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
