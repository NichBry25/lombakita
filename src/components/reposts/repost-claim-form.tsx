"use client";

import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { useLanguageChangeQuestion } from "@/components/language/language-change-question";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { REPOST_CLAIM_WORDS } from "@/lib/language/words/repost-claim-words";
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

const DOCUMENT_INPUT_ID = "repost-claim-document-input";

const megabytesOf = (bytes: number): number => bytes / BYTES_PER_MEGABYTE;

const claimProblemOf = (
  action: ClaimAction | null,
  targetId: string | null,
  method: ClaimMethod | null,
  language: AppLanguage,
): string | null => {
  const { missing } = wordsIn(REPOST_CLAIM_WORDS, language);
  if (action === null) return missing.action;
  if (action === "move" && targetId === null) return missing.target;
  if (method === null) return missing.method;
  return null;
};

const outcomeTextOf = (outcome: ClaimOutcome, language: AppLanguage): string => {
  const { outcomes } = wordsIn(REPOST_CLAIM_WORDS, language);
  if (outcome === "moved") return outcomes.moved;
  if (outcome === "taken_down") return outcomes.taken_down;
  if (outcome === "disputed") return outcomes.disputed;
  return outcomes.pending;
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
  const words = useWords(REPOST_CLAIM_WORDS);
  const hasTargets = targets.length > 0;
  const options = targets.map((target) => ({
    value: target.institutionId,
    label: target.displayName,
  }));
  return (
    <FormField>
      <FormLabelText as="p" id="repost-claim-action-label" required>
        {words.actionQuestion}
      </FormLabelText>
      <div role="radiogroup" aria-labelledby="repost-claim-action-label" className="stack-sm">
        <ChoiceCard
          title={words.actions.move}
          selected={action === "move"}
          disabled={!hasTargets}
          onSelect={() => onChooseAction("move")}
        />
        <ChoiceCard
          title={words.actions.take_down}
          selected={action === "take_down"}
          onSelect={() => onChooseAction("take_down")}
        />
      </div>
      {hasTargets ? null : (
        <p className="form-help">
          <ButtonLink href={createWorkspaceHrefReturningTo(competitionId)} variant="link" size="sm">
            {words.createInstitutionFirst}
          </ButtonLink>
        </p>
      )}
      {action === "move" && hasTargets ? (
        <SelectField
          id="repost-claim-target"
          label={words.targetLabel}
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
  const words = useWords(REPOST_CLAIM_WORDS);
  if (action === null) return null;
  if (action === "move" && target === undefined) {
    return <p className="form-help">{words.chooseTargetFirst}</p>;
  }
  const address = action === "move" ? target?.workspaceUrl : repostUrl;
  return (
    <div className="stack-xs">
      <p className="form-help">{words.putAddressInBio}</p>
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
  const words = useWords(REPOST_CLAIM_WORDS);
  return (
    <FormField>
      <FormLabelText as="p" id="repost-claim-method-label" required>
        {words.proofLabel}
      </FormLabelText>
      <div role="radiogroup" aria-labelledby="repost-claim-method-label" className="stack-sm">
        {offersOrganizationEmail ? (
          <ChoiceCard
            title={words.methods.organization_email}
            selected={method === "organization_email"}
            onSelect={() => onChooseMethod("organization_email")}
          />
        ) : null}
        {offersInstagramBio ? (
          <ChoiceCard
            title={words.methods.instagram_bio}
            selected={method === "instagram_bio"}
            onSelect={() => onChooseMethod("instagram_bio")}
          />
        ) : null}
        <ChoiceCard
          title={words.methods.staff_check}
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
  const language = useLanguage();
  const claimWords = useWords(REPOST_CLAIM_WORDS);
  const words = claimWords.documents;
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
    if (!rules.mimeTypes.includes(file.type)) return words.wrongType;
    if (file.size > rules.maxBytes) return words.tooLarge(limitText);
    return null;
  };

  const uploadOne = async (file: File): Promise<number | null> => {
    const grantResponse = await sessionFetch(
      expectedUserId,
      `${claimPath}/document-upload-url`,
      jsonRequest("POST", { mimeType: file.type, sizeBytes: file.size }),
    );
    if (!grantResponse.ok) {
      setError((await toRefusal(grantResponse, words.uploadFailed, language)).message);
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
      setError(words.uploadFailed);
      return null;
    }
    const attachResponse = await sessionFetch(
      expectedUserId,
      `${claimPath}/documents`,
      jsonRequest("POST", { fileKey: grant.fileKey }),
    );
    if (!attachResponse.ok) {
      setError((await toRefusal(attachResponse, words.uploadFailed, language)).message);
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
        addToast({ type: "success", message: words.attached });
      }
    } catch {
      setError(claimWords.networkError);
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
        <h2 id="repost-claim-documents-heading">{words.heading}</h2>
        <span className="muted-copy">{words.count(count, rules.maxDocuments)}</span>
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
          aria-label={words.pickerName}
          onClick={() => fileInputRef.current?.click()}
        >
          {words.pickerButton}
        </Button>
      </div>
      <UploadProgressBar progress={uploadProgress} />
      <p className="form-help">{words.formatsHelp(limitText)}</p>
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
  const language = useLanguage();
  const words = useWords(REPOST_CLAIM_WORDS);
  const waitsForStaff = filed.outcome === "pending" || filed.outcome === "disputed";
  return (
    <div className="stack-lg">
      <Feedback tone={outcomeToneOf(filed.outcome)}>
        <p>{outcomeTextOf(filed.outcome, language)}</p>
      </Feedback>
      {filed.outcome === "moved" ? (
        <div>
          <ButtonLink href={addressInLanguage(language, repostPath)} variant="outline">
            {words.openCompetition}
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
  const language = useLanguage();
  const words = useWords(REPOST_CLAIM_WORDS);
  const { pageQuestionTitle } = useWords(LANGUAGE_SWITCH_WORDS);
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

  // Such a claim takes this page away: drawn again, as a change of the language does, it is not
  // found.
  const hasClaimClosedThisPage = filed?.outcome === "moved" || filed?.outcome === "taken_down";
  const closedClaimQuestion = hasClaimClosedThisPage
    ? { title: pageQuestionTitle, body: words.languageChangeBody, allowsChange: true }
    : null;
  // The claim on its way may be one that takes this page away, before its confirmation is shown.
  const sendingClaimQuestion = isSending
    ? { title: words.sendingLanguageTitle, body: words.sendingLanguageBody, allowsChange: false }
    : null;
  useLanguageChangeQuestion(closedClaimQuestion ?? sendingClaimQuestion);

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
      setError((await toRefusal(response, words.sendFailed, language)).message);
      return;
    }
    const body = (await response.json()) as { claimId: string; outcome: ClaimOutcome };
    setFiled({ claimId: body.claimId, outcome: body.outcome, documentCount: 0 });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = claimProblemOf(action, targetId, method, language);
    setError(problem);
    if (problem !== null) return;

    setIsSending(true);
    try {
      await sendClaim();
    } catch {
      setError(words.networkError);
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
          {words.sendButton}
        </Button>
      </div>
    </form>
  );
}
