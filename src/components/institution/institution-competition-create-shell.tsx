"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  FormActionBar,
  FormInput,
  FormLabelText,
  FormTextarea,
  Icon,
  IconButton,
  InfoHint,
  TileHeader,
  usePageTransition,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  DraftStepSubLine,
  UnsavedDraftStepNav,
  type EditSectionLink,
} from "@/components/institution/competition-edit-frame";
import { CompetitionTopicTile } from "@/components/institution/competition-topic-tile";
import { CompetitionImageSection } from "@/components/competitions/competition-image-section";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import {
  CONTACT_SECTION_ID,
  getCompetitionStepHref,
} from "@/components/institution/competition-steps";
import {
  colleagueNameOf,
  readColleagueChange,
} from "@/components/institution/competition-colleague-change";
import {
  CompetitionTopicsEditor,
  saveCompetitionTopics,
} from "@/components/institution/competition-topics-editor";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { ORGANIZER_COMPETITIONS_WORDS } from "@/lib/language/words/organizer-competitions-words";

// A refused guidebook link says what is wrong with it. Any other refusal gets the sentence of
// its code.
const extractErrorMessage = async (response: Response, language: AppLanguage): Promise<string> => {
  const words = wordsIn(ORGANIZER_COMPETITIONS_WORDS, language);
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; details?: { fields?: string[] } };
    };
    const code = payload.error?.code;
    const refusedFields = payload.error?.details?.fields ?? [];
    const refusesGuidebookLink =
      code === "competition_invalid_value" && refusedFields.includes("guidebookUrl");
    if (refusesGuidebookLink) {
      return wordsIn(COMPETITION_EDITOR_WORDS, language).guidebookLinkScheme;
    }
    const refusals: Record<string, string> = words.create.refusals;
    const message = code ? refusals[code] : undefined;
    const sentence = message ?? words.requestFailed;
    return resolveSessionMismatchMessage(code, sentence, language);
  } catch {
    return words.requestFailed;
  }
};

type CreatedCompetition = { id: string; slug: string };

// A draft a colleague changed before this screen's later fields reached it.
type SavedDraft = CreatedCompetition & { wasChangedByColleague?: boolean };

// What this screen holds for the draft, compared with what the draft holds before its page opens.
type StartScreenFields = {
  title: string;
  slug: string;
  description: string;
  guidebookUrl: string;
  topics: string[];
};

// The text fields typed after the draft was made. An emptied slug is left out, because the
// server named the draft's address when none was given.
const changedTextFieldsOf = (
  sent: StartScreenFields,
  now: StartScreenFields,
): Record<string, string> => {
  const changed: Record<string, string> = {};
  if (now.title !== sent.title) changed.title = now.title;
  if (now.description !== sent.description) changed.description = now.description;
  if (now.guidebookUrl !== sent.guidebookUrl) changed.guidebookUrl = now.guidebookUrl;
  if (now.slug !== "" && now.slug !== sent.slug) changed.slug = now.slug;
  return changed;
};

const haveSameTopics = (left: string[], right: string[]): boolean =>
  left.join("\n") === right.join("\n");

// Where the page goes once the draft is saved: on to step 2, or to one card of step 1, which
// needs the saved draft to hold its files or its contacts.
type CreateDestination = "next-step" | "documents" | "contacts";

const BASICS_SECTION_ID = "informasi-utama";
const DOCUMENTS_SECTION_ID = "dokumen-kompetisi";
type CreateWords = (typeof ORGANIZER_COMPETITIONS_WORDS)["id"]["create"];

const stepOneSectionsOf = (words: CreateWords, documentsHeading: string): EditSectionLink[] => [
  { id: BASICS_SECTION_ID, label: words.basicsHeading, isMissing: false },
  { id: DOCUMENTS_SECTION_ID, label: documentsHeading, isMissing: false },
  { id: CONTACT_SECTION_ID, label: words.contactsHeading, isMissing: false },
];

const hrefOfDestination = (
  institutionSlug: string,
  competitionSlug: string,
  destination: CreateDestination,
): string => {
  if (destination === "next-step") {
    return getCompetitionStepHref(institutionSlug, competitionSlug, 2);
  }
  const stepOneHref = getCompetitionStepHref(institutionSlug, competitionSlug, 1);
  return destination === "documents"
    ? `${stepOneHref}&baca=1#${DOCUMENTS_SECTION_ID}`
    : `${stepOneHref}#${CONTACT_SECTION_ID}`;
};

