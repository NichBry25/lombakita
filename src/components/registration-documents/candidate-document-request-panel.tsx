"use client";

import { ChangeEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Feedback,
  FormLabel,
  Icon,
  IconButton,
  SideScrollRow,
  StepCard,
  StepCardNote,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { errorMessageFor, RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";
import {
  getFileExtension,
  mimeTypeForExtension,
  preValidateVerificationDocument,
} from "@/lib/recruiter-verification/verification-document";
import {
  DOCUMENT_REQUEST_STATUS_LABELS,
  documentRequestTone,
  type RegistrationDocumentDisplayStatus,
} from "@/lib/registration-documents/request-status";
import { formatFileSize } from "@/lib/text/format-file-size";

export type CandidateDocumentRequest = {
  id: string;
  title: string;
  instructions: string | null;
  dueAt: string;
  status: "requested" | "submitted" | "accepted" | "rejected" | "cancelled";
  scope: "each_member" | "once_per_team";
  displayStatus: RegistrationDocumentDisplayStatus;
  isOverdue: boolean;
  isLate: boolean;
  // True once the event started after this request was asked: it takes no upload any more.
  uploadsClosedAtStart: boolean;
  reviewNote: string | null;
  files: Array<{
    id: string;
    originalFileName: string;
    fileSizeBytes: number;
    createdAt: string;
  }>;
};

type SurfaceCopy = Partial<Record<string, string>>;

const OPEN_FILE_FALLBACK = "Gagal membuka berkas. Coba lagi.";
const UPLOADS_CLOSED_AT_START_MESSAGE = "Unggahan dokumen ditutup saat acara dimulai.";

const DOCUMENT_FILE_ERROR_COPY: SurfaceCopy = {
  document_uploads_closed: UPLOADS_CLOSED_AT_START_MESSAGE,
  document_registration_cancelled: "Pendaftaran ini sudah dibatalkan.",
  forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
  document_request_invalid_value: "Data berkas tidak lengkap. Unggah berkas lagi lalu kirim ulang.",
  document_request_file_type_not_allowed: "Format tidak didukung. Unggah PDF, JPG, PNG, atau WebP.",
  document_request_file_invalid: "Berkas ditolak saat verifikasi. Coba berkas lain.",
  document_request_file_too_large: "Ukuran berkas melebihi batas 10 MB.",
  document_request_not_found: "Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  document_request_wrong_status:
    "Status permintaan ini sudah berubah. Muat ulang halaman lalu coba lagi.",
  document_request_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  competition_frozen: UPLOADS_PAUSED_FOR_REVIEW_MESSAGE,
};

const DOCUMENT_UPLOAD_URL_ERROR_COPY: SurfaceCopy = {
  ...DOCUMENT_FILE_ERROR_COPY,
  document_request_invalid_value: RELOAD_THEN_UPLOAD_MESSAGE,
  rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
};

// On finalize a missing file means the upload never landed; on delete it means the row is gone.
const DOCUMENT_FINALIZE_ERROR_COPY: SurfaceCopy = {
  ...DOCUMENT_FILE_ERROR_COPY,
  document_request_file_not_found: "Berkas belum selesai terunggah. Unggah ulang berkas Anda.",
};

const DOCUMENT_DELETE_ERROR_COPY: SurfaceCopy = {
  ...DOCUMENT_FILE_ERROR_COPY,
  document_request_file_not_found: "Dokumen tidak ditemukan. Muat ulang halaman.",
};

const DOCUMENT_UPLOAD_URL_FALLBACK = "Gagal menyiapkan unggahan. Coba lagi.";
const DOCUMENT_FINALIZE_FALLBACK = "Gagal menyimpan dokumen. Coba lagi.";
const DOCUMENT_DELETE_FALLBACK = "Gagal menghapus dokumen. Coba lagi.";

const refusalMessage = async (
  response: Response,
  surfaceCopy: SurfaceCopy,
  fallback: string,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  return errorMessageFor(payload?.error?.code, surfaceCopy, fallback);
};

// Uploading and removing are both possible only while the request is open. Once a verdict lands
// the document is frozen — it is the evidence that verdict rests on.
const canUpload = (status: CandidateDocumentRequest["status"]): boolean =>
  status === "requested" || status === "submitted";
const canRemoveFiles = canUpload;

/**
 * The candidate's side of a document request.
 *
 * Nothing here gates anything — the registration stays active and submittable whatever the request
 * says — so the panel leads with what is being asked rather than with a warning. The reviewer's
 * reason renders as persistent page content, never a toast: it is the instruction the candidate
 * works from, so it has to survive a reload.
 */
export function CandidateDocumentRequestPanel({
  step,
  expectedUserId,
  uploadsPaused,
  requests,
}: {
  // The place of this card among the steps of the page.
  step: number;
  expectedUserId: string;
  uploadsPaused: boolean;
  requests: CandidateDocumentRequest[];
}) {
  if (requests.length === 0) return null;

  const anyClosedAtStart = requests.some(
    (request) => request.uploadsClosedAtStart && canUpload(request.status),
  );
  const footer = uploadsPaused ? (
    <StepCardNote icon="pause-circle">{UPLOADS_PAUSED_FOR_REVIEW_MESSAGE}</StepCardNote>
  ) : anyClosedAtStart ? (
    <StepCardNote icon="info">{UPLOADS_CLOSED_AT_START_MESSAGE}</StepCardNote>
  ) : undefined;

  return (
    <StepCard
      step={step}
      title="Dokumen diminta"
      headingId="document-requests-heading"
      description={
        <span className="document-request-description">
          Penyelenggara meminta dokumen untuk memastikan Anda memenuhi ketentuan lomba. Pendaftaran
          Anda tetap aktif selama proses ini.
        </span>
      }
      footer={footer}
    >
      <table className="document-table">
        <thead>
          <tr>
            <th scope="col">Dokumen</th>
            <th scope="col">Batas waktu</th>
            <th scope="col">Berkas</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        {requests.map((request) => (
          <DocumentRequestRows
            key={request.id}
            expectedUserId={expectedUserId}
            uploadsPaused={uploadsPaused}
            request={request}
          />
        ))}
      </table>
    </StepCard>
  );
}

const timeFormat = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
});

