// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, act, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  OrganiserDocumentRequestPanel,
  type OrganiserDocumentRequest,
} from "./organiser-document-request-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const REQUEST: OrganiserDocumentRequest = {
  id: "req-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: "2030-01-01T00:00:00.000Z",
  status: "submitted",
  displayStatus: "submitted",
  isOverdue: false,
  isLate: false,
  reviewNote: null,
  revisionCount: 0,
  files: [],
};

const showPanel = (
  language: AppLanguage,
  props: Partial<Parameters<typeof OrganiserDocumentRequestPanel>[0]> = {},
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <OrganiserDocumentRequestPanel
          expectedUserId="user_1"
          institutionSlug="inst-1"
          competitionId="comp-1"
          registrationId="reg-1"
          requests={[REQUEST]}
          {...props}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const answerWith = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(answer));

const refuseWith = (code: string) =>
  answerWith(async () => Response.json({ error: { code, message: "server" } }, { status: 409 }));

const loseConnection = async (): Promise<Response> => {
  throw new TypeError("offline");
};

const press = async (container: HTMLElement, name: string) =>
  act(async () => {
    fireEvent.click(within(container).getByRole("button", { name }));
  });

type Control = "create" | "accept" | "extend" | "withdraw" | "reject";

const CONTROL_NAMES = {
  id: {
    title: /Dokumen yang diminta/,
    create: "Minta",
    accept: "Terima",
    extend: "Perpanjang",
    withdrawOpen: "Tarik Permintaan Kartu pelajar",
    withdraw: "Tarik Permintaan",
    rejectOpen: "Tolak",
    reason: /Alasan penolakan/,
    reject: "Tolak dokumen",
  },
  en: {
    title: /Requested document/,
    create: "Request",
    accept: "Accept",
    extend: "Extend",
    withdrawOpen: "Withdraw request Kartu pelajar",
    withdraw: "Withdraw request",
    rejectOpen: "Reject",
    reason: /Reason for the rejection/,
    reject: "Reject document",
  },
} as const;

