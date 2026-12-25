"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  Button,
  FormLabel,
  FormTextarea,
  Icon,
  SideScrollRow,
  StepCard,
  StepCardNote,
  TextWithLinks,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { errorMessageFor, RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  preValidateSubmissionFile,
  SUBMISSION_ACCEPT_ATTRIBUTE,
  SUBMISSION_FORMAT_HINT,
  SUBMISSION_MAX_BYTES,
} from "@/lib/submissions/submission-file";

type ClientSubmission = {
  fileName: string;
  fileKey: string;
  version: number;
  description: string | null;
} | null;

type SubmissionShellProps = {
  // The place of this card among the steps of the page.
  step: number;
  expectedUserId: string;
  competitionId: string;
  registrationId: string;
  windowOpen: boolean;
  windowClosedMessage: string | null;
  registrationCancelled: boolean;
  uploadsPaused: boolean;
  initialSubmission: ClientSubmission;
};

const SUBMISSION_MAX_MEGABYTES = SUBMISSION_MAX_BYTES / (1024 * 1024);

const SUBMISSION_ERROR_COPY: Partial<Record<string, string>> = {
  forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
  submission_invalid_payload: "Data berkas tidak lengkap. Unggah berkas lagi lalu kirim ulang.",
  submission_invalid_file_key:
    "Unggahan tidak cocok dengan pendaftaran ini. Muat ulang halaman lalu unggah ulang.",
  submission_registration_not_found: "Pendaftaran tidak ditemukan.",
  submission_registration_cancelled: "Pendaftaran dibatalkan, jadi pengumpulan karya ditutup.",
  submission_window_closed: "Jendela pengumpulan karya belum dibuka atau sudah ditutup.",
  submission_file_missing: "Berkas belum selesai terunggah. Unggah ulang berkas Anda.",
  submission_upload_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  competition_frozen: UPLOADS_PAUSED_FOR_REVIEW_MESSAGE,
  submission_description_too_long: "Deskripsi maksimal 2.000 karakter.",
  submission_not_found: "Berkas karya tidak ditemukan. Muat ulang halaman.",
  submission_download_unavailable: "Berkas sedang tidak dapat dibuka. Coba lagi nanti.",
};

const UPLOAD_URL_ERROR_COPY: Partial<Record<string, string>> = {
  ...SUBMISSION_ERROR_COPY,
  submission_invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
  rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
  submission_invalid_file_type: `Format tidak didukung. Unggah ${SUBMISSION_FORMAT_HINT}, atau kemas berkas Anda sebagai ZIP.`,
};

const RECORD_ERROR_COPY: Partial<Record<string, string>> = {
  ...SUBMISSION_ERROR_COPY,
  submission_invalid_file_type: `Berkas tidak lolos pemeriksaan. Pastikan formatnya didukung, tidak kosong, dan tidak melebihi ${SUBMISSION_MAX_MEGABYTES} MB.`,
};

const UPLOAD_URL_FALLBACK = "Gagal menyiapkan unggahan. Coba lagi.";
const RECORD_FALLBACK = "Gagal menyimpan berkas. Coba lagi.";
// The card's description already says the last upload is the one judged.
const ENTRY_LOCKED_MESSAGE = "Pengumpulan karya sudah ditutup.";
const SUBMISSION_DESCRIPTION =
  "Unggah karya Anda selama pengumpulan masih dibuka. Karya terakhir yang Anda unggah adalah yang dinilai.";
const WINDOW_CLOSED_MESSAGE = "Jendela pengumpulan karya belum dibuka atau sudah ditutup.";
// DEC-0344: at most 2,000 characters, and any active member may edit it until the window closes.
const DESCRIPTION_MAX_LENGTH = 2000;
const DESCRIPTION_FALLBACK = "Gagal menyimpan deskripsi. Coba lagi.";
const OPEN_FILE_FALLBACK = "Gagal membuka berkas. Coba lagi.";

const baseUrl = (competitionId: string, registrationId: string): string =>
  `/api/v1/competitions/${competitionId}/registrations/${registrationId}/submission`;

const toClientSubmission = (raw: unknown): ClientSubmission => {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    fileName: String(r.fileName ?? ""),
    fileKey: String(r.fileKey ?? ""),
    version: typeof r.version === "number" ? r.version : Number(r.version ?? 1),
    description: typeof r.description === "string" ? r.description : null,
  };
};

