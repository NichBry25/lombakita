"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Button, FormError, Icon, IconButton, UploadProgressBar } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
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

const UPLOAD_FALLBACK = "Gambar gagal diunggah. Coba lagi.";
const REMOVE_FALLBACK = "Gagal menghapus gambar. Coba lagi.";
const REORDER_FALLBACK = "Gagal mengubah urutan gambar. Coba lagi.";
const IMAGE_INPUT_ID = "repost-image-input";

const fileRefusalOf = (file: File): string | null => {
  const allowedTypes: readonly string[] = REPOST_IMAGE_RULES.mimeTypes;
  if (!allowedTypes.includes(file.type)) return "Gambar harus berupa JPEG, PNG, atau WebP.";
  if (file.size > REPOST_IMAGE_RULES.maxBytes) return "Ukuran gambar melebihi 8 MB.";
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
      setError((await toRefusal(grantResponse, UPLOAD_FALLBACK)).message);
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
      setError(UPLOAD_FALLBACK);
      return null;
    }
    const attachResponse = await repostApiFetch(
      expectedUserId,
      `${apiBasePath}/${lombaId}/images`,
      jsonRequest("POST", { fileKey: grant.fileKey }),
    );
    if (!attachResponse.ok) {
      setError((await toRefusal(attachResponse, UPLOAD_FALLBACK)).message);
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
      const firstRefusal = files.map(fileRefusalOf).find((refusal) => refusal !== null);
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
          setError(errorMessageFor("repost_image_limit", {}, UPLOAD_FALLBACK));
          return;
        }
        const refusal = fileRefusalOf(file);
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
      setError(NETWORK_ERROR_MESSAGE);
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
        setError((await toRefusal(response, REORDER_FALLBACK)).message);
        return;
      }
      setImages(reordered);
    } catch {
      setError(NETWORK_ERROR_MESSAGE);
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
        return { ok: false, message: (await toRefusal(response, REMOVE_FALLBACK)).message };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    setImages((previous) => previous.filter((image) => image.id !== imageId));
    addToast({ type: "success", message: "Gambar dihapus." });
    return { ok: true };
  };

  const openRemove = (imageId: string, number: number) => {
    openModal({
      title: `Hapus gambar ${number}?`,
      body: "Gambar ini dilepas dari lomba dan berkasnya dihapus.",
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Hapus gambar",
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
          {`${images.length} dari ${MAX_REPOST_IMAGES} gambar`}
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
                <img src={image.previewUrl} alt={`Gambar ${index + 1}`} loading="lazy" />
              ) : (
                <span className="muted-copy">Pratinjau tidak tersedia.</span>
              )}
              <div className="repost-image-tile-actions">
                {(["desktop", "phone"] as const).map((layout) => (
                  <IconButton
                    key={`earlier-${layout}`}
                    className={`repost-image-move-${layout}`}
                    variant="outline"
                    icon={layout === "phone" ? "arrow-up" : "arrow-left"}
                    label={`Pindahkan gambar ${index + 1} lebih awal`}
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
                    label={`Pindahkan gambar ${index + 1} lebih akhir`}
                    disabled={index === images.length - 1 || isBusy}
                    loading={pendingAction === `move:${image.id}:right`}
                    onClick={() => void move(index, index + 1)}
                  />
                ))}
                <IconButton
                  variant="outline"
                  tone="danger"
                  icon="trash"
                  label={`Hapus gambar ${index + 1}`}
                  disabled={isBusy}
                  onClick={() => openRemove(image.id, index + 1)}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted-copy">Belum ada gambar.</p>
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
          Unggah
        </Button>
      </div>
      <UploadProgressBar progress={uploadProgress} />
      <p className="form-help">JPEG, PNG, atau WebP, maksimal 8 MB per gambar.</p>
      {error ? <FormError id="repost-image-error">{error}</FormError> : null}
    </Wrapper>
  );
}
