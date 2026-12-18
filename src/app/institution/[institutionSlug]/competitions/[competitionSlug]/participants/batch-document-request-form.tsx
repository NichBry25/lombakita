"use client";

import { FormEvent, KeyboardEvent, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  CheckboxField,
  Feedback,
  FilterDropdown,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  Icon,
  InfoHint,
  Pagination,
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

// One participant or one team (DEC-0347): `registrationId` is the row shown for it, and
// `registrationIds` every eligible row it stands for, which a request is sent to.
export type BatchTarget = {
  registrationId: string;
  registrationIds: string[];
  label: string;
  isTeam: boolean;
  // Its newest request is still requested, submitted or rejected.
  unmet: boolean;
};

type DocumentFilter = "all" | "unmet";

// DEC-0347: the panel's list is 20 to a page.
const TARGETS_PER_PAGE = 20;

const matchesSearch = (target: BatchTarget, query: string): boolean =>
  query === "" || target.label.toLocaleLowerCase("id").includes(query.toLocaleLowerCase("id"));

const matchesDocumentFilter = (target: BatchTarget, filter: DocumentFilter): boolean =>
  filter === "all" || target.unmet;

// The registrations a selection sends to: every row behind each picked target.
export const registrationIdsOf = (targets: BatchTarget[], picked: Set<string>): string[] =>
  targets
    .filter((target) => picked.has(target.registrationId))
    .flatMap((target) => target.registrationIds);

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
 * Two selection scopes, because the list pages and the ask usually does not: "Pilih halaman ini"
 * covers the participants on the page shown, while "Pilih semua peserta" reaches the whole
 * competition. `targets` is read server-side with the same eligibility the batch enforces, a team
 * once, and the selection survives searching, filtering and paging. A participant who already
 * holds an open request with the same title is skipped and counted in the result.
 */
export function BatchDocumentRequestForm({
  institutionSlug,
  competitionId,
  targets,
  maxBatchSize,
  askingPausedUntilStart,
}: {
  institutionSlug: string;
  competitionId: string;
  targets: BatchTarget[];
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
  const [searchText, setSearchText] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [documentFilter, setDocumentFilter] = useState<DocumentFilter>("all");
  const [page, setPage] = useState(1);

  const hasTeamTargets = targets.some((target) => target.isTeam);
  const shownTargets = targets.filter(
    (target) =>
      matchesSearch(target, appliedSearch) && matchesDocumentFilter(target, documentFilter),
  );
  const totalPages = Math.max(1, Math.ceil(shownTargets.length / TARGETS_PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * TARGETS_PER_PAGE;
  const selectable = shownTargets.slice(firstIndex, firstIndex + TARGETS_PER_PAGE);

  const selectedOnPageCount = selectable.filter((target) =>
    selected.has(target.registrationId),
  ).length;

  const applySearch = () => {
    setAppliedSearch(searchText.trim());
    setPage(1);
  };

  // Enter searches the list. The panel is one form, so Enter must not send the request.
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    applySearch();
  };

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
    const picked = new Set<string>();
    let registrationCount = 0;
    for (const target of targets) {
      if (registrationCount + target.registrationIds.length > maxBatchSize) break;
      picked.add(target.registrationId);
      registrationCount += target.registrationIds.length;
    }
    if (picked.size < targets.length) {
      addToast({
        type: "info",
        message: `${picked.size} peserta pertama dipilih dari ${targets.length}. Kirim batch ini, lalu ulangi untuk sisanya.`,
      });
    }
    setSelected(picked);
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
            registrationIds: registrationIdsOf(targets, selected),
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
              <Button type="button" variant="link" size="sm" onClick={selectAllEligible}>
                Pilih semua peserta ({targets.length})
              </Button>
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
            {selected.size > selectedOnPageCount ? (
              <p className="form-help">
                {selected.size} peserta dipilih, termasuk peserta di halaman lain.
              </p>
            ) : null}
            <div className="document-request-people-tools">
              <div className="listing-search document-request-search" role="search">
                <Icon name="search" />
                <input
                  id="batch-search"
                  type="search"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  onKeyDown={onSearchKeyDown}
                  placeholder="Cari nama peserta atau tim…"
                  aria-label="Cari peserta untuk diminta dokumen"
                />
                <Button type="button" variant="primary" size="sm" onClick={applySearch}>
                  Cari
                </Button>
              </div>
              <FilterDropdown
                label="Dokumen"
                value={documentFilter}
                onChange={(value) => {
                  setDocumentFilter(value as DocumentFilter);
                  setPage(1);
                }}
                options={[
                  { value: "all", label: "Semua" },
                  { value: "unmet", label: "Belum memenuhi" },
                ]}
              />
            </div>
            {selectable.length === 0 ? (
              <p className="muted-copy document-request-people-none">
                Tidak ada peserta yang cocok.
              </p>
            ) : null}
            <ul className="document-request-people-list">
              {selectable.map((target) => (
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
            {totalPages > 1 ? (
              <Pagination
                page={currentPage}
                totalPages={totalPages}
                label="Halaman peserta untuk diminta dokumen"
                onPageChange={setPage}
              />
            ) : null}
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
              <span className="form-label-row">
                <FormLabel htmlFor="batch-due" required>
                  Tenggat
                </FormLabel>
                <InfoHint text="Tenggat yang lewat tanpa unggahan ditandai sebagai tidak dipenuhi. Tidak ada tindakan otomatis." />
              </span>
              <FormInput
                id="batch-due"
                type="datetime-local"
                value={dueAt}
                onChange={(event) => setDueAt(event.target.value)}
                required
              />
            </div>

            {hasTeamTargets ? (
              <div className="form-field">
                <FormLabel htmlFor="batch-team-scope">Untuk peserta tim, diminta dari</FormLabel>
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
