"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, FormError, Icon, IconButton, UploadProgressBar } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { MAX_REPOST_IMAGES } from "@/lib/reposts/repost-limits";

export type CompetitionImageItem = { id: string; previewUrl: string | null };

// The lomba the images belong to. A form whose lomba is not saved yet has no id and passes the
// function that creates it for the first image. It resolves to null when the creation was refused,
// and the form shows why.
type LombaOfImages =
  | { competitionId: string; createCompetitionId?: undefined }
  | { competitionId: string | null; createCompetitionId: () => Promise<string | null> };

type CompetitionImageSectionProps = LombaOfImages & {
  apiBasePath: string;
  heading: string;
  helpText: string;
  initialImages: CompetitionImageItem[];
  expectedUserId: string | null;
  // Drawn as one part of a larger section, under a small heading, instead of a card of its own.
  embedded?: boolean;
  // A box with its own h3 title gives its parts h4.
  embeddedHeadingLevel?: "h3" | "h4";
  // Told the lomba once a press of Unggah has added its images, for a form that moves on then.
  onImagesAdded?: (lombaId: string) => void;
};

const IMAGE_INPUT_ID = "repost-image-input";

const fileRefusalOf = (file: File, language: AppLanguage): string | null => {
  const words = wordsIn(COMPETITION_SECTION_WORDS, language).images;
  const allowedTypes: readonly string[] = REPOST_IMAGE_RULES.mimeTypes;
  if (!allowedTypes.includes(file.type)) return words.wrongType;
  if (file.size > REPOST_IMAGE_RULES.maxBytes) return words.tooLarge;
  return null;
};

const movedImages = (
  images: CompetitionImageItem[],
  from: number,
  to: number,
): CompetitionImageItem[] => {
  const reordered = [...images];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved!);
  return reordered;
};

