"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Feedback,
  FormActionBar,
  FormField,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  IconButtonLink,
  focusFirstInvalidField,
  usePageTransition,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  RepostContactsSection,
  RepostFeeSection,
  RepostInfoSection,
  RepostScheduleSection,
  RepostSourceSection,
  type RepostFieldErrors,
} from "@/components/reposts/repost-form-fields";
import {
  toRepostRequestBody,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { REPOST_POSTER_RULES } from "@/lib/reposts/repost-poster-rules";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";

export type RepostFormStatus = "new" | "draft" | "published";

type RepostFormProps = {
  competitionId: string | null;
  status: RepostFormStatus;
  initialValues: RepostFormValues;
  apiBasePath: string;
  listHref: string;
  editHrefFor: (competitionId: string) => string;
};

type RefusalPayload = {
  code: string | null;
  message: string | null;
  fields: string[];
  listingPath: string | null;
};

type Refusal = { message: string; fieldErrors: RepostFieldErrors; listingPath: string | null };

const SAVE_FALLBACK = "Gagal menyimpan repost. Coba lagi.";
const PUBLISH_FALLBACK = "Gagal menayangkan repost. Coba lagi.";
const TAKEDOWN_FALLBACK = "Gagal menurunkan repost. Coba lagi.";
const DELETE_FALLBACK = "Gagal menghapus draf. Coba lagi.";
const POSTER_FALLBACK = "Poster gagal diunggah. Coba lagi.";
const REQUIRED_FIELD_MESSAGE = "Wajib diisi.";
const TAKEDOWN_FORM_ID = "repost-takedown-form";
const TAKEDOWN_REASON_ID = "repost-takedown-reason";
const TAKEDOWN_REASON_MAX_LENGTH = 1000;
const POSTER_INPUT_ID = "repost-poster-input";

const REFUSAL_COPY: Partial<Record<string, string>> = {
  forbidden: "Hanya staf platform yang dapat mengelola repost.",
  repost_not_found: "Repost tidak ditemukan.",
  repost_storage_unavailable: "Unggahan poster sedang tidak tersedia. Coba lagi nanti.",
};

// The request names registrationEnd where the form has a date and a time.
const FORM_FIELD_OF_REQUEST_FIELD: Partial<Record<string, string>> = {
  registrationEnd: "registrationEndDate",
  posterR2Key: "poster",
};

const readRefusalPayload = async (response: Response): Promise<RefusalPayload> => {
  try {
    const body = (await response.json()) as {
      error?: {
        code?: unknown;
        message?: unknown;
        details?: { fields?: unknown; listingPath?: unknown };
      };
    };
    const error = body.error;
    const fields = Array.isArray(error?.details?.fields)
      ? error.details.fields.filter((field): field is string => typeof field === "string")
      : [];
    return {
      code: typeof error?.code === "string" ? error.code : null,
      message: typeof error?.message === "string" ? error.message : null,
      fields,
      listingPath:
        typeof error?.details?.listingPath === "string" ? error.details.listingPath : null,
    };
  } catch {
    return { code: null, message: null, fields: [], listingPath: null };
  }
};

const toFieldErrors = (payload: RefusalPayload, message: string): RepostFieldErrors => {
  const isIncomplete = payload.code === "repost_publish_incomplete";
  const fieldMessage = isIncomplete ? REQUIRED_FIELD_MESSAGE : message;
  const errors: RepostFieldErrors = {};
  for (const field of payload.fields) {
    errors[FORM_FIELD_OF_REQUEST_FIELD[field] ?? field] = fieldMessage;
  }
  return errors;
};

const toRefusal = async (response: Response, fallback: string): Promise<Refusal> => {
  const payload = await readRefusalPayload(response);
  const serverMessage = payload.message ?? fallback;
  const message = errorMessageFor(payload.code, REFUSAL_COPY, serverMessage);
  return {
    message,
    fieldErrors: toFieldErrors(payload, message),
    listingPath: payload.listingPath,
  };
};

const jsonRequest = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function TakedownReasonForm({
  formId,
  onSubmit,
}: {
  formId: string;
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsError = hasTriedToSubmit && trimmedReason.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={formId} noValidate onSubmit={submit} className="stack-md">
      <p>Repost turun dari halaman publik dan tautannya tetap terkunci.</p>
      <FormField>
        <FormLabel htmlFor={TAKEDOWN_REASON_ID} required>
          Alasan
        </FormLabel>
        <FormTextareaWithLimit
          id={TAKEDOWN_REASON_ID}
          value={reason}
          maxLength={TAKEDOWN_REASON_MAX_LENGTH}
          rows={4}
          error={showsError ? "Isi alasan penurunan." : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
  );
}

export function RepostForm({
  competitionId,
  status,
  initialValues,
  apiBasePath,
  listHref,
  editHrefFor,
}: RepostFormProps) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const posterInputRef = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState(initialValues);
  const [caption, setCaption] = useState("");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  const [formRefusal, setFormRefusal] = useState<Refusal | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingPoster, setIsUploadingPoster] = useState(false);

  const changeValue = <K extends keyof RepostFormValues>(key: K, value: RepostFormValues[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
  };

  const showRefusal = (refusal: Refusal) => {
    setFormRefusal(refusal);
    setErrors(refusal.fieldErrors);
    requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
  };

  const clearRefusal = () => {
    setFormRefusal(null);
    setErrors({});
  };

  // Returns the id the repost was saved under, or null once the refusal is on screen.
  const saveRepost = async (): Promise<string | null> => {
    const isNew = competitionId === null;
    const url = isNew ? apiBasePath : `${apiBasePath}/${competitionId}`;
    try {
      const response = await fetch(
        url,
        jsonRequest(isNew ? "POST" : "PATCH", toRepostRequestBody(values)),
      );
      if (!response.ok) {
        showRefusal(await toRefusal(response, SAVE_FALLBACK));
        return null;
      }
      const payload = (await response.json()) as { repost: { id: string } };
      return payload.repost.id;
    } catch {
      showRefusal({ message: NETWORK_ERROR_MESSAGE, fieldErrors: {}, listingPath: null });
      return null;
    }
  };

  const save = async () => {
    clearRefusal();
    setIsSaving(true);
    try {
      const savedId = await saveRepost();
      if (savedId === null) return;
      addToast({ type: "success", message: "Repost tersimpan." });
      if (competitionId === null) router.push(editHrefFor(savedId));
    } finally {
      setIsSaving(false);
    }
  };

  const publishAfterSave = async (): Promise<boolean> => {
    clearRefusal();
    const savedId = await saveRepost();
    if (savedId === null) return false;
    try {
      const response = await fetch(`${apiBasePath}/${savedId}/publish`, jsonRequest("POST"));
      if (!response.ok) {
        showRefusal(await toRefusal(response, PUBLISH_FALLBACK));
        return false;
      }
    } catch {
      showRefusal({ message: NETWORK_ERROR_MESSAGE, fieldErrors: {}, listingPath: null });
      return false;
    }
    addToast({ type: "success", message: "Repost tayang." });
    router.push(listHref);
    return true;
  };

  const publish = () => {
    void runAndNavigate(publishAfterSave, { message: "Menayangkan repost" });
  };

  const sendTakedown = async (reason: string): Promise<ModalOutcome> => {
    try {
      const response = await fetch(
        `${apiBasePath}/${competitionId}/takedown`,
        jsonRequest("POST", { reason }),
      );
      if (!response.ok) {
        return { ok: false, message: (await toRefusal(response, TAKEDOWN_FALLBACK)).message };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    addToast({ type: "success", message: "Repost diturunkan." });
    router.push(listHref);
    return { ok: true };
  };

  const openTakedown = () => {
    openModal({
      title: "Turunkan repost",
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: <TakedownReasonForm formId={TAKEDOWN_FORM_ID} onSubmit={sendTakedown} />,
      actions: [{ label: "Batal" }, { label: "Turunkan repost", variant: "primary" }],
    });
  };

  const sendDelete = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`${apiBasePath}/${competitionId}`, jsonRequest("DELETE"));
      if (!response.ok) {
        return { ok: false, message: (await toRefusal(response, DELETE_FALLBACK)).message };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    addToast({ type: "success", message: "Draf dihapus." });
    router.push(listHref);
    return { ok: true };
  };

  const openDelete = () => {
    openModal({
      title: "Hapus draf",
      body: "Draf ini dihapus dan tautannya bebas dipakai lagi.",
      alert: true,
      actions: [
        { label: "Batal" },
        { label: "Hapus draf", variant: "primary", onClick: sendDelete },
      ],
    });
  };

  const posterRefusalOf = (file: File): string | null => {
    const allowedMimeTypes: readonly string[] = REPOST_POSTER_RULES.mimeTypes;
    if (!allowedMimeTypes.includes(file.type)) {
      return "Poster harus berupa gambar JPEG, PNG, atau WebP.";
    }
    if (file.size > REPOST_POSTER_RULES.maxBytes) return "Ukuran poster melebihi 8 MB.";
    return null;
  };

  const uploadPoster = async (file: File): Promise<string | null> => {
    const grantResponse = await fetch(
      `${apiBasePath}/${competitionId}/poster-upload-url`,
      jsonRequest("POST", { mimeType: file.type, sizeBytes: file.size }),
    );
    if (!grantResponse.ok) {
      setErrors({ poster: (await toRefusal(grantResponse, POSTER_FALLBACK)).message });
      return null;
    }
    const grant = (await grantResponse.json()) as { uploadUrl: string; fileKey: string };
    const put = await fetch(grant.uploadUrl, {
      method: "PUT",
      headers: { "content-type": file.type },
      body: file,
    });
    if (!put.ok) {
      setErrors({ poster: POSTER_FALLBACK });
      return null;
    }
    return grant.fileKey;
  };

  const choosePoster = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const refusal = posterRefusalOf(file);
    if (refusal) {
      setErrors({ poster: refusal });
      return;
    }
    setIsUploadingPoster(true);
    try {
      const fileKey = await uploadPoster(file);
      if (fileKey === null) return;
      changeValue("posterR2Key", fileKey);
      addToast({ type: "success", message: "Poster terunggah. Simpan untuk menerapkannya." });
    } catch {
      setErrors({ poster: NETWORK_ERROR_MESSAGE });
    } finally {
      setIsUploadingPoster(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save();
  };

  const isPublished = status === "published";
  const isBusy = isSaving || isUploadingPoster;
  const hasPoster = values.posterR2Key !== "";

  return (
    <form
      id="repost-form"
      ref={formRef}
      noValidate
      onSubmit={submit}
      className="competition-edit-form stack-lg"
    >
      {formRefusal ? (
        <Feedback tone="error" id="repost-form-refusal">
          {formRefusal.message}
          {formRefusal.listingPath ? (
            <>
              {" "}
              <a href={formRefusal.listingPath}>Lihat listing</a>
            </>
          ) : null}
        </Feedback>
      ) : null}
      {isPublished ? (
        <Feedback tone="info">
          Repost ini tayang. Perubahan langsung terlihat di halaman publik.
        </Feedback>
      ) : null}
      <RepostSourceSection
        values={values}
        errors={errors}
        onChange={changeValue}
        caption={caption}
        onCaptionChange={setCaption}
      />
      <RepostInfoSection values={values} errors={errors} onChange={changeValue} />
      <RepostScheduleSection values={values} errors={errors} onChange={changeValue} />
      <RepostFeeSection values={values} errors={errors} onChange={changeValue} />
      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Poster</h2>
          </div>
        </div>
        {competitionId === null ? (
          <p className="form-help">Poster bisa diunggah setelah draf pertama tersimpan.</p>
        ) : (
          <FormField>
            <FormLabel htmlFor={POSTER_INPUT_ID} required>
              Berkas poster
            </FormLabel>
            <input
              id={POSTER_INPUT_ID}
              ref={posterInputRef}
              type="file"
              hidden
              accept={REPOST_POSTER_RULES.mimeTypes.join(",")}
              onChange={(event) => void choosePoster(event)}
            />
            <div className="inline-actions">
              <Button
                variant="outline"
                leadingIcon={<Icon name="upload" />}
                loading={isUploadingPoster}
                onClick={() => posterInputRef.current?.click()}
              >
                {hasPoster ? "Ganti poster" : "Unggah poster"}
              </Button>
              <span className="muted-copy" id="repost-poster-state">
                {hasPoster ? "Poster terpilih." : "Belum ada poster."}
              </span>
            </div>
            <p className="form-help">JPEG, PNG, atau WebP, maksimal 8 MB.</p>
            {errors.poster ? (
              <p className="form-error" role="alert" id="repost-poster-error">
                {errors.poster}
              </p>
            ) : null}
          </FormField>
        )}
      </section>
      <RepostContactsSection values={values} errors={errors} onChange={changeValue} />
      <FormActionBar>
        <IconButtonLink
          href={listHref}
          label="Kembali ke daftar repost"
          icon="arrow-left"
          variant="outline"
        />
        <div className="inline-actions">
          {status === "draft" ? (
            <Button variant="outline" onClick={openDelete} disabled={isBusy}>
              Hapus draf
            </Button>
          ) : null}
          {isPublished ? (
            <Button variant="outline" onClick={openTakedown} disabled={isBusy}>
              Turunkan
            </Button>
          ) : null}
          <Button
            type="submit"
            variant={isPublished ? "primary" : "outline"}
            loading={isSaving}
            disabled={isUploadingPoster}
          >
            Simpan
          </Button>
          {status === "draft" ? (
            <Button variant="primary" onClick={publish} disabled={isBusy}>
              Tayangkan
            </Button>
          ) : null}
        </div>
      </FormActionBar>
    </form>
  );
}
