"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  CheckboxField,
  Feedback,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  Icon,
  SelectField,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  DOCUMENT_ASKING_PAUSED_NOTICE,
  resolveDocumentRequestErrorMessage,
} from "@/lib/registration-documents/document-request-error-copy";
import {
  DOCUMENT_SCOPE_OPTIONS,
  type DocumentScope,
} from "@/lib/competitions/document-scope-labels";

export type BatchTarget = {
  registrationId: string;
  label: string;
  isTeam: boolean;
};

type TeamScope = DocumentScope;

const TEAM_SCOPE_OPTIONS = DOCUMENT_SCOPE_OPTIONS;

const defaultDeadlineValue = (): string => {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
};

/**
 * Asks several participants for the same document in one go.
 *
 * The realistic ask is "the ninety-six who advanced", not one person at a time, so this exists to
 * keep the organizer's effort proportional to their interest rather than to the size of the
 * registration list.
 *
 * Two selection scopes, because the table paginates and the ask usually does not: the checkboxes
 * cover the participants on screen, while "select all" reaches the whole competition —
 * `allEligibleIds` is computed server-side with the same predicate the batch enforces, so
 * selecting everyone can never produce requests that are silently skipped. A participant who
 * already holds an open request with the same title is skipped and counted in the result.
 */
