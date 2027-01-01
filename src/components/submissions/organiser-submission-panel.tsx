"use client";

import { useState } from "react";
import { Button, Icon, IconButton, SideScrollRow, TextWithLinks } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";
import { formatFileSize } from "@/lib/text/format-file-size";
import { failureMessageFrom } from "@/lib/participants/host-is-entrant";
import {
  readErrorCode,
  resolveSessionMismatchMessage,
  sessionFetch,
} from "@/lib/session/session-fetch";

export type OrganiserSubmissionView = {
  fileName: string;
  fileErased: boolean;
  description: string | null;
  fileSizeBytes: number | null;
  version: number;
  submittedAt: string;
  canRenderInline: boolean;
};

type PanelProps = {
  expectedUserId: string;
  institutionSlug: string;
  competitionId: string;
  registrationId: string;
  submission: OrganiserSubmissionView | null;
};

/**
 * The submitted work, on one participant's review page.
 *
 * The file shown is the current version: the participant may replace it until the entry window
 * closes, and the last upload is the one that counts.
 */
export function OrganiserSubmissionPanel({
  expectedUserId,
  institutionSlug,
  competitionId,
  registrationId,
  submission,
}: PanelProps) {
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(RESULT_FORM_WORDS).submission;
  const [pending, setPending] = useState<"inline" | "attachment" | null>(null);
  const fileName = submission === null ? "" : shownStoredText(submission.fileName, language);

  const openFile = async (disposition: "inline" | "attachment") => {
    setPending(disposition);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/submission/file?disposition=${disposition}`,
      );

      if (!response.ok) {
        const code = await readErrorCode(response);
        const fallback = resolveSessionMismatchMessage(code, words.openFailed, language);
        const message = await failureMessageFrom(response, fallback, language);
        addToast({ type: "error", message });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: words.openConnectionFailed });
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="page-card">
      <div className="page-card-head">
        <h2>{words.heading}</h2>
        {submission === null ? null : (
          <span className="page-card-head-action">
            <span className="status-badge" data-status="open">
              {words.uploadedStatus}
            </span>
          </span>
        )}
      </div>

      {submission === null ? (
        <p className="muted-copy">{words.none}</p>
      ) : (
        <div className="file-row">
          <span className="file-row-tile" aria-hidden="true">
            <Icon name="file" />
          </span>
          <div className="file-row-text">
            <SideScrollRow as="p" className="file-row-name">
              {fileName}
            </SideScrollRow>
            <div className="file-row-actions">
              {submission.canRenderInline && !submission.fileErased ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  loading={pending === "inline"}
                  aria-label={words.viewFileName(fileName)}
                  leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                  onClick={() => void openFile("inline")}
                >
                  {words.viewButton}
                </Button>
              ) : null}
              {submission.fileErased ? null : (
                <IconButton
                  icon="download"
                  variant="outline"
                  label={words.downloadFileName(fileName)}
                  tooltip={words.downloadButton}
                  loading={pending === "attachment"}
                  onClick={() => void openFile("attachment")}
                />
              )}
              <span className="record-meta">
                {submission.fileSizeBytes != null
                  ? `${formatFileSize(submission.fileSizeBytes)} · `
                  : ""}
                {words.versionUploadedLead(submission.version)}{" "}
                <span className="data-text">
                  <LocalDate value={submission.submittedAt} format="shortDateTime" />
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
      {submission?.description ? (
        <div className="stack-xs">
          <h3 className="form-label submission-description-label">{words.descriptionHeading}</h3>
          <TextWithLinks className="submission-description" text={submission.description} />
        </div>
      ) : null}
    </section>
  );
}
