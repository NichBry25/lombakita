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
  SelectField,
} from "@/components/ui";
import { TablePaging, usePagedRows } from "@/components/dashboard/table-parts";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { ORGANIZER_DOCUMENT_WORDS } from "@/lib/language/words/organizer-document-words";
import { resolveDocumentRequestErrorMessage } from "@/lib/registration-documents/document-request-error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";
import type { DocumentScope } from "@/lib/competitions/document-scope-labels";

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

// DEC-0347: the panel's list is 20 to a page until the reader picks another number.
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
  expectedUserId,
  institutionSlug,
  competitionId,
  targets,
  maxBatchSize,
  askingPausedUntilStart,
}: {
  expectedUserId: string;
  institutionSlug: string;
  competitionId: string;
  targets: BatchTarget[];
  maxBatchSize: number;
  askingPausedUntilStart: boolean;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(ORGANIZER_DOCUMENT_WORDS);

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

  const hasTeamTargets = targets.some((target) => target.isTeam);
  const namedTargets = targets.map((target) => ({
    ...target,
    label: shownStoredText(target.label, language),
  }));
  const shownTargets = namedTargets.filter(
    (target) =>
      matchesSearch(target, appliedSearch) && matchesDocumentFilter(target, documentFilter),
  );
  const {
    pageRows: selectable,
    pagingProps,
    returnToFirstPage,
  } = usePagedRows(shownTargets, TARGETS_PER_PAGE);

  const selectedOnPageCount = selectable.filter((target) =>
    selected.has(target.registrationId),
  ).length;

  const applySearch = () => {
    setAppliedSearch(searchText.trim());
    returnToFirstPage();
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
        message: words.batch.firstSelected(picked.size, targets.length),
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
      addToast({ type: "error", message: words.batch.nobodySelected });
      return;
    }
    if (title.trim().length === 0) {
      addToast({ type: "error", message: words.titleMissing });
      return;
    }

    setBusy(true);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/document-requests`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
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
            words.sendFailed,
            language,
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
            ? words.batch.sentAndSkipped(outcome.created.length, outcome.skipped.length)
            : words.batch.sent(outcome.created.length),
      });

      setSelected(new Set());
      setTitle("");
      setInstructions("");
      setDueAt(defaultDeadlineValue());
      setExpanded(false);
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.sendConnectionFailed });
    } finally {
      setBusy(false);
    }
  };

  if (targets.length === 0) return null;

  if (askingPausedUntilStart) {
    return (
      <section className="page-card" aria-label={words.batch.sectionName}>
        <div className="page-card-head">
          <h2>{words.askHeading}</h2>
        </div>
        <Feedback tone="info">{words.askingPaused}</Feedback>
      </section>
    );
  }

  return (
    <section className="page-card" aria-label={words.batch.sectionName}>
      <div className="page-card-head">
        <h2>{words.askHeading}</h2>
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
            {expanded ? words.batch.close : words.batch.open}
            <Icon name="chevron-down" size="sm" aria-hidden="true" />
          </Button>
        </span>
      </div>
      <p className="muted-copy">{words.batch.intro}</p>

      {expanded ? (
        <form id="batch-document-request" className="document-request-form" onSubmit={submit}>
          <fieldset className="form-field document-request-people">
            <FormLabelText as="legend" required>
              {words.batch.peopleLabel(selected.size)}
            </FormLabelText>
            <div className="document-request-select-links">
              <Button type="button" variant="link" size="sm" onClick={selectAllEligible}>
                {words.batch.selectAll(targets.length)}
              </Button>
              {selectable.length > 0 ? (
                <Button type="button" variant="link" size="sm" onClick={selectPage}>
                  {words.batch.selectPage(selectable.length)}
                </Button>
              ) : null}
              {selected.size > 0 ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setSelected(new Set())}
                >
                  {words.batch.clearSelection}
                </Button>
              ) : null}
            </div>
            {selected.size > selectedOnPageCount ? (
              <p className="form-help">{words.batch.selectedAcrossPages(selected.size)}</p>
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
                  placeholder={words.batch.searchPlaceholder}
                  aria-label={words.batch.searchName}
                />
                <Button type="button" variant="primary" size="sm" onClick={applySearch}>
                  {words.batch.searchButton}
                </Button>
              </div>
              <FilterDropdown
                label={words.batch.documentsFilterName}
                value={documentFilter}
                onChange={(value) => {
                  setDocumentFilter(value as DocumentFilter);
                  returnToFirstPage();
                }}
                options={[
                  { value: "all", label: words.batch.allFilter },
                  { value: "unmet", label: words.batch.unmetFilter },
                ]}
              />
            </div>
            {selectable.length === 0 ? (
              <p className="muted-copy document-request-people-none">{words.batch.noMatch}</p>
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
            <TablePaging label={words.batch.pagingName} {...pagingProps} />
          </fieldset>

          <div className="document-request-fields">
            <div className="form-field">
              <FormLabel htmlFor="batch-title" required>
                {words.titleLabel}
              </FormLabel>
              <FormInput
                id="batch-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                required
                placeholder={words.titlePlaceholder}
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="batch-instructions" optional>
                {words.instructionsLabel}
              </FormLabel>
              <FormTextarea
                id="batch-instructions"
                rows={3}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                maxLength={2000}
                placeholder={words.instructionsPlaceholder}
              />
            </div>

            <div className="form-field">
              <span className="form-label-row">
                <FormLabel htmlFor="batch-due" required>
                  {words.deadlineLabel}
                </FormLabel>
                <InfoHint text={words.deadlineHint} />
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
                <FormLabel htmlFor="batch-team-scope">{words.batch.teamScopeLabel}</FormLabel>
                <SelectField
                  id="batch-team-scope"
                  label={words.batch.teamScopeLabel}
                  value={teamScope}
                  options={[
                    { value: "each_member", label: words.teamScopes.each_member },
                    { value: "once_per_team", label: words.teamScopes.once_per_team },
                  ]}
                  onChange={(value) => setTeamScope(value as TeamScope)}
                />
              </div>
            ) : null}
          </div>

          <div className="document-request-footer">
            <Button type="submit" loading={busy}>
              {words.askButton}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