export function BatchDocumentRequestForm({
  institutionSlug,
  competitionId,
  targets,
  allEligibleIds,
  maxBatchSize,
  askingPausedUntilStart,
}: {
  institutionSlug: string;
  competitionId: string;
  targets: BatchTarget[];
  allEligibleIds: string[];
  maxBatchSize: number;
  askingPausedUntilStart: boolean;
}) {
  const router = useRouter();
  const { addToast } = useToast();

  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueAt, setDueAt] = useState(defaultDeadlineValue);
  const [busy, setBusy] = useState(false);
  const [teamScope, setTeamScope] = useState<TeamScope>("each_member");

  const selectable = targets;
  const hasTeamTargets = targets.some((target) => target.isTeam);

  const toggle = (registrationId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(registrationId)) next.delete(registrationId);
      else next.add(registrationId);
      return next;
    });
  };

  // Selects every eligible participant in the competition, not just the current page. Truncated at
  // the server's batch cap rather than refused, so a very large competition is done in a few
  // passes instead of not at all — the message says so rather than silently dropping people.
  const selectAllEligible = () => {
    if (allEligibleIds.length > maxBatchSize) {
      addToast({
        type: "info",
        message: `${maxBatchSize} peserta pertama dipilih dari ${allEligibleIds.length}. Kirim batch ini, lalu ulangi untuk sisanya.`,
      });
    }
    setSelected(new Set(allEligibleIds.slice(0, maxBatchSize)));
  };

  const selectPage = () => {
    setSelected((current) => {
      const pageIds = selectable.map((target) => target.registrationId);
      const allOnPageSelected = pageIds.every((id) => current.has(id));
      const next = new Set(current);
      for (const id of pageIds) {
        if (allOnPageSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    if (selected.size === 0) {
      addToast({ type: "error", message: "Pilih setidaknya satu peserta." });
      return;
    }
    if (title.trim().length === 0) {
      addToast({ type: "error", message: "Isi nama dokumen yang diminta." });
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(
        `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/document-requests`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            registrationIds: [...selected],
            title: title.trim(),
            instructions: instructions.trim() || null,
            dueAt: new Date(dueAt).toISOString(),
            ...(hasTeamTargets ? { teamScope } : {}),
          }),
        },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        addToast({
          type: "error",
          message: resolveDocumentRequestErrorMessage(
            payload?.error?.code,
            "Gagal mengirim permintaan. Coba lagi.",
          ),
        });
        return;
      }

      const outcome = (await response.json()) as {
        created: unknown[];
        skipped: unknown[];
      };

      addToast({
        type: "success",
        message:
          outcome.skipped.length > 0
            ? `${outcome.created.length} permintaan terkirim, ${outcome.skipped.length} dilewati.`
            : `${outcome.created.length} permintaan terkirim.`,
      });

      setSelected(new Set());
      setTitle("");
      setInstructions("");
      setDueAt(defaultDeadlineValue());
      setExpanded(false);
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal mengirim permintaan karena gangguan koneksi." });
    } finally {
      setBusy(false);
    }
  };

  if (targets.length === 0) return null;

  if (askingPausedUntilStart) {
    return (
      <section className="page-card" aria-label="Minta dokumen dari beberapa peserta">
        <div className="page-card-head">
          <h2>Minta dokumen</h2>
        </div>
        <Feedback tone="info">{DOCUMENT_ASKING_PAUSED_NOTICE}</Feedback>
      </section>
    );
  }

  return (
    <section className="page-card" aria-label="Minta dokumen dari beberapa peserta">
      <div className="page-card-head">
        <h2>Minta dokumen</h2>
        <span className="page-card-head-action">
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
            aria-controls="batch-document-request"
            className="fold-toggle"
          >
            {expanded ? "Tutup" : "Buka"}
            <Icon name="chevron-down" size="sm" aria-hidden="true" />
          </Button>
        </span>
      </div>
      <p className="muted-copy">
        Minta bukti kelayakan dari peserta yang Anda pilih. Permintaan tidak menghentikan
        pendaftaran atau karya mereka.
      </p>

      {expanded ? (
        <form id="batch-document-request" className="document-request-form" onSubmit={submit}>
          <fieldset className="form-field document-request-people">
            <FormLabelText as="legend" required>
              Peserta ({selected.size} dipilih)
            </FormLabelText>
            <div className="document-request-select-links">
              {allEligibleIds.length > 0 ? (
                <Button type="button" variant="link" size="sm" onClick={selectAllEligible}>
                  Pilih semua peserta ({allEligibleIds.length})
                </Button>
              ) : null}
              {selectable.length > 0 ? (
                <Button type="button" variant="link" size="sm" onClick={selectPage}>
                  Pilih halaman ini ({selectable.length})
                </Button>
              ) : null}
              {selected.size > 0 ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setSelected(new Set())}
                >
                  Kosongkan pilihan
                </Button>
              ) : null}
            </div>
            {selected.size > selectable.length ? (
              <p className="form-help">
                {selected.size} peserta dipilih, termasuk peserta di halaman lain.
              </p>
            ) : null}
            <ul className="document-request-people-list">
              {targets.map((target) => (
                <li key={target.registrationId}>
                  <CheckboxField
                    id={`batch-${target.registrationId}`}
                    checked={selected.has(target.registrationId)}
                    onChange={() => toggle(target.registrationId)}
                  >
                    {target.label}
                  </CheckboxField>
                </li>
              ))}
            </ul>
          </fieldset>

          <div className="document-request-fields">
            <div className="form-field">
              <FormLabel htmlFor="batch-title" required>
                Dokumen yang diminta
              </FormLabel>
              <FormInput
                id="batch-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                required
                placeholder="Kartu pelajar"
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="batch-instructions" optional>
                Petunjuk
              </FormLabel>
              <FormTextarea
                id="batch-instructions"
                rows={3}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                maxLength={2000}
                placeholder="Pastikan nama dan nama sekolah terbaca jelas."
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="batch-due" required>
                Tenggat
              </FormLabel>
              <FormInput
                id="batch-due"
                type="datetime-local"
                value={dueAt}
                onChange={(event) => setDueAt(event.target.value)}
                required
              />
              <p className="form-help">
                Tenggat yang lewat tanpa unggahan ditandai sebagai tidak dipenuhi. Tidak ada
                tindakan otomatis.
              </p>
            </div>

            {hasTeamTargets ? (
              <div className="form-field">
                <SelectField
                  id="batch-team-scope"
                  label="Untuk peserta tim, diminta dari"
                  value={teamScope}
                  options={TEAM_SCOPE_OPTIONS}
                  onChange={(value) => setTeamScope(value as TeamScope)}
                />
              </div>
            ) : null}
          </div>

          <div className="document-request-footer">
            <Button type="submit" loading={busy}>
              Minta
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
