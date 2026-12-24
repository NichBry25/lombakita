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
import { COMPETITION_CONTACTS_HINT } from "@/components/institution/competition-contacts-editor";
import {
  CompetitionTopicTile,
  DraftStepSubLine,
  UnsavedDraftStepNav,
  type EditSectionLink,
} from "@/components/institution/competition-edit-frame";
import { CompetitionImageSection } from "@/components/competitions/competition-image-section";
import {
  DOKUMEN_LOMBA_HEADING,
  DOKUMEN_LOMBA_HELP_LINE,
  HOSTED_POSTER_HEADING,
  HOSTED_POSTER_HELP_TEXT,
} from "@/components/institution/dokumen-lomba-texts";
import {
  GUIDEBOOK_LINK_HINT,
  GUIDEBOOK_LINK_SCHEME_MESSAGE,
} from "@/components/institution/hosted-reading-panel";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import { getCompetitionStepHref } from "@/components/institution/competition-steps";
import {
  CompetitionTopicsEditor,
  saveCompetitionTopics,
} from "@/components/institution/competition-topics-editor";
import { sessionFetch } from "@/lib/session/session-fetch";

const COMPETITION_CREATE_ERROR_MESSAGES: Record<string, string> = {
  recruiter_role_not_verified:
    "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat lomba.",
  recruiter_tier_insufficient: "Selesaikan verifikasi penyelenggara untuk dapat membuat lomba.",
  competition_invalid_value: "Periksa judul, slug, dan topik lalu coba lagi.",
  competition_topics_invalid: "Pilih minimal satu topik.",
  competition_topics_invalid_value: "Pilih topik dari daftar yang tersedia.",
  competition_topics_duplicate: "Satu topik hanya dapat dipilih sekali.",
  competition_topics_too_many: "Maksimal 5 topik.",
  competition_slug_taken: "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
  institution_suspended: "Institusi ini sedang ditangguhkan oleh tim Lombakita.",
};

// A refused guidebook link says what is wrong with it. Any other refusal gets the sentence of
// its code.
const extractErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; details?: { fields?: string[] } };
    };
    const code = payload.error?.code;
    const refusedFields = payload.error?.details?.fields ?? [];
    const refusesGuidebookLink =
      code === "competition_invalid_value" && refusedFields.includes("guidebookUrl");
    if (refusesGuidebookLink) return GUIDEBOOK_LINK_SCHEME_MESSAGE;
    const message = code ? COMPETITION_CREATE_ERROR_MESSAGES[code] : undefined;
    return message ?? "Permintaan gagal diproses.";
  } catch {
    return "Permintaan gagal diproses.";
  }
};

type CreatedCompetition = { id: string; slug: string };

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
const CONTACTS_SECTION_ID = "kontak-peserta";
const CONTACTS_HEADING = "Kontak panitia";

const STEP_ONE_SECTIONS: EditSectionLink[] = [
  { id: BASICS_SECTION_ID, label: "Informasi utama", isMissing: false },
  { id: DOCUMENTS_SECTION_ID, label: DOKUMEN_LOMBA_HEADING, isMissing: false },
  { id: CONTACTS_SECTION_ID, label: CONTACTS_HEADING, isMissing: false },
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
    : `${stepOneHref}#${CONTACTS_SECTION_ID}`;
};

