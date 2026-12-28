// @vitest-environment jsdom
//
// The claim form asked in English.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  RepostClaimForm,
  type ClaimFormOpenClaim,
  type ClaimFormTarget,
} from "@/components/reposts/repost-claim-form";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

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
  vi.resetAllMocks();
});

const REPOST_PATH = "/competitions/lombakita/lomba-uji";
const WORKSPACE: ClaimFormTarget = {
  institutionId: "workspace-1",
  displayName: "Himpunan Resmi",
  workspaceUrl: "https://lombakita.test/institution/himpunan-resmi",
};
const OPEN_CLAIM: ClaimFormOpenClaim = { id: "claim-9", status: "pending", documentCount: 0 };
const MEGABYTE = 1024 * 1024;

type FormOptions = {
  language?: AppLanguage;
  targets?: ClaimFormTarget[];
  openClaim?: ClaimFormOpenClaim | null;
  maxDocuments?: number;
};

const renderForm = (options: FormOptions = {}) => {
  const { language = "en", targets = [WORKSPACE], openClaim = null, maxDocuments = 3 } = options;
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostClaimForm
              competitionId="competition-1"
              expectedUserId="claimant-1"
              targets={targets}
              repostPath={REPOST_PATH}
              repostUrl={`https://lombakita.test${REPOST_PATH}`}
              offersOrganizationEmail
              offersInstagramBio
              openClaim={openClaim}
              documentRules={{
                maxDocuments,
                maxBytes: 10 * MEGABYTE,
                mimeTypes: ["application/pdf"],
              }}
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const chooseRadio = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

const chooseTarget = () => {
  fireEvent.click(screen.getByRole("combobox", { name: /Destination institution/ }));
  fireEvent.click(screen.getByRole("option", { name: WORKSPACE.displayName }));
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const sendTakeDown = (language: AppLanguage) => {
  if (language === "en") {
    chooseRadio("Take it down");
    chooseRadio("Check by Lombakita staff, with documents");
    press("Send claim");
    return;
  }
  chooseRadio("Turunkan sekarang");
  chooseRadio("Pemeriksaan tim Lombakita dengan dokumen");
  press("Kirim klaim");
};

const pdfOf = (byteLength = 8) =>
  new File([new Uint8Array(byteLength)], "bukti.pdf", { type: "application/pdf" });

const chooseDocument = (container: HTMLElement, file: File) => {
  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  fireEvent.change(input, { target: { files: [file] } });
};

const GRANT = { uploadUrl: "https://r2.test/put?signed=1", fileKey: "doc-1" };

// Each step of an upload answers with its success unless the test replaces it.
const answerUpload = (answers: { grant?: Response; put?: Response; attach?: Response } = {}) => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/document-upload-url")) return answers.grant ?? jsonResponse(201, GRANT);
    if (url.startsWith("https://r2.test/")) {
      return answers.put ?? new Response(null, { status: 200 });
    }
    return answers.attach ?? jsonResponse(201, { documentCount: 1 });
  });
};

