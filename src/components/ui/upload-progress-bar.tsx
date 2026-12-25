"use client";

import { useSyncExternalStore } from "react";
import { useLanguage } from "@/components/language/language-context";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import type { UploadProgress } from "@/lib/media/upload-progress";

const noPercentOnTheServer = () => null;

// Draws nothing while no upload runs. It subscribes itself, so it also moves inside a pop-up body.
export function UploadProgressBar({ progress }: { progress: UploadProgress }) {
  const language = useLanguage();
  const percent = useSyncExternalStore(
    progress.subscribe,
    progress.getPercent,
    noPercentOnTheServer,
  );
  if (percent === null) return null;
  return (
    <div
      className="upload-progress-bar"
      role="progressbar"
      aria-label={UI_WORDS[language].uploadProgress.barName}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span
        className="upload-progress-bar-fill"
        style={{ transform: `translateX(${percent - 100}%)` }}
      />
    </div>
  );
}
