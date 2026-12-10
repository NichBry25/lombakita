"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  FormActionBar,
  FormInput,
  FormLabelText,
  FormTextarea,
  IconButton,
  PageHeader,
  usePageTransition,
} from "@/components/ui";
import { StepIndicator } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import {
  COMPETITION_STEP_COUNT,
  COMPETITION_STEP_TITLES,
  getCompetitionStepHref,
} from "@/components/institution/competition-steps";
import { CompetitionTopicsEditor } from "@/components/institution/competition-topics-editor";

const COMPETITION_CREATE_ERROR_MESSAGES: Record<string, string> = {
  recruiter_role_not_verified:
    "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat kompetisi.",
  recruiter_tier_insufficient: "Selesaikan verifikasi penyelenggara untuk dapat membuat kompetisi.",
  competition_invalid_value: "Periksa judul, slug, dan topik lalu coba lagi.",
  competition_topics_invalid: "Pilih minimal satu topik.",
  competition_topics_invalid_value: "Pilih topik dari daftar yang tersedia.",
  competition_topics_duplicate: "Satu topik hanya dapat dipilih sekali.",
  competition_topics_too_many: "Maksimal 5 topik.",
  competition_slug_taken:
    "Slug ini sudah dipakai kompetisi lain di institusi ini. Pilih slug lain.",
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

type CreateDestination = "next-step" | "reader";

const hrefOfDestination = (
  institutionSlug: string,
  competitionSlug: string,
  destination: CreateDestination,
): string => {
  if (destination === "next-step") {
    return getCompetitionStepHref(institutionSlug, competitionSlug, 2);
  }
  return `${getCompetitionStepHref(institutionSlug, competitionSlug, 1)}&baca=1`;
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

  // Institution-side competition pages are slug-keyed, so the draft is opened by its slug. The
  // reader button opens step 1 with the reader panel open, and Lanjut opens step 2.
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
    void runAndNavigate(() => createAndOpen(destination), { message: "Membuat kompetisi…" });
  };

  const goBackToList = () => router.push(backHref);

  const onBack = () => {
    if (!hasUnsavedChanges) {
      goBackToList();
      return;
    }
    confirmLeavingUnsavedChanges(goBackToList);
  };

  return (
    <main className="page-shell app-page competition-form-page">
      <PageHeader title="Buat kompetisi" />
      <StepIndicator
        currentStep={1}
        totalSteps={COMPETITION_STEP_COUNT}
        stepName={COMPETITION_STEP_TITLES[1]}
      />

      <div className="content-section stack-md">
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
      </div>

      <div className="create-reader-action">
        <Button
          type="button"
          variant="outline"
          onClick={() => onCreate("reader")}
          loading={pendingDestination === "reader"}
          disabled={pendingDestination === "next-step"}
        >
          Isi dari poster atau buku panduan
        </Button>
      </div>

      <FormActionBar>
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label="Kembali ke Kompetisi"
          onClick={onBack}
        />
        <div className="form-action-bar-end">
          <Button
            type="button"
            onClick={() => onCreate("next-step")}
            loading={pendingDestination === "next-step"}
            disabled={pendingDestination === "reader"}
          >
            Lanjut
          </Button>
        </div>
      </FormActionBar>
    </main>
  );
};
