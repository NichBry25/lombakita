import type { UploadProgress } from "./upload-progress";

// XMLHttpRequest and not fetch, because fetch reports no upload progress. No session header and no
// credentials go out: the address is a signed request to storage.
export function sendFileToStorage({
  uploadUrl,
  contentType,
  file,
  progress,
}: {
  uploadUrl: string;
  contentType: string;
  file: File;
  progress: UploadProgress;
}): Promise<{ ok: boolean }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const rejectAsNetworkError = () => reject(new TypeError("The file did not reach storage."));
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => progress.reportSentBytes(file, event.loaded);
    request.onload = () => {
      const ok = request.status >= 200 && request.status < 300;
      resolve({ ok });
    };
    request.onerror = rejectAsNetworkError;
    request.onabort = rejectAsNetworkError;
    request.send(file);
  });
}
