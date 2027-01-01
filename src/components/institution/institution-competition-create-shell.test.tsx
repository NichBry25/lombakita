// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";

const { mockPush, mockReplace, requestLog, requestBodies } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
  requestLog: [] as string[],
  requestBodies: [] as unknown[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/new",
}));

import { InstitutionCompetitionCreateShell } from "./institution-competition-create-shell";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

const CREATED = { id: "comp_new", slug: "lomba-baru-2026" };
const NEEDS_TITLE_AND_TOPIC = "Isi Judul dan pilih minimal satu topik terlebih dahulu.";
const STEP_URL = "/institution/institusi-contoh/competitions/lomba-baru-2026/edit?langkah=";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const stubCreate = (response: Response = jsonResponse(201, { competition: CREATED })) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestLog.push(`${init?.method ?? "GET"} ${String(input)}`);
      requestBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
      return response;
    }),
  );
};

const mountAndTypeTitle = () => {
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionCreateShell
          institutionSlug="institusi-contoh"
          expectedUserId="user_recruiter"
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );
  fireEvent.change(screen.getByLabelText(/Judul/), { target: { value: "Lomba Baru 2026" } });
};

const document_input = () => document.getElementById("repost-image-input") as HTMLInputElement;

// The topic list stays in the DOM while it is closed, so its options are found with hidden.
const topicOption = (label: string) => screen.getByRole("option", { name: label, hidden: true });

const pick = (label: string) => {
  fireEvent.click(topicOption(label));
};

