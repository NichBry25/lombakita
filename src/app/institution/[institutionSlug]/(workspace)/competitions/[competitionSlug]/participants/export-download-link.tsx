"use client";

import { useState, type MouseEvent } from "react";
import { Icon, Spinner } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

const EXPORT_FAILED_MESSAGE = "Gagal mengunduh ekspor. Coba lagi.";

const failureMessageFrom = async (response: Response): Promise<string> => {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (body?.error?.code === HOST_IS_ENTRANT_CODE) return HOST_IS_ENTRANT_MESSAGE;
  return EXPORT_FAILED_MESSAGE;
};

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
export function ExportDownloadLink({ href, label }: { href: string; label: string }) {
  const { addToast } = useToast();
  const [isDownloading, setIsDownloading] = useState(false);

  const download = async (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      const response = await fetch(href);
      if (!response.ok) {
        const message = await failureMessageFrom(response);
        addToast({ type: "error", message });
        return;
      }
      const blob = await response.blob();
      saveBlob(blob, fileNameOf(response, `${label.toLowerCase()}.csv`));
    } catch {
      addToast({ type: "error", message: EXPORT_FAILED_MESSAGE });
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
