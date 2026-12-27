"use client";

import { useState, type MouseEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Icon, Spinner } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { failureMessageFrom } from "@/lib/participants/host-is-entrant";
import { PARTICIPANT_LIST_WORDS } from "@/lib/language/words/participant-list-words";

// The server names the file in Content-Disposition. The fallback is only used when it does not.
const fileNameOf = (response: Response, fallback: string): string => {
  const header = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? fallback;
};

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * One export link. A press fetches the CSV and saves it, with a spinner in the icon's place until
 * the file is ready. Without JavaScript the link downloads the file directly.
 */
export function ExportDownloadLink({
  href,
  label,
  fallbackFileName,
}: {
  href: string;
  label: string;
  fallbackFileName: string;
}) {
  const { addToast } = useToast();
  const language = useLanguage();
  const failedMessage = useWords(PARTICIPANT_LIST_WORDS).exports.failed;
  const [isDownloading, setIsDownloading] = useState(false);

  const download = async (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      const response = await fetch(href);
      if (!response.ok) {
        const message = await failureMessageFrom(response, failedMessage, language);
        addToast({ type: "error", message });
        return;
      }
      const blob = await response.blob();
      saveBlob(blob, fileNameOf(response, fallbackFileName));
    } catch {
      addToast({ type: "error", message: failedMessage });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <a
      href={href}
      download
      className="ui-button"
      data-variant="link"
      data-size="sm"
      aria-busy={isDownloading || undefined}
      onClick={(event) => void download(event)}
    >
      {isDownloading ? <Spinner size="sm" /> : <Icon name="download" size="sm" />}
      <span>{label}</span>
    </a>
  );
}
