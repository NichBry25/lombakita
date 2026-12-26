"use client";

import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ButtonLink,
  ChoiceCard,
  Feedback,
  FormError,
  FormField,
  FormLabelText,
  Icon,
  SelectField,
  UploadProgressBar,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";

type ClaimAction = "move" | "take_down";
type ClaimMethod = "organization_email" | "instagram_bio" | "staff_check";
type ClaimOutcome = "moved" | "taken_down" | "pending" | "disputed";

export type ClaimFormTarget = { institutionId: string; displayName: string; workspaceUrl: string };

export type ClaimFormOpenClaim = {
  id: string;
  status: "pending" | "disputed";
  documentCount: number;
};

export type ClaimDocumentRules = {
  maxDocuments: number;
  maxBytes: number;
  mimeTypes: string[];
};

type RepostClaimFormProps = {
  competitionId: string;
  expectedUserId: string;
  targets: ClaimFormTarget[];
  repostPath: string;
  repostUrl: string;
  offersOrganizationEmail: boolean;
  offersInstagramBio: boolean;
  openClaim: ClaimFormOpenClaim | null;
  documentRules: ClaimDocumentRules;
};

type FiledClaim = { claimId: string; outcome: ClaimOutcome; documentCount: number };

const CREATE_WORKSPACE_PATH = "/institution/create";

const createWorkspaceHrefReturningTo = (competitionId: string): string => {
  const claimPagePath = `/klaim/${competitionId}`;
  return `${CREATE_WORKSPACE_PATH}?callbackUrl=${encodeURIComponent(claimPagePath)}`;
};
const BYTES_PER_MEGABYTE = 1024 * 1024;

const MOVED_TEXT = "Lomba ini sudah dipindahkan ke institusi Anda.";
const TAKEN_DOWN_TEXT = "Lomba ini sudah diturunkan.";
const PENDING_TEXT = "Klaim Anda menunggu pemeriksaan tim Lombakita.";
const DISPUTED_TEXT = "Repost ini sudah diklaim. Tim Lombakita akan memeriksa klaim Anda.";

const SEND_FALLBACK = "Klaim gagal dikirim. Coba lagi.";
const UPLOAD_FALLBACK = "Dokumen gagal diunggah. Coba lagi.";
const ACTION_MISSING_MESSAGE = "Pilih apa yang ingin Anda lakukan.";
const TARGET_MISSING_MESSAGE = "Pilih institusi tujuan.";
const METHOD_MISSING_MESSAGE = "Pilih bukti.";

const DOCUMENT_INPUT_ID = "repost-claim-document-input";

const megabytesOf = (bytes: number): number => bytes / BYTES_PER_MEGABYTE;

const claimProblemOf = (
  action: ClaimAction | null,
  targetId: string | null,
  method: ClaimMethod | null,
): string | null => {
  if (action === null) return ACTION_MISSING_MESSAGE;
  if (action === "move" && targetId === null) return TARGET_MISSING_MESSAGE;
  if (method === null) return METHOD_MISSING_MESSAGE;
  return null;
};

const outcomeTextOf = (outcome: ClaimOutcome): string => {
  if (outcome === "moved") return MOVED_TEXT;
  if (outcome === "taken_down") return TAKEN_DOWN_TEXT;
  if (outcome === "disputed") return DISPUTED_TEXT;
  return PENDING_TEXT;
};

const outcomeToneOf = (outcome: ClaimOutcome): "success" | "info" | "warning" => {
  if (outcome === "moved" || outcome === "taken_down") return "success";
  if (outcome === "disputed") return "warning";
  return "info";
};

function ActionChoice({
  competitionId,
  action,
  onChooseAction,
  targets,
  targetId,
  onChooseTarget,
}: {
  competitionId: string;
  action: ClaimAction | null;
  onChooseAction: (action: ClaimAction) => void;
  targets: ClaimFormTarget[];
  targetId: string | null;
  onChooseTarget: (targetId: string) => void;
}) {
  const hasTargets = targets.length > 0;
  const options = targets.map((target) => ({
    value: target.institutionId,
    label: target.displayName,
  }));
  return (
    <FormField>
      <FormLabelText as="p" id="repost-claim-action-label" required>
        Apa yang ingin Anda lakukan?
      </FormLabelText>
      <div role="radiogroup" aria-labelledby="repost-claim-action-label" className="stack-sm">
        <ChoiceCard
          title="Pindahkan ke institusi saya"
          selected={action === "move"}
          disabled={!hasTargets}
          onSelect={() => onChooseAction("move")}
        />
        <ChoiceCard
          title="Turunkan sekarang"
          selected={action === "take_down"}
          onSelect={() => onChooseAction("take_down")}
        />
      </div>
      {hasTargets ? null : (
        <p className="form-help">
          <ButtonLink href={createWorkspaceHrefReturningTo(competitionId)} variant="link" size="sm">
            Buat institusi dulu, lalu kembali ke halaman ini.
          </ButtonLink>
        </p>
      )}
      {action === "move" && hasTargets ? (
        <SelectField
          id="repost-claim-target"
          label="Institusi tujuan"
          options={options}
          value={targetId ?? ""}
          onChange={onChooseTarget}
          required
        />
      ) : null}
    </FormField>
  );
}

