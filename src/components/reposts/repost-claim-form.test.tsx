// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  RepostClaimForm,
  type ClaimFormOpenClaim,
  type ClaimFormTarget,
} from "@/components/reposts/repost-claim-form";
import { answerStorageUploadsWithFetch, stubStorageUploads } from "@/test/fake-storage-upload";

vi.mock("next/navigation", () => ({
  usePathname: () => "/klaim/competition-1",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  answerStorageUploadsWithFetch();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const COMPETITION_ID = "competition-1";
const CLAIMANT_ID = "claimant-1";
const EXPECTED_USER_HEADER = "x-expected-user-id";
const REPOST_PATH = "/competitions/lombakita/lomba-uji";
const REPOST_URL = `https://lombakita.test${REPOST_PATH}`;
const CLAIMS_URL = `/api/v1/reposts/${COMPETITION_ID}/claims`;
const WORKSPACE: ClaimFormTarget = {
  institutionId: "workspace-1",
  displayName: "Himpunan Resmi",
  workspaceUrl: "https://lombakita.test/institution/himpunan-resmi",
};
const DOCUMENT_RULES = {
  maxDocuments: 3,
  maxBytes: 10 * 1024 * 1024,
  mimeTypes: ["application/pdf", "image/jpeg", "image/png"],
};

type FormOptions = {
  targets?: ClaimFormTarget[];
  offersOrganizationEmail?: boolean;
  offersInstagramBio?: boolean;
  openClaim?: ClaimFormOpenClaim | null;
};

const renderForm = (options: FormOptions = {}) => {
  const {
    targets = [WORKSPACE],
    offersOrganizationEmail = true,
    offersInstagramBio = true,
    openClaim = null,
  } = options;
  return render(
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <PageTransitionProvider>
          <RepostClaimForm
            competitionId={COMPETITION_ID}
            expectedUserId={CLAIMANT_ID}
            targets={targets}
            repostPath={REPOST_PATH}
            repostUrl={REPOST_URL}
            offersOrganizationEmail={offersOrganizationEmail}
            offersInstagramBio={offersInstagramBio}
            openClaim={openClaim}
            documentRules={DOCUMENT_RULES}
          />
        </PageTransitionProvider>
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>,
  );
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const chooseRadio = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

const chooseTarget = () => {
  fireEvent.click(screen.getByRole("combobox", { name: /Institusi tujuan/ }));
  fireEvent.click(screen.getByRole("option", { name: WORKSPACE.displayName }));
};

const submit = () => fireEvent.click(screen.getByRole("button", { name: "Kirim klaim" }));

const headerOf = (callIndex: number): string | null => {
  const [, init] = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return new Headers(init.headers).get(EXPECTED_USER_HEADER);
};

const urlOf = (callIndex: number): string => String(fetchMock.mock.calls[callIndex]![0]);

const bodyOf = (callIndex: number): Record<string, unknown> => {
  const [, init] = fetchMock.mock.calls[callIndex] as [string, RequestInit];
  return JSON.parse(String(init.body));
};

describe("what the form offers", () => {
  it("offers both actions and every method the repost supports", () => {
    renderForm();

    expect(screen.getByRole("radio", { name: "Pindahkan ke institusi saya" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Turunkan sekarang" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Email organisasi" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Bio Instagram" })).toBeTruthy();
    expect(
      screen.getByRole("radio", { name: "Pemeriksaan tim Lombakita dengan dokumen" }),
    ).toBeTruthy();
  });

  it("offers only the staff check when the repost supports no other method", () => {
    renderForm({ offersOrganizationEmail: false, offersInstagramBio: false });

    expect(screen.queryByRole("radio", { name: "Email organisasi" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Bio Instagram" })).toBeNull();
    expect(
      screen.getByRole("radio", { name: "Pemeriksaan tim Lombakita dengan dokumen" }),
    ).toBeTruthy();
  });

  it("disables the move and links to workspace creation when the account runs no workspace", () => {
    renderForm({ targets: [] });

    const move = screen.getByRole("radio", { name: "Pindahkan ke institusi saya" });
    expect((move as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByRole("link", { name: "Buat institusi dulu, lalu kembali ke halaman ini." }),
    ).toBeTruthy();
  });

  it("links the workspace create page back to this claim", () => {
    renderForm({ targets: [] });

    const link = screen.getByRole("link", {
      name: "Buat institusi dulu, lalu kembali ke halaman ini.",
    });
    const claimPagePath = `/klaim/${COMPETITION_ID}`;
    expect(link.getAttribute("href")).toBe(
      `/institution/create?callbackUrl=${encodeURIComponent(claimPagePath)}`,
    );
  });

  it("asks for the target workspace after the move is chosen", () => {
    renderForm();
    expect(screen.queryByRole("combobox", { name: /Institusi tujuan/ })).toBeNull();

    chooseRadio("Pindahkan ke institusi saya");

    expect(screen.getByRole("combobox", { name: /Institusi tujuan/ })).toBeTruthy();
  });

  it("shows the workspace address for a move and the repost address for a take down", () => {
    renderForm();
    chooseRadio("Pindahkan ke institusi saya");
    chooseTarget();
    chooseRadio("Bio Instagram");

    expect(screen.getByText(WORKSPACE.workspaceUrl)).toBeTruthy();

    chooseRadio("Turunkan sekarang");

    expect(screen.getByText(REPOST_URL)).toBeTruthy();
    expect(screen.queryByText(WORKSPACE.workspaceUrl)).toBeNull();
  });
});

describe("sending a claim", () => {
  it("refuses to send before an action, a target and a method are chosen", () => {
    renderForm();

    submit();
    expect(screen.getByText("Pilih apa yang ingin Anda lakukan.")).toBeTruthy();

    chooseRadio("Pindahkan ke institusi saya");
    submit();
    expect(screen.getByText("Pilih institusi tujuan.")).toBeTruthy();

    chooseTarget();
    submit();
    expect(screen.getByText("Pilih bukti.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the move with the target and the expected user header", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { claimId: "claim-1", outcome: "moved" }));
    renderForm();
    chooseRadio("Pindahkan ke institusi saya");
    chooseTarget();
    chooseRadio("Email organisasi");

    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(urlOf(0)).toBe(CLAIMS_URL);
    expect(headerOf(0)).toBe(CLAIMANT_ID);
    expect(bodyOf(0)).toEqual({
      method: "organization_email",
      claimAction: "move",
      targetInstitutionId: WORKSPACE.institutionId,
    });
  });

  it("sends a take down with no target", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { claimId: "claim-1", outcome: "taken_down" }));
    renderForm();
    chooseRadio("Turunkan sekarang");
    chooseRadio("Pemeriksaan tim Lombakita dengan dokumen");

    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(bodyOf(0)).toEqual({
      method: "staff_check",
      claimAction: "take_down",
      targetInstitutionId: null,
    });
  });

  it("shows the sentence the server refused with and keeps the form", async () => {
    const message = "Domain email organisasi Anda tidak cocok dengan situs penyelenggara.";
    fetchMock.mockResolvedValue(
      jsonResponse(422, { error: { code: "repost_claim_email_mismatch", message } }),
    );
    renderForm();
    chooseRadio("Turunkan sekarang");
    chooseRadio("Email organisasi");

    submit();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kirim klaim" })).toBeTruthy();
  });
});

describe("what the form says after a claim", () => {
  const sendAndSettle = async (outcome: string) => {
    fetchMock.mockResolvedValue(jsonResponse(201, { claimId: "claim-1", outcome }));
    renderForm();
    chooseRadio("Turunkan sekarang");
    chooseRadio("Pemeriksaan tim Lombakita dengan dokumen");
    submit();
  };

  it("says the repost was moved and links to it", async () => {
    await sendAndSettle("moved");

    expect(await screen.findByText("Lomba ini sudah dipindahkan ke institusi Anda.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Buka lomba" }).getAttribute("href")).toBe(REPOST_PATH);
    expect(screen.queryByRole("button", { name: "Unggah dokumen" })).toBeNull();
  });

  it("says the repost was taken down", async () => {
    await sendAndSettle("taken_down");

    expect(await screen.findByText("Lomba ini sudah diturunkan.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unggah dokumen" })).toBeNull();
  });

  it("says the claim waits for staff and offers the document upload", async () => {
    await sendAndSettle("pending");

    expect(await screen.findByText("Klaim Anda menunggu pemeriksaan tim Lombakita.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unggah dokumen" })).toBeTruthy();
  });

  it("says the repost was already claimed and offers the document upload", async () => {
    await sendAndSettle("disputed");

    expect(
      await screen.findByText("Repost ini sudah diklaim. Tim Lombakita akan memeriksa klaim Anda."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unggah dokumen" })).toBeTruthy();
  });

  it("shows an open claim instead of the form", () => {
    renderForm({ openClaim: { id: "claim-9", status: "pending", documentCount: 2 } });

    expect(screen.getByText("Klaim Anda menunggu pemeriksaan tim Lombakita.")).toBeTruthy();
    expect(screen.getByText("2 dari 3 dokumen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kirim klaim" })).toBeNull();
  });
});

describe("the document upload", () => {
  const documentInput = (container: HTMLElement) =>
    container.querySelector<HTMLInputElement>("input[type=file]")!;

  it("sends the expected user header on the grant and the attach and counts the document", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/document-upload-url")) {
        return jsonResponse(201, {
          uploadUrl: "https://r2.test/put?signed=1",
          fileKey: "repost-claims/claimant-1/claim-9/doc.pdf",
        });
      }
      if (url.startsWith("https://r2.test/")) return new Response(null, { status: 200 });
      return jsonResponse(201, { documentCount: 3 });
    });
    const { container } = renderForm({
      openClaim: { id: "claim-9", status: "pending", documentCount: 2 },
    });
    const file = new File(["pdf"], "bukti.pdf", { type: "application/pdf" });

    fireEvent.change(documentInput(container), { target: { files: [file] } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const claimPath = `/api/v1/reposts/${COMPETITION_ID}/claims/claim-9`;
    expect(urlOf(0)).toBe(`${claimPath}/document-upload-url`);
    expect(headerOf(0)).toBe(CLAIMANT_ID);
    expect(urlOf(1)).toBe("https://r2.test/put?signed=1");
    expect(urlOf(2)).toBe(`${claimPath}/documents`);
    expect(headerOf(2)).toBe(CLAIMANT_ID);
    expect(bodyOf(2)).toEqual({ fileKey: "repost-claims/claimant-1/claim-9/doc.pdf" });
    expect(await screen.findByText("3 dari 3 dokumen")).toBeTruthy();
  });

  it("refuses a file of another type before any request", async () => {
    const { container } = renderForm({
      openClaim: { id: "claim-9", status: "pending", documentCount: 0 },
    });
    const file = new File(["zip"], "bukti.zip", { type: "application/zip" });

    fireEvent.change(documentInput(container), { target: { files: [file] } });

    expect(await screen.findByText("Dokumen harus berupa PDF, JPEG, atau PNG.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("disables the upload when the claim already holds the most documents", () => {
    renderForm({ openClaim: { id: "claim-9", status: "pending", documentCount: 3 } });

    const upload = screen.getByRole("button", { name: "Unggah dokumen" });
    expect((upload as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the progress of the document upload", () => {
  const startSendingTwoDocuments = async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/document-upload-url")
        ? jsonResponse(201, { uploadUrl: "https://r2.test/put?signed=1", fileKey: "doc-1" })
        : jsonResponse(201, { documentCount: 1 }),
    );
    const uploads = stubStorageUploads();
    const { container } = renderForm({
      openClaim: { id: "claim-9", status: "pending", documentCount: 0 },
    });
    const files = [30, 70].map(
      (byteLength) =>
        new File([new Uint8Array(byteLength)], `bukti-${byteLength}.pdf`, {
          type: "application/pdf",
        }),
    );
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    fireEvent.change(input, { target: { files } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    return uploads;
  };

  const uploadButton = () => screen.getByRole("button", { name: "Unggah dokumen" });

  const percentShown = () => screen.getByRole("progressbar").getAttribute("aria-valuenow");

  it("shows one bar over the bytes of all the chosen documents until the last is sent", async () => {
    const uploads = await startSendingTwoDocuments();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(uploadButton().getAttribute("aria-busy")).toBe("true");

    act(() => uploads[0]!.sendBytes(30));
    expect(percentShown()).toBe("30");

    act(() => uploads[0]!.answer(200));
    await waitFor(() => expect(uploads).toHaveLength(2));
    act(() => uploads[1]!.sendBytes(35));
    expect(percentShown()).toBe("65");

    act(() => uploads[1]!.answer(200));
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("shows no bar after a refused upload and names the refusal", async () => {
    const uploads = await startSendingTwoDocuments();

    act(() => uploads[0]!.answer(403));

    expect(await screen.findByText("Dokumen gagal diunggah. Coba lagi.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