function DocumentRequestRows({
  expectedUserId,
  uploadsPaused,
  request,
}: {
  expectedUserId: string;
  uploadsPaused: boolean;
  request: CandidateDocumentRequest;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const uploadProgress = useUploadProgress();
  // Keyed by file id so the spinner stays on the control that was pressed rather than every row.
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);

  const closedAtStart = request.uploadsClosedAtStart && canUpload(request.status);
  const uploadable = canUpload(request.status) && !uploadsPaused && !closedAtStart;
  const removable = canRemoveFiles(request.status) && !uploadsPaused && !closedAtStart;

  const inputId = `document-request-${request.id}-file`;
  const headingId = `document-request-${request.id}-title`;
  const instructionsId = `document-request-${request.id}-instructions`;

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (file) {
      const problem = preValidateVerificationDocument({
        name: file.name,
        type: file.type,
        size: file.size,
      });
      if (problem) {
        addToast({ type: "error", message: problem });
        event.target.value = "";
        setSelectedFile(null);
        return;
      }
    }
    setSelectedFile(file);
  };

  const uploadFile = async () => {
    if (!selectedFile || uploadBusy) return;

    // Derived from the extension so it matches what the presigned PUT binds and what the server
    // re-derives from the bytes — the browser's own file.type can be empty.
    const contentType = mimeTypeForExtension(getFileExtension(selectedFile.name));
    if (!contentType) {
      addToast({
        type: "error",
        message: "Format tidak didukung. Unggah PDF, JPG, PNG, atau WebP.",
      });
      return;
    }

    setUploadBusy(true);
    uploadProgress.begin([selectedFile]);
    try {
      const presign = await sessionFetch(
        expectedUserId,
        `/api/v1/me/document-requests/${request.id}/files`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            originalFileName: selectedFile.name,
            contentType,
            fileSizeBytes: selectedFile.size,
          }),
        },
      );

      if (!presign.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(
            presign,
            DOCUMENT_UPLOAD_URL_ERROR_COPY,
            DOCUMENT_UPLOAD_URL_FALLBACK,
          ),
        });
        return;
      }

      const { uploadUrl, r2Key } = (await presign.json()) as { uploadUrl: string; r2Key: string };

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

      const finalize = await sessionFetch(
        expectedUserId,
        `/api/v1/me/document-requests/${request.id}/files/finalize`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ r2Key, originalFileName: selectedFile.name }),
        },
      );

      if (!finalize.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(
            finalize,
            DOCUMENT_FINALIZE_ERROR_COPY,
            DOCUMENT_FINALIZE_FALLBACK,
          ),
        });
        return;
      }

      addToast({ type: "success", message: "Dokumen berhasil diunggah." });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Unggahan gagal karena gangguan koneksi." });
    } finally {
      uploadProgress.end();
      setUploadBusy(false);
    }
  };

  // The server opens a safe type in a new tab and sends anything else as a download (DEC-0347).
  const openFile = async (fileId: string) => {
    setOpeningFileId(fileId);
    try {
      const response = await fetch(`/api/v1/me/document-requests/${request.id}/files/${fileId}`, {
        credentials: "include",
      });
      if (!response.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(response, DOCUMENT_FILE_ERROR_COPY, OPEN_FILE_FALLBACK),
        });
        return;
      }
      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: "Gagal membuka berkas karena gangguan koneksi." });
    } finally {
      setOpeningFileId(null);
    }
  };

  const removeFile = async (fileId: string, fileName: string) => {
    setDeletingFileId(fileId);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/me/document-requests/${request.id}/files/${fileId}`,
        { method: "DELETE" },
      );

      if (!response.ok) {
        addToast({
          type: "error",
          message: await refusalMessage(
            response,
            DOCUMENT_DELETE_ERROR_COPY,
            DOCUMENT_DELETE_FALLBACK,
          ),
        });
        return;
      }

      addToast({ type: "success", message: `${fileName} dihapus.` });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal menghapus dokumen karena gangguan koneksi." });
    } finally {
      setDeletingFileId(null);
    }
  };

  const hasDetail =
    request.scope === "once_per_team" ||
    (request.reviewNote !== null && request.status !== "accepted") ||
    (request.isOverdue && !uploadsPaused && !closedAtStart) ||
    uploadable;

  return (
    <tbody
      className="document-table-request"
      data-cancelled={request.status === "cancelled" || undefined}
    >
      <tr>
        <td>
          <p className="document-table-title" id={headingId}>
            {request.title}
          </p>
          {request.instructions ? (
            <p className="muted-copy" id={instructionsId}>
              {request.instructions}
            </p>
          ) : null}
        </td>
        <td>
          <span className="document-table-date">
            <LocalDate value={request.dueAt} format="shortDate" />
          </span>
          <span className="record-meta document-table-time">
            pukul{" "}
            <time dateTime={new Date(request.dueAt).toISOString()}>
              {timeFormat.format(new Date(request.dueAt))}
            </time>
          </span>
          {request.isLate ? (
            <span className="record-meta document-table-late">Dikirim setelah batas waktu</span>
          ) : null}
        </td>
        <td>
          {request.files.length === 0 ? (
            <span className="record-meta" aria-label="Belum ada berkas">
              —
            </span>
          ) : (
            <ul className="document-table-files">
              {request.files.map((file) => (
                <li key={file.id} className="file-row">
                  <span className="file-row-tile" aria-hidden="true">
                    <Icon name="file" />
                  </span>
                  <div className="file-row-text">
                    <SideScrollRow as="p" className="file-row-name">
                      {file.originalFileName}
                    </SideScrollRow>
                    <div className="file-row-actions">
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        loading={openingFileId === file.id}
                        aria-label={`Lihat ${file.originalFileName}`}
                        leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                        onClick={() => void openFile(file.id)}
                      >
                        Lihat
                      </Button>
                      {removable ? (
                        <IconButton
                          label={`Hapus ${file.originalFileName}`}
                          icon="trash"
                          variant="plain"
                          loading={deletingFileId === file.id}
                          onClick={() => void removeFile(file.id, file.originalFileName)}
                        />
                      ) : null}
                      <span className="record-meta">{formatFileSize(file.fileSizeBytes)}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </td>
        <td className="document-table-status">
          <span
            className="status-badge"
            data-status={documentRequestTone({
              status: request.displayStatus,
              reader: "candidate",
              dueAt: new Date(request.dueAt),
              now: new Date(),
            })}
          >
            {DOCUMENT_REQUEST_STATUS_LABELS[request.displayStatus]}
          </span>
        </td>
      </tr>
      {hasDetail ? (
        <tr className="document-table-detail">
          <td colSpan={4}>
            <div className="stack-sm">
              {request.scope === "once_per_team" ? (
                <p className="muted-copy">
                  Dokumen untuk seluruh tim. Setiap anggota tim dapat mengunggah, mengganti, atau
                  menghapus berkasnya.
                </p>
              ) : null}

              {/* The reviewer's reason is the instruction the candidate acts on, so it is page
                  content rather than a toast. */}
              {request.reviewNote && request.status !== "accepted" ? (
                <Feedback tone={request.status === "rejected" ? "error" : "warning"}>
                  {request.status === "rejected"
                    ? `Dokumen ditolak. Alasan: ${request.reviewNote}`
                    : `Perlu diunggah ulang. Alasan: ${request.reviewNote}`}
                </Feedback>
              ) : null}

              {request.isOverdue && !uploadsPaused && !closedAtStart ? (
                <Feedback tone="warning">
                  Batas waktu sudah lewat. Anda masih dapat mengunggah, tetapi penyelenggara sudah
                  dapat mengambil keputusan.
                </Feedback>
              ) : null}

              {uploadable ? (
                <div className="upload-row">
                  <Icon name="upload" size="sm" aria-hidden="true" />
                  <div className="upload-row-text">
                    <FormLabel htmlFor={inputId} required>
                      Lampirkan dokumen
                    </FormLabel>
                    <p className="form-help">PDF, JPG, PNG, atau WebP (maks. 10 MB).</p>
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
                    <Button
                      type="button"
                      size="sm"
                      disabled={!selectedFile}
                      loading={uploadBusy}
                      onClick={() => void uploadFile()}
                    >
                      Kirim
                    </Button>
                  </div>
                  <input
                    id={inputId}
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                    onChange={handleFileSelect}
                    className="sr-only"
                    aria-describedby={request.instructions ? instructionsId : undefined}
                  />
                </div>
              ) : null}
              <UploadProgressBar progress={uploadProgress} />
            </div>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}
