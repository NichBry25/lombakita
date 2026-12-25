import { useState } from "react";

export type UploadProgress = {
  begin: (files: readonly File[]) => void;
  reportSentBytes: (file: File, sentBytes: number) => void;
  end: () => void;
  subscribe: (listener: () => void) => () => void;
  // Null while no upload runs, and a whole number from 0 to 100 while one runs.
  getPercent: () => number | null;
};

// How far the upload of one form is, over the summed bytes of its files. It is held outside React
// state so that a bar inside a pop-up body can subscribe to it.
export function createUploadProgress(): UploadProgress {
  const sentBytesByFile = new Map<File, number>();
  const listeners = new Set<() => void>();
  let totalBytes = 0;
  let percent: number | null = null;

  const notifyListeners = () => {
    for (const listener of listeners) listener();
  };

  const percentOfSentBytes = (): number => {
    if (totalBytes === 0) return 0;
    const sentBytes = [...sentBytesByFile.values()].reduce((sum, bytes) => sum + bytes, 0);
    const wholePercent = Math.floor((sentBytes * 100) / totalBytes);
    return Math.min(100, wholePercent);
  };

  return {
    begin: (files) => {
      sentBytesByFile.clear();
      for (const file of files) sentBytesByFile.set(file, 0);
      totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      percent = 0;
      notifyListeners();
    },
    reportSentBytes: (file, sentBytes) => {
      if (percent === null || !sentBytesByFile.has(file)) return;
      sentBytesByFile.set(file, sentBytes);
      percent = Math.max(percent, percentOfSentBytes());
      notifyListeners();
    },
    end: () => {
      sentBytesByFile.clear();
      percent = null;
      notifyListeners();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPercent: () => percent,
  };
}

export function useUploadProgress(): UploadProgress {
  const [progress] = useState(createUploadProgress);
  return progress;
}
