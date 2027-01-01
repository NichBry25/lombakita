// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, act, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { BatchDocumentRequestForm, type BatchTarget } from "./batch-document-request-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const targetOf = (index: number, overrides: Partial<BatchTarget> = {}): BatchTarget => ({
  registrationId: `reg-${index}`,
  registrationIds: [`reg-${index}`],
  label: `Rina ${String(index).padStart(2, "0")}`,
  isTeam: false,
  unmet: false,
  ...overrides,
});

const showForm = (
  language: AppLanguage,
  props: Partial<Parameters<typeof BatchDocumentRequestForm>[0]> = {},
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <BatchDocumentRequestForm
          expectedUserId="user_1"
          institutionSlug="komunitas-pena"
          competitionId="comp-1"
          targets={[targetOf(1), targetOf(2, { isTeam: true, label: "Alpha" })]}
          maxBatchSize={100}
          askingPausedUntilStart={false}
          {...props}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const openForm = (
  language: AppLanguage,
  props: Partial<Parameters<typeof BatchDocumentRequestForm>[0]> = {},
) => {
  showForm(language, props);
  fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Open" : "Buka" }));
};

const send = async (language: AppLanguage) => {
  openForm(language);
  const titleName = language === "en" ? /Requested document/ : /Dokumen yang diminta/;
  fireEvent.click(screen.getByRole("checkbox", { name: "Rina 01" }));
  fireEvent.change(screen.getByRole("textbox", { name: titleName }), {
    target: { value: "Surat tugas" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Request" : "Minta" }));
  });
};

const answerWith = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(answer));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("asking many participants for a document in English", () => {
  it("names the section and its form", () => {
    openForm("en");

    expect(
      screen.getByRole("region", { name: "Request documents from several participants" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Request documents" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(
      screen.getByText(
        "Ask the participants you choose for proof of eligibility. The request does not stop their registration or submission.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Participants (0 selected)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Select all participants (2)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Select this page (2)" })).toBeTruthy();
    const search = screen.getByRole("searchbox", {
      name: "Search participants to request documents from",
    });
    expect(search.getAttribute("placeholder")).toBe("Search participant or team name…");
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Requested document/ })).toHaveProperty(
      "placeholder",
      "Student ID card",
    );
    expect(screen.getByRole("textbox", { name: /Instructions/ })).toHaveProperty(
      "placeholder",
      "Make sure the name and the school name can be read clearly.",
    );
    expect(
      screen.getByRole("combobox", {
        name: "For team participants, requested from: Every team member",
      }),
    ).toBeTruthy();
  });

  it("names the document filter and the empty search", () => {
    openForm("en");

    fireEvent.click(screen.getByRole("button", { name: "Documents" }));
    const names = within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual(["All", "Documents not yet accepted"]);
    fireEvent.click(screen.getByRole("option", { name: "Documents not yet accepted" }));

    expect(screen.getByText("No matching participants.")).toBeTruthy();
  });

  it("counts the selection across pages", () => {
    openForm("en", { targets: Array.from({ length: 25 }, (_, index) => targetOf(index + 1)) });

    fireEvent.click(screen.getByRole("button", { name: "Select all participants (25)" }));

    expect(
      screen.getByText("25 participants selected, including participants not shown on this page."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeTruthy();
    expect(
      screen.getByRole("navigation", { name: "Pages of participants to request documents from" }),
    ).toBeTruthy();
  });

  it.each([
    [1, "The first participant of 2 is selected. Send this batch, then repeat for the rest."],
    [2, "The first 2 participants of 3 are selected. Send this batch, then repeat for the rest."],
  ])("says how many of the first %i are selected", async (maxBatchSize, sentence) => {
    const targets = Array.from({ length: maxBatchSize + 1 }, (_, index) => targetOf(index + 1));
    openForm("en", { targets, maxBatchSize });

    fireEvent.click(
      screen.getByRole("button", { name: `Select all participants (${targets.length})` }),
    );

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("asks for a participant and a name before it sends", async () => {
    openForm("en");
    const form = document.querySelector("#batch-document-request") as HTMLFormElement;

    await act(async () => {
      fireEvent.submit(form);
    });
    expect(await screen.findByText("Select at least one participant.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Rina 01" }));
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(await screen.findByText("Enter the name of the requested document.")).toBeTruthy();
  });

  it.each([
    [1, 0, "1 request sent."],
    [2, 0, "2 requests sent."],
    [1, 1, "1 request sent, 1 skipped."],
    [3, 2, "3 requests sent, 2 skipped."],
  ])("counts %i sent and %i skipped", async (created, skipped, sentence) => {
    answerWith(async () =>
      Response.json({
        created: Array.from({ length: created }, () => ({})),
        skipped: Array.from({ length: skipped }, () => ({})),
      }),
    );

    await send("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("reports a lost connection", async () => {
    answerWith(async () => {
      throw new TypeError("offline");
    });

    await send("en");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it("says why no new document can be asked for", () => {
    showForm("en", { askingPausedUntilStart: true });

    expect(screen.getByRole("heading", { name: "Request documents" })).toBeTruthy();
    expect(
      screen.getByText(
        "Registration has closed, so new documents cannot be requested until the event starts. Participants can still upload the documents already requested.",
      ),
    ).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "document_request_invalid_value",
      "Periksa isian formulir lalu coba lagi.",
      "Check the form entries, then try again.",
    ],
    [
      "document_due_after_event_start",
      "Batas unggah tidak boleh setelah acara dimulai.",
      "The upload deadline cannot be after the event starts.",
    ],
    [
      "document_request_closed_until_start",
      "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.",
      "New documents cannot be requested from the time registration closes until the event starts.",
    ],
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "some_new_code",
      "Gagal mengirim permintaan. Coba lagi.",
      "Could not send the request. Try again.",
    ],
  ])("says %s", async (code, indonesian, english) => {
    answerWith(async () => Response.json({ error: { code } }, { status: 409 }));
    await send("id");
    expect(await screen.findByText(indonesian)).toBeTruthy();
    cleanup();

    await send("en");
    expect(await screen.findByText(english)).toBeTruthy();
  });
});

describe("a deleted account in the list of participants to ask", () => {
  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("is named and searched by the shown name in %s", (language, shownName) => {
    openForm(language, { targets: [targetOf(1), targetOf(2, { label: "Akun dihapus" })] });
    const search = screen.getByRole("searchbox");

    fireEvent.change(search, { target: { value: shownName } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.getByRole("checkbox", { name: shownName })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Rina 01" })).toBeNull();
  });
});