describe("what the form offers in English", () => {
  it("asks the action and the proof", () => {
    renderForm();

    expect(screen.getByText("What would you like to do?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Move it to my institution" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Take it down" })).toBeTruthy();
    expect(screen.getByText("Type of proof")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Organization email" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Instagram bio" })).toBeTruthy();
    expect(
      screen.getByRole("radio", { name: "Check by Lombakita staff, with documents" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send claim" })).toBeTruthy();
  });

  it("offers to create an institution first when the account runs none", () => {
    renderForm({ targets: [] });

    const link = screen.getByRole("link", {
      name: "Create an institution first, then come back to this page.",
    });
    expect(link.getAttribute("href")).toBe(
      "/institution/create?callbackUrl=%2Fklaim%2Fcompetition-1",
    );
  });

  it("asks for the destination before it shows the address for the bio", () => {
    renderForm();
    chooseRadio("Move it to my institution");
    chooseRadio("Instagram bio");

    expect(
      screen.getByText("Choose the destination institution first to see its address."),
    ).toBeTruthy();

    chooseTarget();

    expect(screen.getByText("Put this address in the bio of the source account:")).toBeTruthy();
    expect(screen.getByText(WORKSPACE.workspaceUrl)).toBeTruthy();
  });

  it("names each missing choice", () => {
    renderForm();

    press("Send claim");
    expect(screen.getByText("Choose what you would like to do.")).toBeTruthy();

    chooseRadio("Move it to my institution");
    press("Send claim");
    expect(screen.getByText("Choose the destination institution.")).toBeTruthy();

    chooseTarget();
    press("Send claim");
    expect(screen.getByText("Choose a type of proof.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("what the form says after a claim", () => {
  it.each([
    [
      "moved",
      "Lomba ini sudah dipindahkan ke institusi Anda.",
      "This competition has been moved to your institution.",
    ],
    ["taken_down", "Lomba ini sudah diturunkan.", "This competition has been taken down."],
    [
      "pending",
      "Klaim Anda menunggu pemeriksaan tim Lombakita.",
      "Your claim is waiting for a check by Lombakita staff.",
    ],
    [
      "disputed",
      "Repost ini sudah diklaim. Tim Lombakita akan memeriksa klaim Anda.",
      "This repost has already been claimed. Lombakita staff will check your claim.",
    ],
  ])("says the outcome %s in both languages", async (outcome, indonesian, english) => {
    fetchMock.mockImplementation(async () => jsonResponse(201, { claimId: "claim-1", outcome }));

    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      renderForm({ language });
      sendTakeDown(language);
      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  });

  it("links a moved claim to the English page of the competition", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { claimId: "claim-1", outcome: "moved" }));
    renderForm();
    sendTakeDown("en");

    const link = await screen.findByRole("link", { name: "Open competition" });
    expect(link.getAttribute("href")).toBe(`/en${REPOST_PATH}`);
  });

  it("offers the documents of a waiting claim", () => {
    renderForm({ openClaim: OPEN_CLAIM });

    expect(screen.getByRole("heading", { name: "Documents" })).toBeTruthy();
    expect(screen.getByText("0 of 3 documents")).toBeTruthy();
    const picker = screen.getByRole("button", { name: "Choose file to upload a document" });
    expect(picker.textContent).toBe("Choose file");
    expect(
      screen.getByText("In one of these formats: PDF, JPEG or PNG. Max. 10 MB per document."),
    ).toBeTruthy();
  });

  it("counts one document in the singular", () => {
    renderForm({ openClaim: OPEN_CLAIM, maxDocuments: 1 });

    expect(screen.getByText("0 of 1 document")).toBeTruthy();
  });
});

describe("the document upload in English", () => {
  const uploadInEnglish = (file: File = pdfOf()) => {
    const { container } = renderForm({ openClaim: OPEN_CLAIM });
    chooseDocument(container, file);
  };

  it("refuses a document of another type", async () => {
    uploadInEnglish(new File(["zip"], "bukti.zip", { type: "application/zip" }));

    expect(
      await screen.findByText("The document must be in one of these formats: PDF, JPEG or PNG."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a document that is too large", async () => {
    uploadInEnglish(pdfOf(10 * MEGABYTE + 1));

    expect(await screen.findByText("The document is larger than 10 MB.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says that the document is attached", async () => {
    answerUpload();

    uploadInEnglish();

    expect(await screen.findByText("Document attached.")).toBeTruthy();
    expect(screen.getByText("1 of 3 documents")).toBeTruthy();
  });

  it("names a failed transfer to storage", async () => {
    answerUpload({ put: new Response(null, { status: 403 }) });

    uploadInEnglish();

    expect(await screen.findByText("Could not upload the document. Try again.")).toBeTruthy();
  });

  it("names a broken connection", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    uploadInEnglish();

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it("names a broken connection when the claim is sent", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderForm();

    sendTakeDown("en");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

type Refused = {
  name: string;
  status: number;
  error: { code: string; message?: string };
  headers?: Record<string, string>;
  // Null when the code has no sentence and the answer carries none, so each control says its own.
  shown: { id: string; en: string } | null;
};

const SERVER_SENTENCE = "Kalimat dari server.";

const REFUSALS: Refused[] = [
  {
    name: "forbidden",
    status: 403,
    error: { code: "forbidden", message: SERVER_SENTENCE },
    shown: {
      id: "Anda tidak punya akses untuk mengubah repost ini.",
      en: "You do not have access to change this repost.",
    },
  },
  {
    name: "repost_not_found",
    status: 404,
    error: { code: "repost_not_found", message: SERVER_SENTENCE },
    shown: { id: "Repost tidak ditemukan.", en: "Repost not found." },
  },
  {
    name: "repost_storage_unavailable",
    status: 503,
    error: { code: "repost_storage_unavailable", message: SERVER_SENTENCE },
    shown: {
      id: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      en: "File upload is not available right now. Try again later.",
    },
  },
  {
    name: "repost_email_not_confirmed",
    status: 403,
    error: { code: "repost_email_not_confirmed", message: SERVER_SENTENCE },
    shown: {
      id: "Konfirmasi email Anda dulu sebelum melanjutkan.",
      en: "Confirm your email first before you continue.",
    },
  },
  {
    name: "host_trust_removed",
    status: 403,
    error: { code: "host_trust_removed", message: SERVER_SENTENCE },
    shown: {
      id: "Akun ini tidak bisa menambahkan lomba.",
      en: "This account cannot add competitions.",
    },
  },
  {
    name: "rate_limited",
    status: 429,
    error: { code: "rate_limited", message: SERVER_SENTENCE },
    headers: { "Retry-After": "120" },
    shown: {
      id: "Terlalu banyak permintaan. Coba lagi dalam 2 menit.",
      en: "Too many requests. Try again in 2 minutes.",
    },
  },
  {
    name: "repost_claim_email_mismatch",
    status: 422,
    error: { code: "repost_claim_email_mismatch", message: SERVER_SENTENCE },
    shown: {
      id: SERVER_SENTENCE,
      en: "The domain of your organization email does not match the website of the organizer.",
    },
  },
  {
    name: "a code without a sentence and without a message",
    status: 500,
    error: { code: "unknown_code" },
    shown: null,
  },
];

type Control = "the send button" | "the upload grant" | "the upload attach";

const FALLBACKS: Record<Control, { id: string; en: string }> = {
  "the send button": {
    id: "Klaim gagal dikirim. Coba lagi.",
    en: "Could not send the claim. Try again.",
  },
  "the upload grant": {
    id: "Dokumen gagal diunggah. Coba lagi.",
    en: "Could not upload the document. Try again.",
  },
  "the upload attach": {
    id: "Dokumen gagal diunggah. Coba lagi.",
    en: "Could not upload the document. Try again.",
  },
};

const driveRefusal = (control: Control, language: AppLanguage, refused: Refused) => {
  const answer = () => jsonResponse(refused.status, { error: refused.error }, refused.headers);
  if (control === "the send button") {
    fetchMock.mockImplementation(async () => answer());
    renderForm({ language });
    sendTakeDown(language);
    return;
  }
  answerUpload(control === "the upload grant" ? { grant: answer() } : { attach: answer() });
  const { container } = renderForm({ language, openClaim: OPEN_CLAIM });
  chooseDocument(container, pdfOf());
};

describe("every refusal in both languages", () => {
  const controls: Control[] = ["the send button", "the upload grant", "the upload attach"];

  for (const control of controls) {
    it.each(REFUSALS)(`says $name at ${control}`, async (refused) => {
      for (const language of ["id", "en"] as const) {
        driveRefusal(control, language, refused);
        const sentence = (refused.shown ?? FALLBACKS[control])[language];
        expect(await screen.findByText(sentence)).toBeTruthy();
        cleanup();
      }
    });
  }
});

describe("a claim that a new try cannot change", () => {
  const refused = (code: string) =>
    jsonResponse(409, { error: { code, message: SERVER_SENTENCE } });

  const SEND_REFUSALS: Array<[string, string]> = [
    ["repost_not_hosted", "The repost was not found."],
    ["repost_not_claimable", "This competition is already managed by its organizer."],
    [
      "repost_claim_method_unavailable",
      "This type of proof is not available for this competition.",
    ],
    [
      "repost_claim_email_mismatch",
      "The domain of your organization email does not match the website of the organizer.",
    ],
    ["repost_claim_target_invalid", "You cannot move the competition to this institution."],
    ["repost_claim_open_exists", "You already have a claim waiting for this competition."],
  ];

  it.each(SEND_REFUSALS)("says %s in the language of the page", async (code, english) => {
    for (const [language, sentence] of [
      ["id", SERVER_SENTENCE],
      ["en", english],
    ] as const) {
      fetchMock.mockImplementation(async () => refused(code));
      renderForm({ language });

      sendTakeDown(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  });

  const UPLOAD_REFUSALS: Array<[string, string]> = [
    ["repost_claim_not_open", "This claim has already been decided."],
    ["repost_claim_document_limit", "Max. 3 documents per claim."],
  ];

  it.each(UPLOAD_REFUSALS)("says %s when a document is uploaded", async (code, english) => {
    for (const [language, sentence] of [
      ["id", SERVER_SENTENCE],
      ["en", english],
    ] as const) {
      for (const step of ["grant", "attach"] as const) {
        answerUpload({ [step]: refused(code) });
        const { container } = renderForm({ language, openClaim: OPEN_CLAIM });

        chooseDocument(container, pdfOf());

        expect(await screen.findByText(sentence)).toBeTruthy();
        cleanup();
      }
    }
  });

  it.each([
    ["id", SERVER_SENTENCE],
    ["en", "Could not send the claim. Try again."],
  ] as const)("keeps a code without a sentence general in %s", async (language, sentence) => {
    fetchMock.mockImplementation(async () => refused("repost_unknown"));
    renderForm({ language });

    sendTakeDown(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", SERVER_SENTENCE],
    ["en", "Could not upload the document. Try again."],
  ] as const)(
    "keeps an upload refused without a sentence general in %s",
    async (language, sentence) => {
      answerUpload({ grant: refused("repost_unknown") });
      const { container } = renderForm({ language, openClaim: OPEN_CLAIM });

      chooseDocument(container, pdfOf());

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});
