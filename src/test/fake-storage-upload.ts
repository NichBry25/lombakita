import { vi } from "vitest";

type SentListener = (upload: FakeStorageUpload) => void;

// Stands in for the XMLHttpRequest that sends a file to storage. A test decides how many bytes have
// gone out and how the request ends.
export class FakeStorageUpload {
  method = "";
  url = "";
  headers: Record<string, string> = {};
  withCredentials = false;
  body: File | null = null;
  status = 0;
  upload: { onprogress: ((event: { loaded: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private readonly onSent: SentListener;

  constructor(onSent: SentListener) {
    this.onSent = onSent;
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  send(body: File) {
    this.body = body;
    this.onSent(this);
  }

  sendBytes(sentBytes: number) {
    this.upload.onprogress?.({ loaded: sentBytes });
  }

  answer(status: number) {
    this.status = status;
    this.onload?.();
  }

  breakConnection() {
    this.onerror?.();
  }
}

// Replaces XMLHttpRequest until vi.unstubAllGlobals() and returns the uploads in the order sent.
export function stubStorageUploads(onSent: SentListener = () => {}): FakeStorageUpload[] {
  const sentUploads: FakeStorageUpload[] = [];
  const recordUpload: SentListener = (upload) => {
    sentUploads.push(upload);
    onSent(upload);
  };
  vi.stubGlobal(
    "XMLHttpRequest",
    class extends FakeStorageUpload {
      constructor() {
        super(recordUpload);
      }
    },
  );
  return sentUploads;
}

// For a test whose one fetch mock answers every address: it answers the storage upload as well.
export function answerStorageUploadsWithFetch(): FakeStorageUpload[] {
  return stubStorageUploads((upload) => {
    const { method, headers, body } = upload;
    globalThis.fetch(upload.url, { method, headers, body }).then(
      (response) => upload.answer(response.status),
      () => upload.breakConnection(),
    );
  });
}
