"use client";

import { useState } from "react";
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
import {
  DOKUMEN_LOMBA_HEADING,
  DOKUMEN_LOMBA_HELP_LINE,
} from "@/components/institution/hosted-reading-panel";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import { getCompetitionStepHref } from "@/components/institution/competition-steps";
import { CompetitionTopicsEditor } from "@/components/institution/competition-topics-editor";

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

const extractErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as { error?: { code?: string } };
    const code = payload.error?.code;
    const message = code ? COMPETITION_CREATE_ERROR_MESSAGES[code] : undefined;
    return message ?? "Permintaan gagal diproses.";
  } catch {
    return "Permintaan gagal diproses.";
  }
};

type CreatedCompetition = { id: string; slug: string };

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

export const InstitutionCompetitionCreateShell = ({
  institutionSlug,
}: {
  institutionSlug: string;
  expectedUserId: string;
}) => {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [pendingDestination, setPendingDestination] = useState<CreateDestination | null>(null);
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const confirmLeavingUnsavedChanges = useConfirmLeavingUnsavedChanges();
  const router = useRouter();
  const backHref = `/institution/${institutionSlug}/competitions`;
  // Nothing is saved on this page until "Lanjut" creates the draft, so anything typed is unsaved.
  const hasUnsavedChanges = hasUnsavedFields({ title, slug, description }, {}) || topics.length > 0;

  // Resolves to the new draft, or to null when the create failed and its toast is shown.
  const createDraft = async (): Promise<CreatedCompetition | null> => {
    const body: Record<string, unknown> = {
      institutionSlug,
      title: title.trim(),
      topics,
      description,
    };
    if (slug.trim().length > 0) body.slug = slug.trim();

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

  // Institution-side competition pages are slug-keyed, so the draft is opened by its slug. Lanjut
  // opens step 2, and the button of a card opens step 1 at that card.
  const createAndOpen = async (destination: CreateDestination): Promise<boolean> => {
    setPendingDestination(destination);
    const created = await createDraft();
    if (!created) {
      setPendingDestination(null);
      return false;
    }
    router.replace(hrefOfDestination(institutionSlug, created.slug, destination));
    return true;
  };

  const onCreate = (destination: CreateDestination) => {
    if (topics.length === 0) {
      addToast({ type: "error", message: "Pilih minimal satu topik." });
      return;
    }
    void runAndNavigate(() => createAndOpen(destination), { message: "Membuat lomba…" });
  };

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
        <div className="competition-edit-content">
          <section className="content-section" id={BASICS_SECTION_ID}>
            <div className="section-heading">
              <div>
                <h2>Informasi utama</h2>
              </div>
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
            </form>

            {/* Outside the form: Enter in the topic search must not submit the draft. */}
            <CompetitionTopicsEditor value={topics} onChange={setTopics} />
          </section>

          {/* The two cards below hold files and contacts of a saved draft, so their button saves
              the draft and opens the card itself on step 1. */}
          <section
            className="content-section stack-md"
            id={DOCUMENTS_SECTION_ID}
            aria-labelledby="create-documents-heading"
          >
            <span className="form-label-row">
              <h2 className="section-title" id="create-documents-heading">
                {DOKUMEN_LOMBA_HEADING}
              </h2>
              <InfoHint text={DOKUMEN_LOMBA_HELP_LINE} />
            </span>
            <div className="cluster">
              <Button
                type="button"
                variant="outline"
                onClick={() => onCreate("documents")}
                loading={pendingDestination === "documents"}
                disabled={isCreating && pendingDestination !== "documents"}
                leadingIcon={<Icon name="upload" />}
              >
                Unggah poster atau buku panduan
              </Button>
            </div>
          </section>

          <section
            className="content-section stack-md"
            id={CONTACTS_SECTION_ID}
            aria-labelledby="create-contacts-heading"
          >
            <span className="form-label-row">
              <h2 className="section-title" id="create-contacts-heading">
                {CONTACTS_HEADING}
              </h2>
              <InfoHint text={COMPETITION_CONTACTS_HINT} />
            </span>
            <div className="cluster">
              <Button
                type="button"
                variant="outline"
                onClick={() => onCreate("contacts")}
                loading={pendingDestination === "contacts"}
                disabled={isCreating && pendingDestination !== "contacts"}
                leadingIcon={<Icon name="plus" />}
              >
                Isi kontak panitia
              </Button>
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