const COMPETITION_API_BASE_PATH = "/api/v1/competitions";
const TITLE_MIN_LENGTH = 5;
const DRAFT_NEEDS_MESSAGE = "Isi Judul dan pilih minimal satu topik terlebih dahulu.";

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
      response = await fetch("/api/v1/competitions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
    } catch {
      addToast({ type: "error", message: "Gagal mengirim permintaan karena gangguan koneksi." });
      return null;
    }

    if (!response.ok) {
      const message = await extractErrorMessage(response);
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
      addToast({ type: "error", message: DRAFT_NEEDS_MESSAGE });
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
  // null when the server refused and its toast is shown.
  const sendChangedTextFields = async (
    draft: CreatedCompetition,
    changed: Record<string, string>,
  ): Promise<CreatedCompetition | null> => {
    if (Object.keys(changed).length === 0) return draft;
    let response: Response;
    try {
      response = await sessionFetch(
        expectedUserId,
        `${COMPETITION_API_BASE_PATH}/${encodeURIComponent(draft.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(changed),
        },
      );
    } catch {
      addToast({ type: "error", message: "Gagal mengirim permintaan karena gangguan koneksi." });
      return null;
    }
    if (!response.ok) {
      addToast({ type: "error", message: await extractErrorMessage(response) });
      return null;
    }
    const data = (await response.json()) as { competition: CreatedCompetition };
    return { id: data.competition.id, slug: data.competition.slug };
  };

  // A draft made by a poster whose upload failed leaves this screen open, so what is typed after
  // it reaches the draft here, before the draft's own page opens.
  const saveChangesToDraft = async (
    draft: CreatedCompetition,
  ): Promise<CreatedCompetition | null> => {
    const sent = draftFieldsRef.current;
    if (sent === null) return draft;
    const now = startScreenFields();
    const changed = changedTextFieldsOf(sent, now);
    const topicsChanged = !haveSameTopics(sent.topics, now.topics);
    if (Object.keys(changed).length === 0 && !topicsChanged) return draft;
    if (now.title.length < TITLE_MIN_LENGTH || now.topics.length === 0) {
      addToast({ type: "error", message: DRAFT_NEEDS_MESSAGE });
      return null;
    }
    const saved = await sendChangedTextFields(draft, changed);
    if (saved === null) return null;
    if (topicsChanged) {
      const result = await saveCompetitionTopics(expectedUserId, draft.id, now.topics);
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
    router.replace(hrefOfDestination(institutionSlug, saved.slug, destination));
    return true;
  };

  const onCreate = (destination: CreateDestination) => {
    void runAndNavigate(() => createAndOpen(destination), { message: "Membuat lomba…" });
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
        title="Buat lomba"
        subLine={<DraftStepSubLine step={1} hasRequiredFields />}
      />
      <div className="competition-edit-layout">
        <UnsavedDraftStepNav sections={STEP_ONE_SECTIONS} />
        <div className="competition-edit-content" data-sections="bare">
          <section className="ui-page-section" id={BASICS_SECTION_ID}>
            <div className="ui-page-section-heading">
              <h2>Informasi utama</h2>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onCreate("next-step");
              }}
              className="stack-md"
            >
              <label className="form-field">
                <FormLabelText required>Judul</FormLabelText>
                <FormInput
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  minLength={5}
                  maxLength={200}
                />
                <span className="form-help">5 sampai 200 karakter.</span>
              </label>

              <label className="form-field">
                <FormLabelText optional>Deskripsi</FormLabelText>
                <FormTextarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  maxLength={10000}
                />
              </label>

              <label className="form-field">
                <FormLabelText optional>Slug</FormLabelText>
                <FormInput type="text" value={slug} onChange={(e) => setSlug(e.target.value)} />
                <span className="form-help">Gunakan huruf kecil, angka, dan tanda hubung.</span>
              </label>

              <div className="form-field">
                <span className="form-label-row">
                  <label className="form-label" htmlFor="competition-guidebook">
                    Tautan buku panduan
                  </label>
                  <InfoHint text={GUIDEBOOK_LINK_HINT} />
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
                  {DOKUMEN_LOMBA_HEADING}
                </h2>
                <InfoHint text={DOKUMEN_LOMBA_HELP_LINE} />
              </span>
            </div>
            <CompetitionImageSection
              competitionId={null}
              createCompetitionId={async () => (await ensureDraft())?.id ?? null}
              apiBasePath={COMPETITION_API_BASE_PATH}
              heading={HOSTED_POSTER_HEADING}
              helpText={HOSTED_POSTER_HELP_TEXT}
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
                aria-label="Unggah buku panduan"
              >
                Unggah
              </Button>
            </div>
          </section>

          <section
            className="ui-page-section"
            id={CONTACTS_SECTION_ID}
            aria-labelledby="create-contacts-heading"
          >
            <div className="ui-page-section-heading">
              <span className="form-label-row">
                <h2 className="section-title" id="create-contacts-heading">
                  {CONTACTS_HEADING}
                </h2>
                <InfoHint text={COMPETITION_CONTACTS_HINT} />
              </span>
              <IconButton
                type="button"
                variant="outline"
                icon="plus"
                label="Isi kontak panitia"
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
          label="Kembali ke Lomba"
          onClick={onBack}
        />
        <div className="form-action-bar-end">
          <Button
            type="button"
            onClick={() => onCreate("next-step")}
            loading={pendingDestination === "next-step"}
            disabled={isCreating && pendingDestination !== "next-step"}
          >
            Lanjut
            <Icon name="arrow-right" size="sm" />
          </Button>
        </div>
      </FormActionBar>
    </main>
  );
};
