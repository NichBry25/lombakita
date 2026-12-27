// @vitest-environment jsdom

// The report control and its dialog, rendered inside the real UIPrimitivesProvider so the pop-up
// and the toast are the real ones. fetch is the only stub: the reports route answers in the shape
// its own route test pins.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { SESSION_MISMATCH_MESSAGE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { ReportCompetitionButton } from "./report-competition-dialog";

const REPORTS_URL = "/api/v1/competitions/comp_1/reports";
const SENT_TOAST = "Laporan terkirim. Staf Lombakita akan memeriksanya.";
const DIALOG_NAME = "Laporkan lomba ini";

type SentRequest = { url: string; method: string; userHeader: string | null; body: unknown };

const sent: SentRequest[] = [];
let answer: () => Response | Promise<Response> = () => jsonResponse({}, 201);

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const rawBody = typeof init?.body === "string" ? init.body : null;
  sent.push({
    url: String(input),
    method: init?.method ?? "GET",
    userHeader: new Headers(init?.headers).get(SESSION_USER_HEADER),
    body: rawBody === null ? null : JSON.parse(rawBody),
  });
  return answer();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  answer = () => jsonResponse({}, 201);
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const renderButton = (initialReported = false) =>
  render(
    <UIPrimitivesProvider>
      <ReportCompetitionButton
        competitionId="comp_1"
        expectedUserId="user_1"
        initialReported={initialReported}
      />
    </UIPrimitivesProvider>,
  );

const openDialog = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Laporkan" }));
  return screen.getByRole("dialog", { name: DIALOG_NAME });
};

const pickReason = (dialog: HTMLElement, reason: string) => {
  fireEvent.click(within(dialog).getByRole("radio", { name: reason }));
};

const typeNote = (dialog: HTMLElement, note: string) => {
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Catatan" }), {
    target: { value: note },
  });
};

const pressSend = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("button", { name: "Kirim" }));
};

const toastOf = (text: string): Element | null =>
  screen.getByText(text).closest("[data-toast-type]");

describe("sending a report", () => {
  it("sends the reason and the trimmed note with the session header", async () => {
    answer = () => jsonResponse({ report: { id: "report_1" } }, 201);
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Penipuan");
    typeNote(dialog, "  Panitia minta transfer ke rekening pribadi lewat WhatsApp  ");

    pressSend(dialog);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: DIALOG_NAME })).toBeNull();
    });
    expect(sent).toEqual([
      {
        url: REPORTS_URL,
        method: "POST",
        userHeader: "user_1",
        body: {
          reason: "penipuan",
          note: "Panitia minta transfer ke rekening pribadi lewat WhatsApp",
        },
      },
    ]);
    expect(toastOf(SENT_TOAST)?.getAttribute("data-toast-type")).toBe("success");
    const reportedButton = screen.getByRole("button", { name: "Sudah dilaporkan" });
    expect(reportedButton.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Laporkan" })).toBeNull();
  });

  it("sends a named reason without a note as null", async () => {
    answer = () => jsonResponse({ report: { id: "report_2" } }, 201);
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Informasi palsu");

    pressSend(dialog);

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body).toEqual({ reason: "informasi_palsu", note: null });
  });

  it("shows the press as waiting until the server answers", async () => {
    let release: (response: Response) => void = () => {};
    answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Penipuan");
    typeNote(dialog, "Catatan singkat");

    pressSend(dialog);

    await waitFor(() => {
      const sendButton = within(dialog).getByRole("button", { name: "Kirim" });
      expect(sendButton.getAttribute("aria-busy")).toBe("true");
    });
    await act(async () => {
      release(jsonResponse({ report: { id: "report_3" } }, 201));
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: DIALOG_NAME })).toBeNull();
    });
  });
});

describe("the dialog", () => {
  it("links the guidelines section of the guide in a new tab", () => {
    renderButton();
    const dialog = openDialog();

    const link = within(dialog).getByRole("link", { name: "Baca pedoman lomba" });
    expect(link.getAttribute("href")).toBe("/panduan#pedoman");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows the dialog's lead and the four reasons as one radio group", () => {
    renderButton();
    const dialog = openDialog();

    expect(
      within(dialog).getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent ===
            "Laporan dibaca staf Lombakita. Penyelenggara tidak melihat siapa yang melapor. Baca pedoman lomba.",
      ),
    ).toBeTruthy();
    const group = within(dialog).getByRole("radiogroup", { name: "Alasan (wajib)" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([
      "Penipuan",
      "Informasi palsu",
      "Konten tidak pantas",
      "Lainnya",
    ]);
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "false",
      "false",
    ]);

    pickReason(dialog, "Konten tidak pantas");

    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("aria-checked")),
    ).toEqual(["false", "false", "true", "false"]);
  });

  it("asks for a reason when none is picked and sends nothing", async () => {
    renderButton();
    const dialog = openDialog();

    pressSend(dialog);

    await within(dialog).findByText("Pilih alasan laporan.");
    const group = within(dialog).getByRole("radiogroup", { name: "Alasan (wajib)" });
    expect(sent).toEqual([]);
    expect(group.getAttribute("aria-invalid")).toBe("true");
    const describedBy = group.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toContain("Pilih alasan laporan.");
    await waitFor(() => {
      expect(document.activeElement).toBe(group);
    });
  });

  it("asks for a note when Lainnya has none and sends nothing", async () => {
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Lainnya");
    typeNote(dialog, "   ");

    pressSend(dialog);

    await within(dialog).findByText("Tulis catatan untuk alasan Lainnya.");
    const field = within(dialog).getByRole("textbox", { name: "Catatan" });
    expect(sent).toEqual([]);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
  });
});

