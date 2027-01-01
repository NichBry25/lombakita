// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { ORGANIZER_DOCUMENT_WORDS } from "@/lib/language/words/organizer-document-words";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  OrganiserDocumentRequestPanel,
  type OrganiserDocumentRequest,
} from "./organiser-document-request-panel";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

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

const REQUEST_URL = "/api/v1/institutions/inst-1/competitions/comp-1/document-requests/req-1";

const renderPanel = () =>
  render(
    <UIPrimitivesProvider>
      <OrganiserDocumentRequestPanel
        expectedUserId="user_1"
        institutionSlug="inst-1"
        competitionId="comp-1"
        registrationId="reg-1"
        requests={[REQUEST]}
      />
    </UIPrimitivesProvider>,
  );

const stubNetwork = () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const openPopUp = (openerName: string) => {
  fireEvent.click(screen.getByRole("button", { name: openerName }));
  return screen.getByRole("dialog");
};

const press = async (dialog: HTMLElement, name: string) =>
  act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name }));
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the reject pop-up of a document request", () => {
  it("shows the note error after the first press and sends nothing when the note is empty", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Tolak");
    expect(within(dialog).queryByText("Alasan penolakan wajib diisi.")).toBeNull();

    await press(dialog, "Tolak dokumen");

    expect(within(dialog).getByText("Alasan penolakan wajib diisi.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats a note of spaces as empty and sends nothing", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Tolak");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Alasan penolakan/ }), {
      target: { value: "     " },
    });

    await press(dialog, "Tolak dokumen");

    expect(within(dialog).getByText("Alasan penolakan wajib diisi.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the deadline error and sends nothing when a reopening rejection has no deadline", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Tolak");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Alasan penolakan/ }), {
      target: { value: "Foto buram" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Tenggat baru/), { target: { value: "" } });

    await press(dialog, "Tolak dokumen");

    expect(within(dialog).getByText("Tenggat wajib diisi.")).toBeTruthy();
    expect(within(dialog).queryByText("Alasan penolakan wajib diisi.")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the trimmed note and a deadline once both are valid", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Tolak");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Alasan penolakan/ }), {
      target: { value: "  Foto buram  " },
    });
    fireEvent.change(within(dialog).getByLabelText(/Tenggat baru/), {
      target: { value: "2031-02-03T04:05" },
    });

    await press(dialog, "Tolak dokumen");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REQUEST_URL);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      action: "review",
      verdict: "reject",
      note: "Foto buram",
      allowReupload: true,
    });
    expect(body.dueAt).toBe(new Date("2031-02-03T04:05").toISOString());
  });
});

