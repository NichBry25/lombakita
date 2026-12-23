"use client";

import { useState } from "react";

// A signed picture address can expire while a cached page is still served, so a picture that fails
// to load gives way to its stand-in. A new address gets its own chance to load.
export function usePictureFallback(pictureUrl: string | null) {
  const [failedPictureUrl, setFailedPictureUrl] = useState<string | null>(null);
  const shownPictureUrl = failedPictureUrl === pictureUrl ? null : pictureUrl;
  const markPictureFailed = () => setFailedPictureUrl(pictureUrl);
  return { shownPictureUrl, markPictureFailed };
}