describe("a refused report", () => {
  const REFUSALS: Array<[string, number, string]> = [
    ["report_note_required", 400, "Tulis catatan untuk alasan Lainnya."],
    ["report_note_too_long", 400, "Catatan terlalu panjang. Maksimal 1000 karakter."],
    ["report_by_host", 403, "Penyelenggara tidak dapat melaporkan lombanya sendiri."],
    ["report_competition_not_found", 404, "Lomba ini tidak dapat dilaporkan."],
    ["session_user_mismatch", 409, SESSION_MISMATCH_MESSAGE],
    ["unexpected_code", 500, "Laporan gagal dikirim. Coba lagi."],
  ];

  it("shows each refusal inside the dialog and keeps it open", async () => {
    for (const [code, status, message] of REFUSALS) {
      answer = () => jsonResponse({ error: { code } }, status);
      renderButton();
      const dialog = openDialog();
      pickReason(dialog, "Penipuan");

      pressSend(dialog);

      await within(dialog).findByText(message);
      expect(screen.queryByText(SENT_TOAST)).toBeNull();
      expect(screen.getByRole("button", { name: "Laporkan", hidden: true })).toBeTruthy();
      cleanup();
    }
  });

  it("turns into Sudah dilaporkan when the server says the account already reported", async () => {
    answer = () => jsonResponse({ error: { code: "report_already_sent" } }, 409);
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Penipuan");

    pressSend(dialog);

    await within(dialog).findByText("Anda sudah melaporkan lomba ini.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: DIALOG_NAME })).toBeNull();
    });
    const reportedButton = screen.getByRole("button", { name: "Sudah dilaporkan" });
    expect(reportedButton.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Laporkan" })).toBeNull();
  });

  it("says the connection failed inside the dialog", async () => {
    answer = () => Promise.reject(new TypeError("network down"));
    renderButton();
    const dialog = openDialog();
    pickReason(dialog, "Penipuan");

    pressSend(dialog);

    await within(dialog).findByText(NETWORK_ERROR_MESSAGE);
    expect(screen.queryByText(SENT_TOAST)).toBeNull();
  });
});

describe("an account that already reported", () => {
  it("starts as Sudah dilaporkan for an account that already reported", () => {
    renderButton(true);

    const reportedButton = screen.getByRole("button", { name: "Sudah dilaporkan" });
    expect(reportedButton.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Laporkan" })).toBeNull();
  });

  it("shows a tick that, when pressed, says the report is already in and sends nothing", async () => {
    renderButton(true);

    const reportedButton = screen.getByRole("button", { name: "Sudah dilaporkan" });
    expect(reportedButton.textContent).toBe("");
    fireEvent.click(reportedButton);

    await screen.findByText("Anda sudah melaporkan lomba ini.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe("the report dialog in English", () => {
  it("names the dialog, a reason and both buttons", () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <ReportCompetitionButton
            competitionId="comp_1"
            expectedUserId="user_1"
            initialReported={false}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Report" }));

    const dialog = screen.getByRole("dialog", { name: "Report this competition" });
    expect(within(dialog).getByRole("radio", { name: "Fraud" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Send" })).toBeTruthy();
  });
});

describe("the failures of a report in English", () => {
  const sendInEnglish = (): HTMLElement => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <ReportCompetitionButton
            competitionId="comp_1"
            expectedUserId="user_1"
            initialReported={false}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = screen.getByRole("dialog", { name: "Report this competition" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Fraud" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    return dialog;
  };

  it("says a refusal that any route can send", async () => {
    answer = () => jsonResponse({ error: { code: "unauthenticated" } }, 401);

    const dialog = sendInEnglish();

    await within(dialog).findByText("Your session has ended. Sign in again, then try again.");
  });

  it("says that the request was not sent", async () => {
    answer = () => Promise.reject(new TypeError("network down"));

    const dialog = sendInEnglish();

    await within(dialog).findByText("Could not send the request because of a connection problem.");
  });
});