export const SubmissionShell = ({
  step,
  expectedUserId,
  competitionId,
  registrationId,
  windowOpen,
  windowClosedMessage,
  registrationCancelled,
  uploadsPaused,
  initialSubmission,
}: SubmissionShellProps) => {
  const [submission, setSubmission] = useState<ClientSubmission>(initialSubmission);
  const { addToast } = useToast();
  const [uploading, setUploading] = useState(false);
  const uploadProgress = useUploadProgress();

  useEffect(() => {
    if (registrationCancelled) {
      addToast({
        type: "error",
        message: "Pendaftaran dibatalkan, jadi pengumpulan karya ditutup.",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrationCancelled]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState(initialSubmission?.description ?? "");
  const [savingDescription, setSavingDescription] = useState(false);
  const [openingFile, setOpeningFile] = useState(false);
  const trimmedDescription = descriptionDraft.trim();
  const descriptionChanged = trimmedDescription !== (submission?.description ?? "");

  const url = baseUrl(competitionId, registrationId);
  const fileInputId = `submission-file-${registrationId}`;

  const surfaceError = async (
    res: Response,
    surfaceCopy: Partial<Record<string, string>>,
    fallback: string,
  ) => {
    const code = await readErrorCode(res);
    addToast({ type: "error", message: errorMessageFor(code, surfaceCopy, fallback) });
  };

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (file) {
      const problem = preValidateSubmissionFile({ name: file.name, size: file.size });
      if (problem) {
        addToast({ type: "error", message: problem });
        event.target.value = "";
        setSelectedFile(null);
        return;
      }
    }
    setSelectedFile(file);
  };

  // Presign, PUT the bytes to R2, then record the metadata. The server confirms the stored file
  // against its own bytes in that last step, so a file the browser accepted can still be refused.
  const uploadFile = async () => {
    if (!selectedFile || uploading) return;

    setUploading(true);
    uploadProgress.begin([selectedFile]);
    try {
      const presign = await sessionFetch(expectedUserId, `${url}/upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: selectedFile.name, sizeBytes: selectedFile.size }),
      });
      if (!presign.ok) {
        await surfaceError(presign, UPLOAD_URL_ERROR_COPY, UPLOAD_URL_FALLBACK);
        return;
      }
      const { uploadUrl, fileKey, contentType } = (await presign.json()) as {
        uploadUrl: string;
        fileKey: string;
        contentType: string;
      };

      // The content type must match the one bound into the signed URL or R2 rejects the signature.
      const put = await sendFileToStorage({
        uploadUrl,
        contentType,
        file: selectedFile,
        progress: uploadProgress,
      });
      if (!put.ok) {
        addToast({ type: "error", message: "Unggahan ke penyimpanan gagal. Coba lagi." });
        return;
      }

      const record = await sessionFetch(expectedUserId, url, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileKey,
          fileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          ...(trimmedDescription ? { description: trimmedDescription } : {}),
        }),
      });
      if (!record.ok) {
        await surfaceError(record, RECORD_ERROR_COPY, RECORD_FALLBACK);
        return;
      }

      const body = (await record.json()) as { submission: unknown };
      setSubmission(toClientSubmission(body.submission));
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      addToast({ type: "success", message: "Berkas terunggah." });
    } catch {
      addToast({ type: "error", message: "Gangguan koneksi. Coba lagi." });
    } finally {
      uploadProgress.end();
      setUploading(false);
    }
  };

  const saveDescription = async () => {
    if (savingDescription) return;
    setSavingDescription(true);
    try {
      const response = await sessionFetch(expectedUserId, url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ description: trimmedDescription || null }),
      });
      if (!response.ok) {
        await surfaceError(response, RECORD_ERROR_COPY, DESCRIPTION_FALLBACK);
        return;
      }
      const body = (await response.json()) as { submission: unknown };
      setSubmission(toClientSubmission(body.submission));
      addToast({ type: "success", message: "Deskripsi tersimpan." });
    } catch {
      addToast({ type: "error", message: "Gangguan koneksi. Coba lagi." });
    } finally {
      setSavingDescription(false);
    }
  };

  // The server opens a safe type in a new tab and sends anything else as a download (DEC-0347).
  const openOwnFile = async () => {
    if (openingFile) return;
    setOpeningFile(true);
    try {
      const response = await fetch(`${url}/file`, { credentials: "include" });
      if (!response.ok) {
        await surfaceError(response, RECORD_ERROR_COPY, OPEN_FILE_FALLBACK);
        return;
      }
      const { url: fileUrl } = (await response.json()) as { url: string };
      window.open(fileUrl, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: "Gagal membuka berkas karena gangguan koneksi." });
    } finally {
      setOpeningFile(false);
    }
  };

  const canUpload = !registrationCancelled && windowOpen && !uploadsPaused;
  // With no new file chosen, the one action is saving a changed description of the current file.
  const savesDescriptionOnly = !selectedFile && submission !== null && descriptionChanged;
  const showsClosedNote = !registrationCancelled && !windowOpen;
  // A closed window already says why nothing can be uploaded, so the pause note shows only while
  // the window would otherwise be open.
  const showsPausedNote = uploadsPaused && !registrationCancelled && windowOpen;

  const footer = canUpload ? (
    <div className="stack-xs">
      <div className="step-card-actions">
        {savesDescriptionOnly ? (
          <Button
            type="button"
            onClick={() => void saveDescription()}
            loading={savingDescription}
            variant="outline"
            size="md"
          >
            Simpan
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() => void uploadFile()}
            loading={uploading}
            disabled={!selectedFile}
            variant="primary"
            size="md"
          >
            Kirim
          </Button>
        )}
      </div>
      <UploadProgressBar progress={uploadProgress} />
    </div>
  ) : showsClosedNote || showsPausedNote ? (
    <div className="stack-xs">
      {showsClosedNote ? (
        <StepCardNote icon="lock">
          {windowClosedMessage ?? (submission ? ENTRY_LOCKED_MESSAGE : WINDOW_CLOSED_MESSAGE)}
        </StepCardNote>
      ) : null}
      {showsPausedNote ? (
        <StepCardNote icon="pause-circle">{UPLOADS_PAUSED_FOR_REVIEW_MESSAGE}</StepCardNote>
      ) : null}
    </div>
  ) : undefined;

  return (
    <StepCard
      step={step}
      title="Status karya"
      headingId={`submission-heading-${registrationId}`}
      description={SUBMISSION_DESCRIPTION}
      footer={footer}
    >
      {submission ? (
        <dl className="submission-summary">
          <div>
            <dt>Nama berkas</dt>
            <dd className="file-row">
              <span className="file-row-tile" aria-hidden="true">
                <Icon name="file" />
              </span>
              <div className="file-row-text">
                <SideScrollRow as="p" className="file-row-name">
                  {submission.fileName}
                </SideScrollRow>
                <div className="file-row-actions">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    loading={openingFile}
                    aria-label={`Lihat berkas ${submission.fileName}`}
                    leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                    onClick={() => void openOwnFile()}
                  >
                    Lihat
                  </Button>
                </div>
              </div>
            </dd>
          </div>
          <div>
            <dt>Versi</dt>
            <dd className="submission-summary-version data-text">{submission.version}</dd>
          </div>
          {submission.description && !canUpload ? (
            <div>
              <dt>Deskripsi</dt>
              <dd>
                <TextWithLinks className="submission-description" text={submission.description} />
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="step-card-empty">
          <Icon name="file" size="sm" aria-hidden="true" />
          Belum ada karya.
        </p>
      )}

      {canUpload ? (
        <div className="upload-row">
          <Icon name="upload" size="sm" aria-hidden="true" />
          <div className="upload-row-text">
            <FormLabel htmlFor={fileInputId} required>
              {submission ? "Ganti berkas" : "Unggah karya Anda"}
            </FormLabel>
            <p className="form-help" id={`${fileInputId}-hint`}>
              {SUBMISSION_FORMAT_HINT} (maks. 50 MB). Kemas beberapa berkas sebagai ZIP.
            </p>
            {submission ? (
              <p className="form-help">
                Mengunggah berkas baru akan menggantikan berkas sebelumnya sampai pengumpulan karya
                ditutup.
              </p>
            ) : null}
          </div>
          <div className="upload-row-actions">
            <span className="form-help upload-row-file" title={selectedFile?.name}>
              {selectedFile ? selectedFile.name : "Belum ada berkas yang dipilih"}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
            >
              Unggah
            </Button>
          </div>
          <input
            id={fileInputId}
            ref={fileInputRef}
            type="file"
            accept={SUBMISSION_ACCEPT_ATTRIBUTE}
            onChange={handleFileSelect}
            className="sr-only"
            aria-describedby={`${fileInputId}-hint`}
          />
        </div>
      ) : null}

      {canUpload ? (
        <div className="form-field">
          <FormLabel htmlFor={`${fileInputId}-description`} optional>
            Deskripsi
          </FormLabel>
          <FormTextarea
            id={`${fileInputId}-description`}
            rows={3}
            value={descriptionDraft}
            maxLength={DESCRIPTION_MAX_LENGTH}
            aria-describedby={`${fileInputId}-description-hint`}
            onChange={(event) => setDescriptionDraft(event.target.value)}
          />
          <p className="form-help" id={`${fileInputId}-description-hint`}>
            Jelaskan karya Anda untuk penyelenggara, maks. 2.000 karakter. Tautan http dan https
            dapat diklik.
          </p>
        </div>
      ) : null}
    </StepCard>
  );
};