function BioAddress({
  action,
  target,
  repostUrl,
}: {
  action: ClaimAction | null;
  target: ClaimFormTarget | undefined;
  repostUrl: string;
}) {
  if (action === null) return null;
  if (action === "move" && target === undefined) {
    return <p className="form-help">Pilih institusi tujuan dulu untuk melihat alamatnya.</p>;
  }
  const address = action === "move" ? target?.workspaceUrl : repostUrl;
  return (
    <div className="stack-xs">
      <p className="form-help">Taruh alamat ini di bio akun sumber:</p>
      <p className="data-text">{address}</p>
    </div>
  );
}

function MethodChoice({
  method,
  onChooseMethod,
  offersOrganizationEmail,
  offersInstagramBio,
  bioAddress,
}: {
  method: ClaimMethod | null;
  onChooseMethod: (method: ClaimMethod) => void;
  offersOrganizationEmail: boolean;
  offersInstagramBio: boolean;
  bioAddress: ReactNode;
}) {
  return (
    <FormField>
      <FormLabelText as="p" id="repost-claim-method-label" required>
        Bukti
      </FormLabelText>
      <div role="radiogroup" aria-labelledby="repost-claim-method-label" className="stack-sm">
        {offersOrganizationEmail ? (
          <ChoiceCard
            title="Email organisasi"
            selected={method === "organization_email"}
            onSelect={() => onChooseMethod("organization_email")}
          />
        ) : null}
        {offersInstagramBio ? (
          <ChoiceCard
            title="Bio Instagram"
            selected={method === "instagram_bio"}
            onSelect={() => onChooseMethod("instagram_bio")}
          />
        ) : null}
        <ChoiceCard
          title="Pemeriksaan tim Lombakita"
          selected={method === "staff_check"}
          onSelect={() => onChooseMethod("staff_check")}
        />
      </div>
      {method === "instagram_bio" ? bioAddress : null}
    </FormField>
  );
}

function DocumentUpload({
  competitionId,
  claimId,
  expectedUserId,
  initialCount,
  rules,
}: {
  competitionId: string;
  claimId: string;
  expectedUserId: string;
  initialCount: number;
  rules: ClaimDocumentRules;
}) {
  const { addToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [count, setCount] = useState(initialCount);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const uploadProgress = useUploadProgress();
  const isFull = count >= rules.maxDocuments;
  const claimPath = `/api/v1/reposts/${competitionId}/claims/${claimId}`;
  const limitText = `${megabytesOf(rules.maxBytes)} MB`;

  const fileRefusalOf = (file: File): string | null => {
    if (!rules.mimeTypes.includes(file.type)) return "Dokumen harus berupa PDF, JPEG, atau PNG.";
    if (file.size > rules.maxBytes) return `Ukuran dokumen melebihi ${limitText}.`;
    return null;
  };

  const uploadOne = async (file: File): Promise<number | null> => {
    const grantResponse = await sessionFetch(
      expectedUserId,
      `${claimPath}/document-upload-url`,
      jsonRequest("POST", { mimeType: file.type, sizeBytes: file.size }),
    );
    if (!grantResponse.ok) {
      setError((await toRefusal(grantResponse, UPLOAD_FALLBACK, undefined, "id")).message);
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
    const attachResponse = await sessionFetch(
      expectedUserId,
      `${claimPath}/documents`,
      jsonRequest("POST", { fileKey: grant.fileKey }),
    );
    if (!attachResponse.ok) {
      setError((await toRefusal(attachResponse, UPLOAD_FALLBACK, undefined, "id")).message);
      return null;
    }
    const attached = (await attachResponse.json()) as { documentCount: number };
    return attached.documentCount;
  };

  const uploadFiles = async (files: File[]) => {
    setError(null);
    setIsUploading(true);
    uploadProgress.begin(files);
    try {
      for (const file of files) {
        const refusal = fileRefusalOf(file);
        if (refusal) {
          setError(refusal);
          return;
        }
        const documentCount = await uploadOne(file);
        if (documentCount === null) return;
        setCount(documentCount);
        addToast({ type: "success", message: "Dokumen terlampir." });
      }
    } catch {
      setError(NETWORK_ERROR_MESSAGE);
    } finally {
      uploadProgress.end();
      setIsUploading(false);
    }
  };

  const chooseFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) void uploadFiles(files);
  };

  return (
    <section className="content-section stack-md" aria-labelledby="repost-claim-documents-heading">
      <div className="section-heading">
        <h2 id="repost-claim-documents-heading">Dokumen</h2>
        <span className="muted-copy">{`${count} dari ${rules.maxDocuments} dokumen`}</span>
      </div>
      <input
        id={DOCUMENT_INPUT_ID}
        ref={fileInputRef}
        type="file"
        hidden
        multiple
        accept={rules.mimeTypes.join(",")}
        onChange={chooseFiles}
      />
      <div className="cluster">
        <Button
          variant="outline"
          leadingIcon={<Icon name="upload" />}
          loading={isUploading}
          disabled={isFull}
          aria-label="Unggah dokumen"
          onClick={() => fileInputRef.current?.click()}
        >
          Unggah
        </Button>
      </div>
      <UploadProgressBar progress={uploadProgress} />
      <p className="form-help">{`PDF, JPEG, atau PNG, maksimal ${limitText} per dokumen.`}</p>
      {error ? <FormError id="repost-claim-document-error">{error}</FormError> : null}
    </section>
  );
}