describe("InstitutionCompetitionCreateShell", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    requestLog.length = 0;
    requestBodies.length = 0;
    answerStorageUploadsWithFetch();
  });

  it("creates the draft with its topics in the order picked, then opens step 2", async () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    pick("Esai");
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}2`));
    expect(requestLog).toEqual(["POST /api/v1/competitions"]);
    expect(requestBodies[0]).toMatchObject({ title: "Lomba Baru 2026", topics: ["law", "essay"] });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("asks for the Judul and a topic and sends no request when no topic is picked", async () => {
    stubCreate();

    mountAndTypeTitle();
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText(NEEDS_TITLE_AND_TOPIC)).toBeTruthy();
    expect(requestLog).toEqual([]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("counts 5/5 and refuses a sixth topic after 5 picks", () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    pick("Esai");
    pick("Debat");
    pick("Film");
    pick("Fotografi");

    expect(screen.getByText("5/5")).toBeTruthy();
    expect(topicOption("Bisnis").getAttribute("aria-disabled")).toBe("true");
    expect(topicOption("Hukum").getAttribute("aria-disabled")).toBeNull();
  });

  it("shows step 1 as the edit form does: the step list, then the cards in the order of a draft", () => {
    stubCreate();

    mountAndTypeTitle();

    const stepList = screen.getByRole("navigation", { name: "Langkah lomba" });
    const stepNames = [...stepList.querySelectorAll(".competition-edit-nav-label")].map(
      (label) => label.textContent,
    );
    expect(stepNames).toHaveLength(5);
    expect(stepList.querySelector('[aria-current="step"]')?.textContent).toContain(stepNames[0]);
    // The later steps open once the draft is saved, so none of them is a link yet.
    expect(stepList.querySelectorAll("a.competition-edit-nav-step")).toHaveLength(0);
    expect(
      [...stepList.querySelectorAll(".competition-edit-nav-section")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]),
    ).toEqual([
      ["Informasi utama", "#informasi-utama"],
      ["Dokumen lomba", "#dokumen-kompetisi"],
      ["Kontak panitia", "#kontak-peserta"],
    ]);

    const cardHeadings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(cardHeadings).toEqual(["Informasi utama", "Dokumen lomba", "Kontak panitia"]);
    expect(
      document.getElementById("informasi-utama")?.contains(screen.getByLabelText(/Judul/)),
    ).toBe(true);
  });

  it("stands its three sections straight on the page, with no card", () => {
    stubCreate();

    mountAndTypeTitle();

    const content = document.querySelector(".competition-edit-content");
    expect(content?.getAttribute("data-sections")).toBe("bare");
    const sections = [...(content?.querySelectorAll(":scope > section") ?? [])];
    expect(sections.map((section) => section.id)).toEqual([
      "informasi-utama",
      "dokumen-kompetisi",
      "kontak-peserta",
    ]);
    for (const section of sections) {
      expect(section.classList.contains("ui-page-section")).toBe(true);
      expect(section.classList.contains("content-section")).toBe(false);
    }
  });

  it("no longer offers Isi dari poster atau buku panduan, and keeps only Lanjut in the action bar", () => {
    stubCreate();

    mountAndTypeTitle();

    expect(screen.queryByRole("button", { name: "Isi dari poster atau buku panduan" })).toBeNull();
    const actionBar = screen.getByRole("button", { name: "Lanjut" }).closest(".form-action-bar");
    expect(actionBar).not.toBeNull();
    const cardButtons = [
      screen.getByRole("button", { name: "Unggah buku panduan" }),
      screen.getByRole("button", { name: "Isi kontak panitia" }),
    ];
    for (const button of cardButtons) expect(actionBar?.contains(button)).toBe(false);
  });

  it.each([
    ["Unggah buku panduan", "1&baca=1#dokumen-kompetisi"],
    ["Isi kontak panitia", "1#kontak-peserta"],
  ])(
    "saves the draft from %s with the same request and opens that card of step 1",
    async (name, target) => {
      stubCreate();

      mountAndTypeTitle();
      pick("Hukum");
      fireEvent.click(screen.getByRole("button", { name }));

      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}${target}`));
      expect(requestLog).toEqual(["POST /api/v1/competitions"]);
      expect(requestBodies[0]).toMatchObject({ title: "Lomba Baru 2026", topics: ["law"] });
    },
  );

  it("offers Isi kontak panitia as an icon button beside the heading", async () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    const button = screen.getByRole("button", { name: "Isi kontak panitia" });
    const headingRow = document
      .getElementById("create-contacts-heading")
      ?.closest(".ui-page-section-heading");

    expect(button.classList.contains("ui-icon-button")).toBe(true);
    expect(headingRow?.contains(button)).toBe(true);
    expect(headingRow?.lastElementChild).toBe(button);

    fireEvent.click(button);

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}1#kontak-peserta`));
    expect(requestLog).toEqual(["POST /api/v1/competitions"]);
  });

  it.each(["Unggah buku panduan", "Isi kontak panitia"])(
    "sends no request from %s when no topic is picked",
    async (name) => {
      stubCreate();

      mountAndTypeTitle();
      fireEvent.click(screen.getByRole("button", { name }));

      expect(await screen.findByText(NEEDS_TITLE_AND_TOPIC)).toBeTruthy();
      expect(requestLog).toEqual([]);
      expect(mockReplace).not.toHaveBeenCalled();
    },
  );

  it("uploads the first poster on this screen, which saves the draft, then opens the reader over it", async () => {
    const UPLOAD_URL = "https://storage.test/upload";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestLog.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/api/v1/competitions") return jsonResponse(201, { competition: CREATED });
        if (url.endsWith("/image-upload-url")) {
          return jsonResponse(200, { uploadUrl: UPLOAD_URL, fileKey: "key-1" });
        }
        if (url === UPLOAD_URL) return new Response(null, { status: 200 });
        return jsonResponse(201, { image: { id: "image-1", previewUrl: null } });
      }),
    );
    mountAndTypeTitle();
    pick("Hukum");

    const poster = new File(["x"], "poster.png", { type: "image/png" });
    fireEvent.change(document.getElementById("repost-image-input") as HTMLInputElement, {
      target: { files: [poster] },
    });

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}1&baca=1#dokumen-kompetisi`),
    );
    expect(requestLog).toEqual([
      "POST /api/v1/competitions",
      "POST /api/v1/competitions/comp_new/image-upload-url",
      `PUT ${UPLOAD_URL}`,
      "POST /api/v1/competitions/comp_new/images",
    ]);
  });

  describe("after a poster made the draft and its upload failed", () => {
    const RENAMED = { id: "comp_new", slug: "lomba-esai-nasional-2026" };

    const stubFailedUpload = () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          requestLog.push(`${init?.method ?? "GET"} ${url}`);
          requestBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
          if (url === "/api/v1/competitions") return jsonResponse(201, { competition: CREATED });
          if (url.endsWith("/image-upload-url")) return jsonResponse(500, {});
          if (init?.method === "PATCH") return jsonResponse(200, { competition: RENAMED });
          return jsonResponse(200, { topics: ["law", "essay"] });
        }),
      );
    };

    const pickPosterThatFails = async () => {
      const poster = new File(["x"], "poster.png", { type: "image/png" });
      fireEvent.change(document_input(), { target: { files: [poster] } });
      await waitFor(() =>
        expect(requestLog).toContain("POST /api/v1/competitions/comp_new/image-upload-url"),
      );
    };

    it("sends what was changed since, then opens the draft under its new address", async () => {
      stubFailedUpload();
      mountAndTypeTitle();
      pick("Hukum");
      await pickPosterThatFails();

      fireEvent.change(screen.getByLabelText(/Judul/), {
        target: { value: "Lomba Esai Nasional 2026" },
      });
      pick("Esai");
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          "/institution/institusi-contoh/competitions/lomba-esai-nasional-2026/edit?langkah=2",
        ),
      );
      expect(requestLog.slice(2)).toEqual([
        "PATCH /api/v1/competitions/comp_new",
        "PUT /api/v1/competitions/comp_new/topics",
      ]);
      expect(requestBodies[2]).toEqual({ title: "Lomba Esai Nasional 2026", seenEditedAt: null });
      expect(requestBodies[3]).toEqual({ topics: ["law", "essay"] });
      expect(requestLog.filter((line) => line === "POST /api/v1/competitions")).toHaveLength(1);
    });

    it("says who changed the draft and opens its step 1 at the address it has now", async () => {
      stubFailedUpload();
      const usualFetch = globalThis.fetch;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const usual = await usualFetch(input, init);
          if (init?.method === "PATCH") {
            return jsonResponse(409, {
              error: {
                code: "competition_changed_by_other",
                details: {
                  editorName: "Dewi",
                  editedAt: "2026-01-05T01:00:00.000Z",
                  part: "main_fields",
                },
              },
            });
          }
          if (String(input) === "/api/v1/competitions/comp_new") {
            return jsonResponse(200, { competition: RENAMED });
          }
          return usual;
        }),
      );
      mountAndTypeTitle();
      pick("Hukum");
      await pickPosterThatFails();

      fireEvent.change(screen.getByLabelText(/Judul/), {
        target: { value: "Lomba Esai Nasional 2026" },
      });
      pick("Esai");
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith(
          "/institution/institusi-contoh/competitions/lomba-esai-nasional-2026/edit?langkah=1",
        ),
      );
      expect(
        screen.getByText("Dewi baru saja mengubah draf ini. Isian Anda tidak disimpan."),
      ).toBeTruthy();
      expect(requestLog.slice(2)).toEqual([
        "PATCH /api/v1/competitions/comp_new",
        "GET /api/v1/competitions/comp_new",
      ]);
    });

    it("sends nothing more when nothing was changed since", async () => {
      stubFailedUpload();
      mountAndTypeTitle();
      pick("Hukum");
      await pickPosterThatFails();

      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}2`));
      expect(requestLog).toEqual([
        "POST /api/v1/competitions",
        "POST /api/v1/competitions/comp_new/image-upload-url",
      ]);
    });

    it("asks for the Judul again and stays when it was emptied", async () => {
      stubFailedUpload();
      mountAndTypeTitle();
      pick("Hukum");
      await pickPosterThatFails();

      fireEvent.change(screen.getByLabelText(/Judul/), { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(await screen.findByText(NEEDS_TITLE_AND_TOPIC)).toBeTruthy();
      expect(requestLog).toHaveLength(2);
      expect(mockReplace).not.toHaveBeenCalled();
    });
  });

  describe("when the poster is stored after the draft was made", () => {
    const UPLOAD_URL = "https://storage.test/upload";
    const DOCUMENTS_URL = `${STEP_URL}1&baca=1#dokumen-kompetisi`;
    const DESCRIPTION_LABEL = /^Deskripsi/;

    const heldAnswer = () => {
      let release!: (response: Response) => void;
      const answer = new Promise<Response>((resolve) => {
        release = resolve;
      });
      return { answer, release };
    };

    // The first upload fails and every later one succeeds. `uploadAnswer` and `patchAnswer` let a
    // test hold or refuse the second upload's PUT and the PATCH.
    const stubPosterRoutes = ({
      uploadAnswer = () => new Response(null, { status: 200 }),
      patchAnswer = () => jsonResponse(200, { competition: CREATED }),
    }: {
      uploadAnswer?: () => Response | Promise<Response>;
      patchAnswer?: () => Response | Promise<Response>;
    } = {}) => {
      let grants = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          requestLog.push(`${init?.method ?? "GET"} ${url}`);
          if (url === UPLOAD_URL) return uploadAnswer();
          if (init?.method === "PATCH") {
            requestBodies.push(JSON.parse(String(init.body)));
            return patchAnswer();
          }
          if (url === "/api/v1/competitions") return jsonResponse(201, { competition: CREATED });
          if (url.endsWith("/image-upload-url")) {
            grants += 1;
            return grants === 1
              ? jsonResponse(500, {})
              : jsonResponse(200, { uploadUrl: UPLOAD_URL, fileKey: "key-1" });
          }
          return jsonResponse(201, { image: { id: "image-1", previewUrl: null } });
        }),
      );
    };

    const pickPoster = () => {
      const poster = new File(["x"], "poster.png", { type: "image/png" });
      fireEvent.change(document_input(), { target: { files: [poster] } });
    };

    const typeDescription = (value: string) => {
      fireEvent.change(screen.getByRole("textbox", { name: DESCRIPTION_LABEL }), {
        target: { value },
      });
    };

    const failThePosterOnce = async () => {
      mountAndTypeTitle();
      pick("Hukum");
      pickPoster();
      await waitFor(() =>
        expect(requestLog).toContain("POST /api/v1/competitions/comp_new/image-upload-url"),
      );
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    };

    it("sends the Deskripsi changed since before it opens the draft", async () => {
      const heldPatch = heldAnswer();
      stubPosterRoutes({ patchAnswer: () => heldPatch.answer });
      await failThePosterOnce();
      typeDescription("Deskripsi setelah unggahan gagal");

      pickPoster();

      await waitFor(() => expect(requestLog).toContain("PATCH /api/v1/competitions/comp_new"));
      expect(requestBodies).toEqual([
        { description: "Deskripsi setelah unggahan gagal", seenEditedAt: null },
      ]);
      expect(screen.getByRole("status").textContent).toContain("Membuat lomba…");
      expect(mockReplace).not.toHaveBeenCalled();

      await act(async () => {
        heldPatch.release(jsonResponse(200, { competition: CREATED }));
      });
      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(DOCUMENTS_URL));
    });

    it("sends what was typed while the poster was uploading", async () => {
      const heldUpload = heldAnswer();
      stubPosterRoutes({ uploadAnswer: () => heldUpload.answer });
      await failThePosterOnce();
      pickPoster();
      await waitFor(() => expect(requestLog).toContain(`PUT ${UPLOAD_URL}`));

      typeDescription("Diketik selagi poster diunggah");
      await act(async () => {
        heldUpload.release(new Response(null, { status: 200 }));
      });

      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(DOCUMENTS_URL));
      expect(requestBodies).toEqual([
        { description: "Diketik selagi poster diunggah", seenEditedAt: null },
      ]);
    });

    it("does nothing when the poster is stored after a card was pressed", async () => {
      const heldUpload = heldAnswer();
      stubPosterRoutes({ uploadAnswer: () => heldUpload.answer });
      await failThePosterOnce();
      pickPoster();
      await waitFor(() => expect(requestLog).toContain(`PUT ${UPLOAD_URL}`));
      fireEvent.click(screen.getByRole("button", { name: "Isi kontak panitia" }));
      await waitFor(() => expect(mockReplace).toHaveBeenCalled());

      await act(async () => {
        heldUpload.release(new Response(null, { status: 200 }));
      });
      // The upload is over once the stored poster can be removed again.
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Hapus gambar 1" })).toHaveProperty(
          "disabled",
          false,
        ),
      );

      expect(mockReplace.mock.calls).toEqual([[`${STEP_URL}1#kontak-peserta`]]);
    });

    it("stays on the page with the refusal and everything typed", async () => {
      stubPosterRoutes({
        patchAnswer: () => jsonResponse(400, { error: { code: "competition_invalid_value" } }),
      });
      await failThePosterOnce();
      typeDescription("Deskripsi yang ditolak");

      pickPoster();

      expect(
        await screen.findByText("Periksa judul, slug, dan topik lalu coba lagi."),
      ).toBeTruthy();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(screen.queryByText("Membuat lomba…")).toBeNull();
      expect(
        (screen.getByRole("textbox", { name: DESCRIPTION_LABEL }) as HTMLTextAreaElement).value,
      ).toBe("Deskripsi yang ditolak");
    });
  });

  it("sends the guidebook link typed on this screen with the draft", async () => {
    stubCreate();
    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.change(screen.getByLabelText("Tautan buku panduan"), {
      target: { value: " https://lomba.example/panduan.pdf " },
    });

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}2`));
    expect(requestBodies[0]).toMatchObject({ guidebookUrl: "https://lomba.example/panduan.pdf" });
  });

  it("carries the guidebook link as a text field that types an address", () => {
    mountAndTypeTitle();

    const field = screen.getByLabelText("Tautan buku panduan");

    expect(field.getAttribute("type")).toBe("text");
    expect(field.getAttribute("inputmode")).toBe("url");
    expect(field.getAttribute("autocapitalize")).toBe("none");
    expect(field.getAttribute("autocorrect")).toBe("off");
    expect(field.getAttribute("spellcheck")).toBe("false");
  });

  it("sends a guidebook link typed without http:// and shows the server's sentence", async () => {
    stubCreate(
      jsonResponse(400, {
        error: { code: "competition_invalid_value", details: { fields: ["guidebookUrl"] } },
      }),
    );
    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.change(screen.getByLabelText("Tautan buku panduan"), {
      target: { value: "chat.example" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(
      await screen.findByText(
        "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
      ),
    ).toBeTruthy();
    expect(requestBodies[0]).toMatchObject({ guidebookUrl: "chat.example" });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps the sentence of the code for another refused value", async () => {
    stubCreate(
      jsonResponse(400, {
        error: { code: "competition_invalid_value", details: { fields: ["slug"] } },
      }),
    );
    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.change(screen.getByLabelText("Tautan buku panduan"), {
      target: { value: "https://lomba.example" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText("Periksa judul, slug, dan topik lalu coba lagi.")).toBeTruthy();
    expect(
      screen.queryByText(
        "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
      ),
    ).toBeNull();
  });

  it("refuses a poster file it cannot take before any draft is made", async () => {
    stubCreate();
    mountAndTypeTitle();
    pick("Hukum");

    const document = new File(["x"], "poster.pdf", { type: "application/pdf" });
    fireEvent.change(document_input(), { target: { files: [document] } });

    expect(await screen.findByText("Gambar harus berupa JPEG, PNG, atau WebP.")).toBeTruthy();
    expect(requestLog).toEqual([]);
  });

  it("asks for the Judul and a topic before a poster, and uploads nothing", async () => {
    stubCreate();
    mountAndTypeTitle();

    const poster = new File(["x"], "poster.png", { type: "image/png" });
    fireEvent.change(document.getElementById("repost-image-input") as HTMLInputElement, {
      target: { files: [poster] },
    });

    expect(await screen.findByText(NEEDS_TITLE_AND_TOPIC)).toBeTruthy();
    expect(requestLog).toEqual([]);
  });

  it("shows the server's too many refusal in words", async () => {
    stubCreate(jsonResponse(400, { error: { code: "competition_topics_too_many" } }));

    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText("Maksimal 5 topik.")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each([
  { language: "id", title: /Judul/, topic: "Hukum", next: "Lanjut" },
  { language: "en", title: /Title/, topic: "Law", next: "Continue" },
] as const)("a new draft for another account, in $language", ({ language, ...names }) => {
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  it("sends the account of the page and says that the session changed", async () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <InstitutionCompetitionCreateShell
              institutionSlug="institusi-contoh"
              expectedUserId="user_recruiter"
            />
          </PageTransitionProvider>
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    const title = screen.getByLabelText<HTMLInputElement>(names.title);
    fireEvent.change(title, { target: { value: "Lomba Baru 2026" } });
    pick(names.topic);

    fireEvent.click(screen.getByRole("button", { name: names.next }));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_recruiter"]);
    expect(title.value).toBe("Lomba Baru 2026");
    vi.unstubAllGlobals();
  });
});
