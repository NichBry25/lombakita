// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createUploadProgress, useUploadProgress } from "./upload-progress";

const fileOf = (byteLength: number) => new File([new Uint8Array(byteLength)], `${byteLength}.pdf`);

describe("the progress of an upload", () => {
  it("gives no percent while no upload runs", () => {
    expect(createUploadProgress().getPercent()).toBeNull();
  });

  it("gives the sent bytes of all files over their summed size", () => {
    const progress = createUploadProgress();
    const [small, large] = [fileOf(30), fileOf(70)];
    progress.begin([small, large]);
    expect(progress.getPercent()).toBe(0);

    progress.reportSentBytes(small, 30);
    expect(progress.getPercent()).toBe(30);

    progress.reportSentBytes(large, 70);
    expect(progress.getPercent()).toBe(100);
  });

  it("rounds the percent down", () => {
    const progress = createUploadProgress();
    const file = fileOf(3);
    progress.begin([file]);

    progress.reportSentBytes(file, 2);

    expect(progress.getPercent()).toBe(66);
  });

  it("does not go lower within one upload", () => {
    const progress = createUploadProgress();
    const file = fileOf(100);
    progress.begin([file]);
    progress.reportSentBytes(file, 60);

    progress.reportSentBytes(file, 10);

    expect(progress.getPercent()).toBe(60);
  });

  it("stays at 100 when more bytes than the size are reported", () => {
    const progress = createUploadProgress();
    const file = fileOf(30);
    progress.begin([file]);

    progress.reportSentBytes(file, 45);

    expect(progress.getPercent()).toBe(100);
  });

  it("gives 0 for files of zero bytes", () => {
    const progress = createUploadProgress();
    const empty = fileOf(0);
    progress.begin([empty]);
    expect(progress.getPercent()).toBe(0);

    progress.reportSentBytes(empty, 0);

    expect(progress.getPercent()).toBe(0);
  });

  it("counts nothing for a file that the upload did not begin with", () => {
    const progress = createUploadProgress();
    progress.begin([fileOf(10)]);

    progress.reportSentBytes(fileOf(10), 10);

    expect(progress.getPercent()).toBe(0);
  });

  it("gives no percent after the end and 0 on the next begin", () => {
    const progress = createUploadProgress();
    const file = fileOf(10);
    progress.begin([file]);
    progress.reportSentBytes(file, 10);

    progress.end();
    expect(progress.getPercent()).toBeNull();

    progress.begin([file]);
    expect(progress.getPercent()).toBe(0);
  });

  it("tells a listener of every change until the listener leaves", () => {
    const progress = createUploadProgress();
    const file = fileOf(10);
    const listener = vi.fn();
    const leave = progress.subscribe(listener);

    progress.begin([file]);
    progress.reportSentBytes(file, 5);
    progress.end();
    expect(listener).toHaveBeenCalledTimes(3);

    leave();
    progress.begin([file]);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("gives a component the same object for its whole life", () => {
    const { result, rerender } = renderHook(() => useUploadProgress());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