describe("the extend-deadline pop-up of a document request", () => {
  it("shows the deadline error after the first press and sends nothing when the deadline is empty", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Perpanjang");
    fireEvent.change(within(dialog).getByLabelText(/Tenggat baru/), { target: { value: "" } });
    expect(within(dialog).queryByText("Tenggat wajib diisi.")).toBeNull();

    await press(dialog, "Perpanjang");

    expect(within(dialog).getByText("Tenggat wajib diisi.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the new deadline once it is valid", async () => {
    const fetchMock = stubNetwork();
    renderPanel();
    const dialog = openPopUp("Perpanjang");
    fireEvent.change(within(dialog).getByLabelText(/Tenggat baru/), {
      target: { value: "2031-02-03T04:05" },
    });

    await press(dialog, "Perpanjang");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REQUEST_URL);
    expect(JSON.parse(init.body as string)).toEqual({
      action: "extend",
      dueAt: new Date("2031-02-03T04:05").toISOString(),
    });
  });
});

describe("the file rows of a document request", () => {
  const renderWithFile = (uploaderName: string | null, fileName = "surat.pdf") =>
    render(
      <UIPrimitivesProvider>
        <OrganiserDocumentRequestPanel
          expectedUserId="user_1"
          institutionSlug="inst-1"
          competitionId="comp-1"
          registrationId="reg-1"
          requests={[
            {
              ...REQUEST,
              files: [
                {
                  id: "file-1",
                  originalFileName: fileName,
                  fileSizeBytes: 2048,
                  createdAt: "2026-11-20T03:00:00.000Z",
                  uploaderName,
                },
              ],
            },
          ]}
        />
      </UIPrimitivesProvider>,
    );

  it("a file shows who uploaded it", () => {
    renderWithFile("Citra Dewi");
    expect(screen.getByText(/Diunggah oleh Citra Dewi/)).toBeTruthy();
  });

  it("puts the file name and the view action in the same file row", () => {
    renderWithFile("Citra Dewi");

    const viewButton = screen.getByRole("button", { name: "Lihat surat.pdf" });
    const row = viewButton.closest(".file-row");
    expect(row?.querySelector(".file-row-name")?.textContent).toBe("surat.pdf");
    expect(row?.querySelector(".file-row-actions")?.contains(viewButton)).toBe(true);
  });

  it("marks a file name wider than its row as hidden after the visible part", () => {
    const longName = `${"surat-keterangan-aktif-kuliah-".repeat(6)}semester-ganjil.pdf`;
    renderWithFile("Citra Dewi", longName);
    const nameRow = screen.getByText(longName);
    Object.defineProperty(nameRow, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(nameRow, "clientWidth", { configurable: true, value: 240 });

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    expect(nameRow.classList.contains("file-row-name")).toBe(true);
    expect(nameRow.getAttribute("data-more-after")).toBe("true");
  });

  it("a file with no recorded uploader shows no uploader text", () => {
    renderWithFile(null);
    expect(screen.queryByText(/Diunggah oleh/)).toBeNull();
  });
});

describe("the action row of an open document request", () => {
  it("holds Terima, Tolak, Perpanjang and Tarik Permintaan in the document request action row", () => {
    renderPanel();

    const row = screen.getByRole("button", { name: "Terima" }).closest(".document-request-actions");
    expect(row).not.toBeNull();
    for (const name of ["Terima", "Tolak", "Perpanjang", "Tarik Permintaan Kartu pelajar"]) {
      const button = screen.getByRole("button", { name });
      expect(row?.contains(button), name).toBe(true);
    }
  });
});

describe("the create form of a team member's page", () => {
  const CREATE_URL =
    "/api/v1/institutions/inst-1/competitions/comp-1/registrations/reg-1/document-requests";

  const renderTeamPanel = () =>
    render(
      <UIPrimitivesProvider>
        <OrganiserDocumentRequestPanel
          expectedUserId="user_1"
          institutionSlug="inst-1"
          competitionId="comp-1"
          registrationId="reg-1"
          isTeam
          requests={[]}
        />
      </UIPrimitivesProvider>,
    );

  const submitRequestFor = async (title: string) => {
    fireEvent.change(screen.getByLabelText(/Dokumen yang diminta/), { target: { value: title } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Minta" }));
    });
  };

  const postedBody = (fetchMock: ReturnType<typeof stubNetwork>): Record<string, unknown> => {
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CREATE_URL);
    return JSON.parse(init.body as string) as Record<string, unknown>;
  };

  it("a team member's request asks that person by default", async () => {
    const fetchMock = stubNetwork();
    renderTeamPanel();

    const select = screen.getByRole("combobox", { name: /Diminta dari/ });
    expect(select.textContent).toContain("Anggota ini saja");

    await submitRequestFor("Surat tugas");

    expect(postedBody(fetchMock)).not.toHaveProperty("teamScope");
  });

  it("picking Setiap anggota tim asks every member", async () => {
    const fetchMock = stubNetwork();
    renderTeamPanel();

    fireEvent.click(screen.getByRole("combobox", { name: /Diminta dari/ }));
    fireEvent.click(screen.getByRole("option", { name: "Setiap anggota tim" }));
    await submitRequestFor("Surat tugas");

    expect(postedBody(fetchMock)).toMatchObject({ teamScope: "each_member" });
  });
});

describe("the create form between the registration close and the event start", () => {
  const PAUSED_NOTICE =
    "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.";

  const renderPanelWithPause = (askingPausedUntilStart?: boolean) =>
    render(
      <UIPrimitivesProvider>
        <OrganiserDocumentRequestPanel
          expectedUserId="user_1"
          institutionSlug="inst-1"
          competitionId="comp-1"
          registrationId="reg-1"
          requests={[REQUEST]}
          askingPausedUntilStart={askingPausedUntilStart}
        />
      </UIPrimitivesProvider>,
    );

  it("in the window the create form gives way to the line", () => {
    renderPanelWithPause(true);

    expect(screen.queryByRole("button", { name: "Minta" })).toBeNull();
    expect(screen.getByText(PAUSED_NOTICE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Terima" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tolak" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Perpanjang" })).toBeTruthy();
  });

  it("without the prop the create form stays", () => {
    renderPanelWithPause();

    expect(screen.getByRole("button", { name: "Minta" })).toBeTruthy();
    expect(screen.queryByText(PAUSED_NOTICE)).toBeNull();
  });
});

const stubRefusal = (code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 403 })),
  );

