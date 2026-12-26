// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { RepostReadingControl } from "./repost-reading-control";
import type { RepostFormValues } from "./repost-form-values";

afterEach(() => {
  vi.unstubAllGlobals();
});

const readingButton = () => screen.getByRole("button", { name: "Isian AI" });

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const emptyReading = {
  proposal: {},
  checks: [],
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: true,
  websiteRead: false,
  websiteSkipReason: null,
};

const startReadingWithADocument = async () => {
  let answerReading: (response: Response) => void = () => {};
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith("/reading-document-upload-url")
      ? jsonAnswer(201, { uploadUrl: "https://storage.example.test/put", fileKey: "reading/1.pdf" })
      : new Promise<Response>((resolve) => (answerReading = resolve)),
  );
  vi.stubGlobal("fetch", fetchMock);
  const uploads = stubStorageUploads();
  const { container } = render(
    <UIPrimitivesProvider>
      <RepostReadingControl
        apiBasePath="/api/v1/reposts"
        resolveCompetitionId={async () => "repost-1"}
        expectedUserId="user-1"
        caption=""
        currentValues={{} as RepostFormValues}
        isOrganizerNameLocked={false}
        onUseValues={vi.fn()}
      />
    </UIPrimitivesProvider>,
  );
  const file = new File(["%PDF-1.4"], "panduan.pdf", { type: "application/pdf" });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  fireEvent.click(readingButton());
  await waitFor(() => expect(uploads).toHaveLength(1));
  return {
    upload: uploads[0]!,
    fetchMock,
    answerReading: (response: Response) => answerReading(response),
  };
};

describe("the progress of the document sent to the reader", () => {
  it("shows one bar while the document is sent and none while it is read", async () => {
    const { upload, fetchMock, answerReading } = await startReadingWithADocument();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(readingButton().getAttribute("aria-busy")).toBe("true");

    act(() => upload.answer(200));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(readingButton().getAttribute("aria-busy")).toBe("true");
    await act(async () => answerReading(jsonAnswer(200, emptyReading)));
  });

  it("shows no bar after a refused upload and names the refusal", async () => {
    const { upload } = await startReadingWithADocument();

    act(() => upload.answer(403));

    expect(await screen.findByText("Dokumen gagal diunggah. Coba lagi.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows no bar after a broken connection and names it", async () => {
    const { upload } = await startReadingWithADocument();

    act(() => upload.breakConnection());

    await waitFor(() => expect(readingButton().getAttribute("aria-busy")).toBeNull());
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