export function CompetitionImageSection({
  competitionId,
  createCompetitionId,
  apiBasePath,
  heading,
  helpText,
  initialImages,
  expectedUserId,
  embedded = false,
  embeddedHeadingLevel = "h3",
  onImagesAdded,
}: CompetitionImageSectionProps) {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).images;
  const { hostedFileRefusals } = useWords(BRANCH_EDITOR_WORDS);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState(initialImages);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const uploadProgress = useUploadProgress();
  const isBusy = pendingAction !== null;
  const isFull = images.length >= MAX_REPOST_IMAGES;

  const uploadOne = async (file: File, lombaId: string): Promise<CompetitionImageItem | null> => {
    const grantResponse = await repostApiFetch(
      expectedUserId,
      `${apiBasePath}/${lombaId}/image-upload-url`,
      jsonRequest("POST", { mimeType: file.type, sizeBytes: file.size }),
    );
    if (!grantResponse.ok) {
      setError(
        (
          await toRefusal(
            grantResponse,
            words.uploadFallback,
            undefined,
            hostedFileRefusals,
            language,
          )
        ).message,
      );
      return null;
    }
    const grant = (await grantResponse.json()) as { uploadUrl: string; fileKey: string };
    const put = await sendFileToStorage({
      uploadUrl: grant.uploadUrl,
      contentType: file.type,
      file,
      progress: uploadProgress,
    });
    if (!put.ok) {
      setError(words.uploadFallback);
      return null;
    }
    const attachResponse = await repostApiFetch(
      expectedUserId,
      `${apiBasePath}/${lombaId}/images`,
      jsonRequest("POST", { fileKey: grant.fileKey }),
    );
    if (!attachResponse.ok) {
      setError(
        (
          await toRefusal(
            attachResponse,
            words.uploadFallback,
            undefined,
            hostedFileRefusals,
            language,
          )
        ).message,
      );
      return null;
    }
    const attached = (await attachResponse.json()) as { image: CompetitionImageItem };
    return attached.image;
  };

  const uploadFiles = async (files: File[]) => {
    setError(null);
    setPendingAction("upload");
    uploadProgress.begin(files);
    try {
      // A refused file is told before anything is created, so a refused poster makes no lomba.
      const refusals = files.map((file) => fileRefusalOf(file, language));
      const firstRefusal = refusals.find((refusal) => refusal !== null);
      if (firstRefusal) {
        setError(firstRefusal);
        return;
      }
      const lombaId = competitionId ?? (await createCompetitionId?.()) ?? null;
      if (lombaId === null) return;
      const countBefore = images.length;
      let count = countBefore;
      for (const file of files) {
        if (count >= MAX_REPOST_IMAGES) {
          setError(errorMessageFor("repost_image_limit", {}, words.uploadFallback, language));
          return;
        }
        const refusal = fileRefusalOf(file, language);
        if (refusal) {
          setError(refusal);
          return;
        }
        const image = await uploadOne(file, lombaId);
        if (image === null) return;
        count += 1;
        setImages((previous) => [...previous, image]);
      }
      if (count > countBefore) onImagesAdded?.(lombaId);
    } catch {
      setError(words.networkFailed);
    } finally {
      uploadProgress.end();
      setPendingAction(null);
    }
  };

  const chooseFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) void uploadFiles(files);
  };

  const move = async (from: number, to: number) => {
    const reordered = movedImages(images, from, to);
    setError(null);
    setPendingAction(`move:${images[from]!.id}:${to < from ? "left" : "right"}`);
    try {
      const response = await repostApiFetch(
        expectedUserId,
        `${apiBasePath}/${competitionId}/images/order`,
        jsonRequest("PUT", { imageIds: reordered.map((image) => image.id) }),
      );
      if (!response.ok) {
        setError(
          (
            await toRefusal(
              response,
              words.reorderFallback,
              undefined,
              hostedFileRefusals,
              language,
            )
          ).message,
        );
        return;
      }
      setImages(reordered);
    } catch {
      setError(words.networkFailed);
    } finally {
      setPendingAction(null);
    }
  };

  const sendRemove = async (imageId: string): Promise<ModalOutcome> => {
    try {
      const response = await repostApiFetch(
        expectedUserId,
        `${apiBasePath}/${competitionId}/images/${imageId}`,
        jsonRequest("DELETE"),
      );
      if (!response.ok) {
        const refusal = await toRefusal(
          response,
          words.removeFallback,
          undefined,
          hostedFileRefusals,
          language,
        );
        return { ok: false, message: refusal.message };
      }
    } catch {
      return { ok: false, message: words.networkFailed };
    }
    setImages((previous) => previous.filter((image) => image.id !== imageId));
    addToast({ type: "success", message: words.removed });
    return { ok: true };
  };

  const openRemove = (imageId: string, number: number) => {
    openModal({
      title: words.removeTitle(number),
      body: words.removeBody,
      alert: true,
      actions: [
        { label: words.cancelButton },
        {
          label: words.removeButton,
          variant: "primary",
          tone: "danger",
          onClick: () => sendRemove(imageId),
        },
      ],
    });
  };

  const Wrapper = embedded ? "div" : "section";
  const Heading = embedded ? embeddedHeadingLevel : "h2";
  return (
    <Wrapper
      className={embedded ? "stack-md" : "content-section stack-md"}
      aria-labelledby={embedded ? undefined : "repost-images-heading"}
    >
      <div className="section-heading">
        <div>
          <Heading
            id="repost-images-heading"
            className={embedded ? "dokumen-part-title" : undefined}
          >
            {heading}
          </Heading>
        </div>
        <span className="muted-copy" id="repost-image-count">
          {words.count(images.length, MAX_REPOST_IMAGES)}
        </span>
      </div>
      <p className="form-help">{helpText}</p>
      {images.length > 0 ? (
        <ul className="repost-image-grid">
          {images.map((image, index) => (
            <li key={image.id} className="repost-image-tile">
              {image.previewUrl ? (
                // The address is a short-lived presigned link, so the optimiser cannot cache it.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image.previewUrl} alt={words.altText(index + 1)} loading="lazy" />
              ) : (
                <span className="muted-copy">{words.noPreview}</span>
              )}
              <div className="repost-image-tile-actions">
                {(["desktop", "phone"] as const).map((layout) => (
                  <IconButton
                    key={`earlier-${layout}`}
                    className={`repost-image-move-${layout}`}
                    variant="outline"
                    icon={layout === "phone" ? "arrow-up" : "arrow-left"}
                    label={words.moveEarlierName(index + 1)}
                    disabled={index === 0 || isBusy}
                    loading={pendingAction === `move:${image.id}:left`}
                    onClick={() => void move(index, index - 1)}
                  />
                ))}
                {(["desktop", "phone"] as const).map((layout) => (
                  <IconButton
                    key={`later-${layout}`}
                    className={`repost-image-move-${layout}`}
                    variant="outline"
                    icon={layout === "phone" ? "arrow-down" : "arrow-right"}
                    label={words.moveLaterName(index + 1)}
                    disabled={index === images.length - 1 || isBusy}
                    loading={pendingAction === `move:${image.id}:right`}
                    onClick={() => void move(index, index + 1)}
                  />
                ))}
                <IconButton
                  variant="outline"
                  tone="danger"
                  icon="trash"
                  label={words.removeName(index + 1)}
                  disabled={isBusy}
                  onClick={() => openRemove(image.id, index + 1)}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted-copy">{words.empty}</p>
      )}
      <input
        id={IMAGE_INPUT_ID}
        ref={fileInputRef}
        type="file"
        hidden
        multiple
        accept={REPOST_IMAGE_RULES.mimeTypes.join(",")}
        onChange={chooseFiles}
      />
      <div className="cluster">
        <Button
          variant="outline"
          leadingIcon={<Icon name="upload" />}
          loading={pendingAction === "upload"}
          disabled={isFull || (isBusy && pendingAction !== "upload")}
          onClick={() => fileInputRef.current?.click()}
        >
          {words.chooseButton}
        </Button>
      </div>
      <UploadProgressBar progress={uploadProgress} />
      <p className="form-help">{words.fileRules}</p>
      {error ? <FormError id="repost-image-error">{error}</FormError> : null}
    </Wrapper>
  );
}