function FiledClaimPanel({
  filed,
  competitionId,
  expectedUserId,
  repostPath,
  documentRules,
}: {
  filed: FiledClaim;
  competitionId: string;
  expectedUserId: string;
  repostPath: string;
  documentRules: ClaimDocumentRules;
}) {
  const waitsForStaff = filed.outcome === "pending" || filed.outcome === "disputed";
  return (
    <div className="stack-lg">
      <Feedback tone={outcomeToneOf(filed.outcome)}>
        <p>{outcomeTextOf(filed.outcome)}</p>
      </Feedback>
      {filed.outcome === "moved" ? (
        <div>
          <ButtonLink href={repostPath} variant="outline">
            Buka lomba
          </ButtonLink>
        </div>
      ) : null}
      {waitsForStaff ? (
        <DocumentUpload
          competitionId={competitionId}
          claimId={filed.claimId}
          expectedUserId={expectedUserId}
          initialCount={filed.documentCount}
          rules={documentRules}
        />
      ) : null}
    </div>
  );
}

export function RepostClaimForm({
  competitionId,
  expectedUserId,
  targets,
  repostPath,
  repostUrl,
  offersOrganizationEmail,
  offersInstagramBio,
  openClaim,
  documentRules,
}: RepostClaimFormProps) {
  const [action, setAction] = useState<ClaimAction | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [method, setMethod] = useState<ClaimMethod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [filed, setFiled] = useState<FiledClaim | null>(
    openClaim
      ? { claimId: openClaim.id, outcome: openClaim.status, documentCount: openClaim.documentCount }
      : null,
  );
  const chosenTarget = targets.find((target) => target.institutionId === targetId);

  if (filed !== null) {
    return (
      <FiledClaimPanel
        filed={filed}
        competitionId={competitionId}
        expectedUserId={expectedUserId}
        repostPath={repostPath}
        documentRules={documentRules}
      />
    );
  }

  const sendClaim = async () => {
    const response = await sessionFetch(
      expectedUserId,
      `/api/v1/reposts/${competitionId}/claims`,
      jsonRequest("POST", {
        method,
        claimAction: action,
        targetInstitutionId: action === "move" ? targetId : null,
      }),
    );
    if (!response.ok) {
      setError((await toRefusal(response, SEND_FALLBACK, undefined, "id")).message);
      return;
    }
    const body = (await response.json()) as { claimId: string; outcome: ClaimOutcome };
    setFiled({ claimId: body.claimId, outcome: body.outcome, documentCount: 0 });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = claimProblemOf(action, targetId, method);
    setError(problem);
    if (problem !== null) return;

    setIsSending(true);
    try {
      await sendClaim();
    } catch {
      setError(NETWORK_ERROR_MESSAGE);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form noValidate className="content-section stack-lg" onSubmit={submit}>
      <ActionChoice
        competitionId={competitionId}
        action={action}
        onChooseAction={setAction}
        targets={targets}
        targetId={targetId}
        onChooseTarget={setTargetId}
      />
      <MethodChoice
        method={method}
        onChooseMethod={setMethod}
        offersOrganizationEmail={offersOrganizationEmail}
        offersInstagramBio={offersInstagramBio}
        bioAddress={<BioAddress action={action} target={chosenTarget} repostUrl={repostUrl} />}
      />
      {error ? <FormError id="repost-claim-error">{error}</FormError> : null}
      <div>
        <Button type="submit" variant="primary" loading={isSending}>
          Kirim klaim
        </Button>
      </div>
    </form>
  );
}