const renderPanelWithFile = () =>
  render(
    <UIPrimitivesProvider>
      <OrganiserDocumentRequestPanel
        expectedUserId="user_1"
        institutionSlug="inst-1"
        competitionId="comp-1"
        registrationId="reg-1"
        requests={[
          {
            ...REQUEST,
            files: [
              {
                id: "file-1",
                originalFileName: "kartu.pdf",
                fileSizeBytes: 100,
                createdAt: "2026-12-01T03:00:00.000Z",
                uploaderName: null,
              },
            ],
          },
        ]}
      />
    </UIPrimitivesProvider>,
  );

describe("the document section on a page that was left open", () => {
  it("shows the notice when a verdict is refused because the host holds an entry", async () => {
    stubRefusal(HOST_IS_ENTRANT_CODE);
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));

    expect(await screen.findByText(HOST_IS_ENTRANT_MESSAGE)).toBeTruthy();
  });

  it.each(["Lihat kartu.pdf", "Unduh kartu.pdf"])(
    "%s shows the notice for a host who now holds an entry",
    async (buttonName) => {
      stubRefusal(HOST_IS_ENTRANT_CODE);
      renderPanelWithFile();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));

      expect(await screen.findByText(HOST_IS_ENTRANT_MESSAGE)).toBeTruthy();
    },
  );

  it("keeps a file button's own sentence for every other refusal", async () => {
    stubRefusal("document_request_not_found");
    renderPanelWithFile();

    fireEvent.click(screen.getByRole("button", { name: "Unduh kartu.pdf" }));

    expect(await screen.findByText("Gagal membuka dokumen. Coba lagi.")).toBeTruthy();
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a document action for another account, in %s", (language) => {
  const words = ORGANIZER_DOCUMENT_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  const renderIn = () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <OrganiserDocumentRequestPanel
            expectedUserId="user_1"
            institutionSlug="inst-1"
            competitionId="comp-1"
            registrationId="reg-1"
            requests={[REQUEST]}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    return fetchMock;
  };

  it("sends the account of the page and says that the session changed, on a new request", async () => {
    const fetchMock = renderIn();
    const title = screen.getByLabelText<HTMLInputElement>(new RegExp(words.titleLabel));
    fireEvent.change(title, { target: { value: "Surat tugas" } });

    fireEvent.click(screen.getByRole("button", { name: words.askButton }));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    expect(title.value).toBe("Surat tugas");
  });

  it("sends the account of the page and says that the session changed, on a verdict", async () => {
    const fetchMock = renderIn();

    fireEvent.click(screen.getByRole("button", { name: words.panel.acceptButton }));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
  });
});

describe.each(["id", "en"] as const)("a file opened for another account, in %s", (language) => {
  const words = ORGANIZER_DOCUMENT_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  it.each([
    ["the view button", words.panel.viewFileName("kartu.pdf")],
    ["the download button", words.panel.downloadFileName("kartu.pdf")],
  ])(
    "%s sends the account of the page and says that the session changed",
    async (_control, name) => {
      const fetchMock = vi.fn(refusedForAnotherAccount);
      vi.stubGlobal("fetch", fetchMock);
      render(
        <LanguageProvider language={language}>
          <UIPrimitivesProvider>
            <OrganiserDocumentRequestPanel
              expectedUserId="user_1"
              institutionSlug="inst-1"
              competitionId="comp-1"
              registrationId="reg-1"
              requests={[
                {
                  ...REQUEST,
                  files: [
                    {
                      id: "file-1",
                      originalFileName: "kartu.pdf",
                      fileSizeBytes: 100,
                      createdAt: "2026-12-01T03:00:00.000Z",
                      uploaderName: null,
                    },
                  ],
                },
              ]}
            />
          </UIPrimitivesProvider>
        </LanguageProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name }));

      expect(await screen.findByText(sentence)).toBeTruthy();
      expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    },
  );
});