const useControl = async (language: AppLanguage, control: Control) => {
  const names = CONTROL_NAMES[language];
  showPanel(language);
  if (control === "create") {
    fireEvent.change(screen.getByRole("textbox", { name: names.title }), {
      target: { value: "Surat tugas" },
    });
    await press(document.body, names.create);
    return;
  }
  if (control === "accept") {
    await press(document.body, names.accept);
    return;
  }
  if (control === "extend") {
    await press(document.body, names.extend);
    await press(screen.getByRole("dialog"), names.extend);
    return;
  }
  if (control === "withdraw") {
    await press(document.body, names.withdrawOpen);
    await press(screen.getByRole("alertdialog"), names.withdraw);
    return;
  }
  await press(document.body, names.rejectOpen);
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByRole("textbox", { name: names.reason }), {
    target: { value: "Foto buram" },
  });
  await press(dialog, names.reject);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the document verification of one participant in English", () => {
  it("names the card, the request and the form", () => {
    showPanel("en", { isTeam: true });

    expect(screen.getByRole("heading", { name: "Document verification" })).toBeTruthy();
    expect(
      screen.getByText(
        "Ask this participant for proof of eligibility. The request does not stop their registration, submission or result.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Requested document/ })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Requested document/ })).toHaveProperty(
      "placeholder",
      "Student ID card",
    );
    expect(screen.getByRole("textbox", { name: /Instructions/ })).toHaveProperty(
      "placeholder",
      "Make sure the name and the school name can be read clearly.",
    );
    expect(screen.getByLabelText(/^Deadline/, { selector: "input" })).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: /^Requested from/ }));
    const scopes = within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(scopes).toEqual(["This member only", "Every team member", "Once per team"]);
  });

  it.each([
    ["requested", "Requested"],
    ["unfulfilled", "Not provided"],
    ["submitted", "Waiting for review"],
    ["accepted", "Accepted"],
    ["rejected", "Rejected"],
    ["cancelled", "Canceled"],
  ] as const)("names a %s request", (displayStatus, name) => {
    showPanel("en", { requests: [{ ...REQUEST, displayStatus }] });

    expect(screen.getByText(name)).toBeTruthy();
  });

  it("names a late, rejected request and its files", () => {
    showPanel("en", {
      requests: [
        {
          ...REQUEST,
          isLate: true,
          revisionCount: 2,
          reviewNote: "Foto buram",
          files: [
            {
              id: "file-1",
              originalFileName: "surat.pdf",
              fileSizeBytes: 2048,
              createdAt: "2026-11-20T03:00:00.000Z",
              uploaderName: "Citra",
            },
          ],
        },
      ],
    });

    expect(screen.getByText(/^Deadline/, { selector: ".record-meta" }).textContent).toMatch(
      /· Uploaded late · Rejection 2$/,
    );
    expect(screen.getByText("Note: Foto buram")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View surat.pdf" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Download surat.pdf" }).textContent).toBe("Download");
    expect(screen.getByText(/Uploaded by Citra/)).toBeTruthy();
  });

  it("says why no new document can be asked for", () => {
    showPanel("en", { askingPausedUntilStart: true });

    expect(
      screen.getByText(
        "Registration has closed, so new documents cannot be requested until the event starts. Participants can still upload the documents already requested.",
      ),
    ).toBeTruthy();
  });

  it("asks for a name before it sends", async () => {
    showPanel("en");

    await act(async () => {
      fireEvent.submit(document.querySelector(".document-request-form") as HTMLFormElement);
    });

    expect(await screen.findByText("Enter the name of the requested document.")).toBeTruthy();
  });

  it("names the reject pop-up and its two errors", async () => {
    showPanel("en");
    await press(document.body, "Reject");
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText("Reject this document?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "This reason is shown to the participant as part of the page, not as a passing notification.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Allow another upload" })).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Most rejections are only about a photo that cannot be read. Uncheck this if the request must be closed for good.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/New deadline/), { target: { value: "" } });
    await press(dialog, "Reject document");
    expect(within(dialog).getByText("A reason for the rejection is required.")).toBeTruthy();
    expect(within(dialog).getByText("A deadline is required.")).toBeTruthy();
  });

  it("names the extend pop-up and its error", async () => {
    showPanel("en");
    await press(document.body, "Extend");
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText("Extend the deadline?")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/New deadline/), { target: { value: "" } });
    await press(dialog, "Extend");
    expect(within(dialog).getByText("A deadline is required.")).toBeTruthy();
  });

  it("names the withdraw pop-up", async () => {
    showPanel("en");
    await press(document.body, "Withdraw request Kartu pelajar");
    const dialog = screen.getByRole("alertdialog");

    expect(within(dialog).getByText("Withdraw this request?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        'The request "Kartu pelajar" will be withdrawn. The participant no longer needs to upload the document.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it.each([
    ["create", "Document request sent."],
    ["accept", "Document accepted."],
    ["reject", "Document rejected."],
    ["extend", "Deadline extended."],
    ["withdraw", "Request withdrawn."],
  ] as const)("says what happened after %s", async (control, sentence) => {
    answerWith(async () => new Response("{}"));

    await useControl("en", control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["create", "Could not send the request because of a connection problem."],
    ["accept", "The action failed because of a connection problem."],
    ["reject", "The action failed because of a connection problem."],
  ] as const)("reports a lost connection on %s", async (control, sentence) => {
    answerWith(loseConnection);

    await useControl("en", control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    [
      "a refusal",
      async () => new Response("{}", { status: 500 }),
      "Could not open the document. Try again.",
    ],
    [
      "a lost connection",
      loseConnection,
      "Could not open the document because of a connection problem.",
    ],
  ])("reports %s while opening a file", async (_case, answer, sentence) => {
    answerWith(answer);
    showPanel("en", {
      requests: [
        {
          ...REQUEST,
          files: [
            {
              id: "file-1",
              originalFileName: "surat.pdf",
              fileSizeBytes: 2048,
              createdAt: "2026-11-20T03:00:00.000Z",
              uploaderName: null,
            },
          ],
        },
      ],
    });

    await press(document.body, "View surat.pdf");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "document_request_invalid_value",
      "create",
      "Periksa isian formulir lalu coba lagi.",
      "Check the form entries, then try again.",
    ],
    [
      "document_request_already_open",
      "create",
      "Peserta ini sudah memiliki permintaan dengan judul yang sama yang masih berjalan. Selesaikan permintaan tersebut sebelum membuat yang baru.",
      "This participant already has a request with the same title that is still open. Finish that request before you create a new one.",
    ],
    [
      "document_request_closed_until_start",
      "create",
      "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.",
      "New documents cannot be requested from the time registration closes until the event starts.",
    ],
    [
      "document_due_after_event_start",
      "extend",
      "Batas unggah tidak boleh setelah acara dimulai.",
      "The upload deadline cannot be after the event starts.",
    ],
    [
      "document_uploads_closed",
      "reject",
      "Unggahan dokumen ditutup saat acara dimulai.",
      "Document uploads closed when the event started.",
    ],
    [
      "document_request_not_found",
      "withdraw",
      "Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      "The request was not found. Reload the page, then try again.",
    ],
    [
      "document_request_wrong_status",
      "accept",
      "Status permintaan ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      "The status of this request has changed. Reload the page, then try again.",
    ],
    [
      "competition_frozen",
      "accept",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "some_new_code",
      "create",
      "Gagal mengirim permintaan. Coba lagi.",
      "Could not send the request. Try again.",
    ],
    [
      "some_new_code",
      "accept",
      "Tindakan gagal. Muat ulang halaman lalu coba lagi.",
      "The action failed. Reload the page, then try again.",
    ],
  ] as const)("says %s after %s", async (code, control, indonesian, english) => {
    refuseWith(code);
    await useControl("id", control);
    expect(await screen.findByText(indonesian)).toBeTruthy();
    cleanup();

    await useControl("en", control);
    expect(await screen.findByText(english)).toBeTruthy();
  });
});