const COMPETITION_API_BASE_PATH = "/api/v1/competitions";
const TITLE_MIN_LENGTH = 5;

// Null when it cannot be read.
const readDraftSlug = async (competitionId: string): Promise<string | null> => {
  try {
    const response = await fetch(
      `${COMPETITION_API_BASE_PATH}/${encodeURIComponent(competitionId)}`,
      { cache: "no-store", credentials: "include" },
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { competition: CreatedCompetition };
    return data.competition.slug;
  } catch {
    return null;
  }
};

export const InstitutionCompetitionCreateShell = ({
  institutionSlug,
  expectedUserId,
}: {
  institutionSlug: string;
  expectedUserId: string;
}) => {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [guidebookUrl, setGuidebookUrl] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [pendingDestination, setPendingDestination] = useState<CreateDestination | null>(null);
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const confirmLeavingUnsavedChanges = useConfirmLeavingUnsavedChanges();
  const router = useRouter();
  const language = useLanguage();
  const competitionsWords = useWords(ORGANIZER_COMPETITIONS_WORDS);
  const words = competitionsWords.create;
  const { notSent } = competitionsWords;
  const editorWords = useWords(COMPETITION_EDITOR_WORDS);
  const documentsHeading = editorWords.sections.documents;
  const sectionWords = useWords(COMPETITION_SECTION_WORDS);
  // The draft once a poster, a card button or Lanjut made it, or is making it. Every later press
  // reuses it, so two presses at once or a failed upload after the creation never make a second.
  const creationRef = useRef<Promise<CreatedCompetition | null> | null>(null);
  const createdRef = useRef<CreatedCompetition | null>(null);
  // What the draft holds from this screen: the fields it was made with, then any sent since.
  const draftFieldsRef = useRef<StartScreenFields | null>(null);
  const backHref = `/institution/${institutionSlug}/competitions`;
  // Nothing is saved on this page until "Lanjut" creates the draft, so anything typed is unsaved.
  const hasUnsavedChanges =
    hasUnsavedFields({ title, slug, description, guidebookUrl }, {}) || topics.length > 0;

  // Resolves to the new draft, or to null when the create failed and its toast is shown.
  const createDraft = async (): Promise<CreatedCompetition | null> => {
    const body: Record<string, unknown> = {
      institutionSlug,
      title: title.trim(),
      topics,
      description,
    };
    if (slug.trim().length > 0) body.slug = slug.trim();
    if (guidebookUrl.trim().length > 0) body.guidebookUrl = guidebookUrl.trim();

    let response: Response;
    try {
      response = await sessionFetch(expectedUserId, COMPETITION_API_BASE_PATH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      addToast({ type: "error", message: notSent });
      return null;
    }

    if (!response.ok) {
      const message = await extractErrorMessage(response, language);
      addToast({ type: "error", message });
      return null;
    }

    const data = (await response.json()) as { competition: CreatedCompetition };
    return data.competition;
  };

  // The server makes a draft only with a Judul and one topic, so a press before both asks for them.
  const ensureDraft = async (): Promise<CreatedCompetition | null> => {
    if (createdRef.current !== null) return createdRef.current;
    if (creationRef.current !== null) return creationRef.current;
    if (title.trim().length < TITLE_MIN_LENGTH || topics.length === 0) {
      addToast({ type: "error", message: words.draftNeeds });
      return null;
    }
    draftFieldsRef.current = startScreenFields();
    creationRef.current = createDraft().then((created) => {
      createdRef.current = created;
      creationRef.current = null;
      return created;
    });
    return creationRef.current;
  };

  const startScreenFields = (): StartScreenFields => ({
    title: title.trim(),
    slug: slug.trim(),
    description,
    guidebookUrl: guidebookUrl.trim(),
    topics,
  });

  // Sends the text fields changed since the draft was made, and returns the draft as stored, or
  // null when the server refused and its toast is shown. A colleague's change is not replaced: the
  // draft comes back marked, under the address it has now.
  const sendChangedTextFields = async (
    draft: CreatedCompetition,
    changed: Record<string, string>,
  ): Promise<SavedDraft | null> => {
    if (Object.keys(changed).length === 0) return draft;
    let response: Response;
    try {
      response = await sessionFetch(
        expectedUserId,
        `${COMPETITION_API_BASE_PATH}/${encodeURIComponent(draft.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          // This screen has read no time, so any edit of a colleague counts as unseen.
          body: JSON.stringify({ ...changed, seenEditedAt: null }),
        },
      );
    } catch {
      addToast({ type: "error", message: notSent });
      return null;
    }
    if (!response.ok) {
      const colleagueChange = await readColleagueChange(response);
      if (colleagueChange !== null) {
        const colleagueName = colleagueNameOf(colleagueChange, language);
        const message = editorWords.changedByOther.draftChanged(colleagueName);
        addToast({ type: "error", message });
        // The change may have moved the draft's address.
        const currentSlug = await readDraftSlug(draft.id);
        return { id: draft.id, slug: currentSlug ?? draft.slug, wasChangedByColleague: true };
      }
      addToast({ type: "error", message: await extractErrorMessage(response, language) });
      return null;
    }
    const data = (await response.json()) as { competition: CreatedCompetition };
    return { id: data.competition.id, slug: data.competition.slug };
  };

  // A draft made by a poster whose upload failed leaves this screen open, so what is typed after
  // it reaches the draft here, before the draft's own page opens.
  const saveChangesToDraft = async (draft: CreatedCompetition): Promise<SavedDraft | null> => {
    const sent = draftFieldsRef.current;
    if (sent === null) return draft;
    const now = startScreenFields();
    const changed = changedTextFieldsOf(sent, now);
    const topicsChanged = !haveSameTopics(sent.topics, now.topics);
    if (Object.keys(changed).length === 0 && !topicsChanged) return draft;
    if (now.title.length < TITLE_MIN_LENGTH || now.topics.length === 0) {
      addToast({ type: "error", message: words.draftNeeds });
      return null;
    }
    const saved = await sendChangedTextFields(draft, changed);
    if (saved === null || saved.wasChangedByColleague) return saved;
    if (topicsChanged) {
      const result = await saveCompetitionTopics(expectedUserId, draft.id, now.topics, language);
      if (!result.ok) {
        addToast({ type: "error", message: result.errorMessage });
        return null;
      }
    }
    draftFieldsRef.current = now;
    createdRef.current = saved;
    return saved;
  };

  // Institution-side competition pages are slug-keyed, so the draft is opened by its slug. Lanjut
  // opens step 2, and the button of a card opens step 1 at that card.
  const createAndOpen = async (destination: CreateDestination): Promise<boolean> => {
    setPendingDestination(destination);
    const created = await ensureDraft();
    const saved = created === null ? null : await saveChangesToDraft(created);
    if (!saved) {
      setPendingDestination(null);
      return false;
    }
    const href = saved.wasChangedByColleague
      ? getCompetitionStepHref(institutionSlug, saved.slug, 1)
      : hrefOfDestination(institutionSlug, saved.slug, destination);
    router.replace(href);
    return true;
  };

  const onCreate = (destination: CreateDestination) => {
    void runAndNavigate(() => createAndOpen(destination), { message: words.creating });
  };

  // The first poster saves the draft, and once it is stored the page goes on as the draft's own
  // Langkah 1, the same screen with the reader open over the poster. A press that already opens the
  // draft stands, so a poster stored after it changes nothing.
  const openReaderOverPoster = () => {
    if (createdRef.current === null || pendingDestination !== null) return;
    onCreate("documents");
  };
  // An upload keeps the callback of the render its file was picked in. It goes through this ref so
  // that it sees what was typed and pressed while the file uploaded.
  const openReaderOverPosterRef = useRef(openReaderOverPoster);
  useLayoutEffect(() => {
    openReaderOverPosterRef.current = openReaderOverPoster;
  });

  const goBackToList = () => router.push(backHref);

  const onBack = () => {
    if (!hasUnsavedChanges) {
      goBackToList();
      return;
    }
    confirmLeavingUnsavedChanges(goBackToList);
  };

  const isCreating = pendingDestination !== null;

  return (
    <main className="page-shell app-page competition-form-page" data-layout="steps">
      <TileHeader
        tile={<CompetitionTopicTile topic={topics[0] ?? null} />}
        title={words.title}
        subLine={<DraftStepSubLine step={1} hasRequiredFields />}
      />
      <div className="competition-edit-layout">
        <UnsavedDraftStepNav sections={stepOneSectionsOf(words, documentsHeading)} />
        <div className="competition-edit-content" data-sections="bare">
          <section className="ui-page-section" id={BASICS_SECTION_ID}>
            <div className="ui-page-section-heading">
              <h2>{words.basicsHeading}</h2>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onCreate("next-step");
              }}
              className="stack-md"
            >
              <label className="form-field">
                <FormLabelText required>{words.titleLabel}</FormLabelText>
                <FormInput
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  minLength={5}
                  maxLength={200}
                />
                <span className="form-help">{words.titleHelp}</span>
              </label>

              <label className="form-field">
                <FormLabelText optional>{words.descriptionLabel}</FormLabelText>
                <FormTextarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  maxLength={10000}
                />
              </label>

              <label className="form-field">
                <FormLabelText optional>{words.slugLabel}</FormLabelText>
                <FormInput type="text" value={slug} onChange={(e) => setSlug(e.target.value)} />
                <span className="form-help">{words.slugHelp}</span>
              </label>

              <div className="form-field">
                <span className="form-label-row">
                  <label className="form-label" htmlFor="competition-guidebook">
                    {words.guidebookLabel}
                  </label>
                  <InfoHint text={editorWords.guidebookLinkHint} />
                </span>
                {/* Text and not url, so a link without a scheme reaches the server and its sentence shows. */}
                <FormInput
                  id="competition-guidebook"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={guidebookUrl}
                  onChange={(e) => setGuidebookUrl(e.target.value)}
                />
              </div>
            </form>

            {/* Outside the form: Enter in the topic search must not submit the draft. */}
            <CompetitionTopicsEditor value={topics} onChange={setTopics} />
          </section>

          {/* The poster uploads here: its first image saves the draft. The guidebook and the
              contacts belong to a saved draft, so their button saves it and opens that card. */}
          <section
            className="ui-page-section"
            id={DOCUMENTS_SECTION_ID}
            aria-labelledby="create-documents-heading"
          >
            <div className="ui-page-section-heading">
              <span className="form-label-row">
                <h2 className="section-title" id="create-documents-heading">
                  {documentsHeading}
                </h2>
                <InfoHint text={sectionWords.documentsPart.helpLine} />
              </span>
            </div>
            <CompetitionImageSection
              competitionId={null}
              createCompetitionId={async () => (await ensureDraft())?.id ?? null}
              apiBasePath={COMPETITION_API_BASE_PATH}
              heading={editorWords.poster.heading}
              helpText={editorWords.poster.help}
              initialImages={[]}
              expectedUserId={expectedUserId}
              embedded
              onImagesAdded={() => openReaderOverPosterRef.current()}
            />
            <div className="cluster">
              <Button
                type="button"
                variant="outline"
                onClick={() => onCreate("documents")}
                loading={pendingDestination === "documents"}
                disabled={isCreating && pendingDestination !== "documents"}
                leadingIcon={<Icon name="upload" />}
                aria-label={words.uploadName}
              >
                {words.uploadButton}
              </Button>
            </div>
          </section>

          <section
            className="ui-page-section"
            id={CONTACT_SECTION_ID}
            aria-labelledby="create-contacts-heading"
          >
            <div className="ui-page-section-heading">
              <span className="form-label-row">
                <h2 className="section-title" id="create-contacts-heading">
                  {words.contactsHeading}
                </h2>
                <InfoHint text={sectionWords.contacts.hint} />
              </span>
              <IconButton
                type="button"
                variant="outline"
                icon="plus"
                label={words.fillContactsName}
                onClick={() => onCreate("contacts")}
                loading={pendingDestination === "contacts"}
                disabled={isCreating && pendingDestination !== "contacts"}
              />
            </div>
          </section>
        </div>
      </div>

      <FormActionBar variant="page">
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label={words.backName}
          onClick={onBack}
        />
        <div className="form-action-bar-end">
          <Button
            type="button"
            onClick={() => onCreate("next-step")}
            loading={pendingDestination === "next-step"}
            disabled={isCreating && pendingDestination !== "next-step"}
          >
            {words.continueButton}
            <Icon name="arrow-right" size="sm" />
          </Button>
        </div>
      </FormActionBar>
    </main>
  );
};
