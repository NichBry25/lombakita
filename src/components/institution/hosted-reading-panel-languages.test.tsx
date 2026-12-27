// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HostedReadingPanel } from "@/components/institution/hosted-reading-panel";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { HostedCategoryInput } from "@/server/competitions/hosted-cabang-fields";
import type { HostedProposal } from "@/server/competitions/hosted-reading-proposal";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import { stubStorageUploads } from "@/test/fake-storage-upload";

const COMPETITION_ID = "comp_1";
const BASE = `/api/v1/competitions/${COMPETITION_ID}`;

const plain = (text: string): string => text.replace(/\s+/g, " ");

const emptyProposal: HostedProposal = { competition: {}, contacts: [], cabang: [] };

const rina = { name: "Rina Pratama", phone: "6281234567890", roleLabel: "Ketua" };
const budi = { name: "Budi Santoso", phone: "6281234567891", roleLabel: "Humas" };

const essayCabang: HostedCategoryInput = {
  id: null,
  title: "Cabang Esai",
  registrationEnd: { date: "2027-08-15", time: "23.59" },
  submissionDeadline: { date: "2027-08-20", time: null },
  resultAnnouncement: { date: "2027-12-05", time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_team",
  feeWaves: [
    { amount: 50000, endsOn: "2027-08-10" },
    { amount: 75000, endsOn: null },
  ],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["essay"],
  description: "Esai bebas.",
  minimumParticipantEntries: null,
};

const unnamedFreeCabang: HostedCategoryInput = {
  ...essayCabang,
  title: "",
  registrationEnd: null,
  submissionDeadline: null,
  resultAnnouncement: null,
  audience: [],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  topics: [],
  description: null,
};

const fullProposal: HostedProposal = {
  competition: {
    title: "Olimpiade Sains Contoh",
    description: "Lomba sains untuk semua.",
    location: "offline",
    locationCity: "Bandung",
    guidebookUrl: "https://contoh.id/panduan",
    registrationStartAt: "2027-07-31T17:00:00.000Z",
    eventStartAt: "2027-09-30T17:00:00.000Z",
    eventEndAt: "2027-11-30T17:00:00.000Z",
  },
  contacts: [rina],
  cabang: [essayCabang, unnamedFreeCabang],
};

type ReadingParts = {
  proposal?: HostedProposal;
  checks?: ReadingCheck[];
  imageCutOff?: boolean;
  leftOutImagePositions?: number[];
  websiteSkipReason?: string | null;
};

const readingOf = (parts: ReadingParts) => ({
  proposal: fullProposal,
  checks: [],
  imageCutOff: false,
  imagesSent: 1,
  leftOutImagePositions: [],
  documentRead: false,
  websiteRead: false,
  websiteSkipReason: null,
  ...parts,
});

const storedCabang = {
  id: "cat_1",
  position: 0,
  title: "Cabang 1",
  registrationEnd: null,
  submissionDeadline: null,
  audience: [],
  mode: null,
  minTeamSize: null,
  maxTeamSize: null,
  feeState: null,
  feeWaves: [],
  topics: [],
  description: null,
  minimumParticipantEntries: null,
  groupLinks: [],
  resultAnnouncement: null,
};

const savedContactsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `ct_${index}`,
    name: `Panitia ${index}`,
    phone: `62812000000${index}0`,
    roleLabel: "Panitia",
  }));

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refusedWith = (code: string) =>
  jsonResponse(409, { error: { code, message: "Kalimat dari server." } });

type StubOptions = {
  reading?: ReadingParts;
  answers?: Record<string, () => Response | Promise<Response>>;
  savedContacts?: ReturnType<typeof savedContactsOf>;
};

const requestBodies: Record<string, unknown> = {};

const stubFetch = (options: StubOptions = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const entry = `${init?.method ?? "GET"} ${String(input)}`;
      if (init?.body) requestBodies[entry] = JSON.parse(String(init.body));
      const answer = options.answers?.[entry];
      if (answer) return answer();
      if (entry === `POST ${BASE}/reading`) {
        return jsonResponse(200, readingOf(options.reading ?? {}));
      }
      if (entry === `GET ${BASE}/categories`) {
        return jsonResponse(200, { categories: [storedCabang], locked: false });
      }
      if (entry === `GET ${BASE}/contacts`) {
        return jsonResponse(200, { contacts: options.savedContacts ?? [] });
      }
      return jsonResponse(200, {});
    }),
  );
};

const EMPTY_VALUES = {
  title: "",
  description: "",
  location: "",
  locationCity: "",
  guidebookUrl: "",
  registrationStartAt: "",
  eventStartAt: "",
  eventEndAt: "",
};

const mount = (language: AppLanguage = "en", currentValues = EMPTY_VALUES) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <HostedReadingPanel
          competitionId={COMPETITION_ID}
          expectedUserId="user_host"
          isPublished={false}
          startsOpen
          isReadOnly={false}
          currentValues={currentValues}
          mainEditedAt={null}
          onSaved={() => {}}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const WORDS = {
  id: { read: "Isian AI", next: "Berikutnya", save: "Simpan yang dipilih" },
  en: { read: "AI Fill", next: "Next", save: "Save selected" },
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const openResult = async (language: AppLanguage = "en") => {
  press(WORDS[language].read);
  await screen.findByRole("button", {
    name: new RegExp(`^(${WORDS[language].next}|${WORDS[language].save})$`),
  });
};

const saveFromLastPage = async (language: AppLanguage = "en") => {
  const { next, save } = WORDS[language];
  while (screen.queryByRole("button", { name: next }) !== null) press(next);
  fireEvent.click(await screen.findByRole("button", { name: save }));
};

const chooseFile = (name: string, type: string, size?: number) => {
  const file = new File(["%PDF-1.4"], name, { type });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*="pdf"]')!;
  fireEvent.change(input, { target: { files: [file] } });
};

// Each row of the pop-up as its parts in the order drawn: the name, the notes, the badge, the lines.
const rowsShown = () =>
  Array.from(document.querySelectorAll(".repost-reading-row"), (row) =>
    Array.from(row.querySelectorAll("label > span, p, span.status-badge, li"), (part) =>
      plain(part.textContent ?? ""),
    ),
  );

const linesBelowRows = () =>
  Array.from(document.querySelectorAll("form#hosted-reading-result > p.form-help"), (line) =>
    plain(line.textContent ?? ""),
  );

beforeEach(() => {
  for (const key of Object.keys(requestBodies)) delete requestBodies[key];
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the sources of the hosted AI Fill on an English page", () => {
  it("names the document, the website and the button in English", () => {
    mount();

    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(
      screen.getByText("Optional document in one of these formats: PDF or DOCX. Max. 10 MB."),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Competition website link/)).toBeTruthy();
    expect(
      screen.getByText("One page of a website about the competition, not social media."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "AI Fill" })).toBeTruthy();
    expect(screen.getByText("The document you upload is read with AI.")).toBeTruthy();
  });

  it.each([
    [
      "notes.txt",
      "text/plain",
      undefined,
      "The document must be in one of these formats: PDF or DOCX.",
    ],
    ["guide.pdf", "application/pdf", 10 * 1024 * 1024 + 1, "The document is larger than 10 MB."],
  ])("refuses the chosen file %s in English", (name, type, size, sentence) => {
    mount();

    chooseFile(name, type, size);

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("names the button that releases a chosen document", () => {
    mount();

    chooseFile("guide.pdf", "application/pdf");

    expect(screen.getByRole("button", { name: "Remove document" })).toBeTruthy();
  });
});

describe("the hosted AI Fill at work on an English page", () => {
  it("stays busy under its English name while the reading runs", async () => {
    let answer: (response: Response) => void = () => {};
    const pending = () => new Promise<Response>((resolve) => (answer = resolve));
    stubFetch({ answers: { [`POST ${BASE}/reading`]: pending } });
    mount();

    press("AI Fill");

    const button = screen.getByRole("button", { name: "AI Fill" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(async () => answer(jsonResponse(200, readingOf({}))));
  });

  it("says in English that nothing was found", async () => {
    stubFetch({ reading: { proposal: emptyProposal } });
    mount();

    press("AI Fill");

    expect(
      await screen.findByText(
        "Nothing could be taken from this post. Fill in the fields manually.",
      ),
    ).toBeTruthy();
  });

  it.each([
    [
      "repost_reading_rate_limited",
      "The automatic reading has been used too many times. Try again later.",
    ],
    ["no_such_code", "Could not read the post. Try again or fill in the fields manually."],
  ])("shows the refusal, or the fallback of the reading, for %s", async (code, sentence) => {
    stubFetch({ answers: { [`POST ${BASE}/reading`]: () => refusedWith(code) } });
    mount();

    press("AI Fill");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says in English that the request could not be sent", async () => {
    const broken = () => Promise.reject(new TypeError("offline"));
    stubFetch({ answers: { [`POST ${BASE}/reading`]: broken } });
    mount();

    press("AI Fill");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it("says in English that the document could not be uploaded", async () => {
    const grant = () =>
      jsonResponse(201, {
        uploadUrl: "https://storage.example.test/put",
        fileKey: "reading/key-1.pdf",
      });
    stubFetch({ answers: { [`POST ${BASE}/reading-document-upload-url`]: grant } });
    const uploads = stubStorageUploads();
    mount();
    chooseFile("guide.pdf", "application/pdf");

    press("AI Fill");
    await waitFor(() => expect(uploads).toHaveLength(1));
    act(() => uploads[0]!.answer(403));

    expect(await screen.findByText("Could not upload the document. Try again.")).toBeTruthy();
  });
});

describe("the result of the hosted AI Fill on an English page", () => {
  const allPartsRead = {
    imageCutOff: true,
    leftOutImagePositions: [2],
    websiteSkipReason: "website_unreachable",
  };
  const titledValues = { ...EMPTY_VALUES, title: "Lomba Lama" };
  const competitionRows = [
    ["Title", "Replaces the current entry", "Olimpiade Sains Contoh"],
    ["Competition description", "Lomba sains untuk semua."],
    ["Location", "Offline"],
    ["City", "Bandung"],
    ["Guidebook link", "Needs a check", "https://contoh.id/panduan"],
    ["Registration opens", "1 August 2027"],
    ["Event start", "1 October 2027"],
    ["Event end", "1 December 2027"],
  ];
  const contactRows = [["Rina Pratama", "Needs a check", "Ketua · +6281234567890"]];
  const essayRows = [
    ["Branch name", "Cabang Esai"],
    ["Registration closes", "15 August 2027 at 23.59"],
    ["Submission deadline", "20 August 2027"],
    ["Results announcement date", "5 December 2027"],
    ["Audience", "University students"],
    ["Individual or team", "Team"],
    ["Minimum team members", "2"],
    ["Maximum team members", "4"],
    ["Registration fee", "Fee Rp 50,000 until 10 August 2027, Rp 75,000 until registration closes"],
    ["Topics", "Essay"],
    ["Branch description", "Esai bebas."],
  ];
  const unnamedRows = [
    ["Individual or team", "Individual"],
    ["Registration fee", "Free"],
  ];

  it("draws every page with its heading and each kind of row", async () => {
    stubFetch({ reading: allPartsRead });
    mount("en", titledValues);

    await openResult();

    expect(screen.getByRole("dialog", { name: "Reading result" })).toBeTruthy();
    const pages = [
      { heading: "Competition details", rows: competitionRows },
      { heading: "Committee contacts", rows: contactRows },
      { heading: "Cabang Esai", rows: essayRows },
      { heading: "Branch 2", rows: unnamedRows },
    ];
    for (const [index, page] of pages.entries()) {
      expect(screen.getByText(`Page ${index + 1} of 4`)).toBeTruthy();
      expect(screen.getByRole("heading", { name: page.heading })).toBeTruthy();
      expect(rowsShown()).toEqual(page.rows);
      if (index < pages.length - 1) press("Next");
    }
    expect(linesBelowRows()).toEqual([
      "Image 3 was not read because it is too large.",
      "Could not read the website: the page cannot be opened.",
      "The image looks cut off. Check whether part of the poster is in another upload.",
    ]);
    expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save selected" })).toBeTruthy();
  });

  it("offers both cabang choices in English", async () => {
    stubFetch({ reading: { proposal: { ...emptyProposal, cabang: [essayCabang] } } });
    mount();

    await openResult();

    expect(screen.getByRole("radio", { name: "Add as a new branch" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Fill in the existing branch" })).toBeTruthy();
  });

  it("fills the competition, the branches and the contacts, and says each is saved", async () => {
    mount();
    await openResult();

    await saveFromLastPage();

    expect(await screen.findByText("Competition details saved.")).toBeTruthy();
    expect(await screen.findByText("Branch saved.")).toBeTruthy();
    expect(await screen.findByText("Contacts saved.")).toBeTruthy();
    expect(requestBodies[`PATCH ${BASE}`]).toEqual({
      ...fullProposal.competition,
      seenEditedAt: null,
    });
    const sent = requestBodies[`PUT ${BASE}/categories`] as {
      categories: Array<Record<string, unknown>>;
    };
    expect(sent.categories).toHaveLength(2);
    expect(sent.categories[0]).toMatchObject({ title: "Cabang Esai", mode: "team" });
  });

  it.each([
    [1, 9, "1 contact was not added because it already exists or would exceed the limit of 10."],
    [
      2,
      10,
      "2 contacts were not added because they already exist or would exceed the limit of 10.",
    ],
  ])("says in English that %i contacts were left out", async (_, savedCount, sentence) => {
    stubFetch({
      reading: { proposal: { ...emptyProposal, contacts: [rina, budi] } },
      savedContacts: savedContactsOf(savedCount),
    });
    mount();
    await openResult();

    await saveFromLastPage();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["website_unreachable", "Could not read the website: the page cannot be opened."],
    ["website_not_html", "Could not read the website: this link is not a web page."],
    ["website_too_large", "Could not read the website: the page is too large."],
    ["website_no_text", "Could not read the website: the page contains no text."],
  ])("says why the website was not read for %s", async (websiteSkipReason, sentence) => {
    const proposal = { ...emptyProposal, contacts: [rina] };
    stubFetch({ reading: { proposal, websiteSkipReason } });
    mount();

    await openResult();

    expect(linesBelowRows()).toEqual([sentence]);
  });

  it("draws a row that needs a check for each reason", async () => {
    const checkOf = (
      field: ReadingCheck["field"],
      reason: ReadingCheck["reason"],
      candidates: ReadingCheck["candidates"] = [],
      suggestion: string | null = null,
    ): ReadingCheck => ({
      field,
      reason,
      candidates,
      suggestion,
      cabangIndex: null,
      cabangLabel: field === "fee" ? "Cabang Esai" : null,
    });
    const checks = [
      checkOf("fee", "sources_differ", [
        { source: "poster", value: "50000 per orang" },
        { source: "document", value: "45000, 60000 per tim" },
      ]),
      checkOf("event_start", "sources_differ", [
        { source: "caption", value: "2027-08-02" },
        { source: "website", value: "2027-10-03" },
      ]),
      checkOf("location", "not_stated"),
      checkOf("guidebook_link", "qr_only"),
      checkOf("prize_total", "words_only", [{ source: "poster", value: "lima juta" }]),
      checkOf(
        "result_date",
        "date_before_close",
        [{ source: null, value: "2027-03-05" }],
        "2028-03-05",
      ),
      checkOf("competition_title", "named_after_event"),
      checkOf("awarding_date", "awarding_out_of_order", [{ source: null, value: "2027-05-07" }]),
    ];
    stubFetch({ reading: { proposal: emptyProposal, checks } });
    mount();

    press("AI Fill");
    await screen.findByRole("button", { name: "Dismiss" });

    expect(rowsShown()).toEqual([
      [
        "Registration fee · Cabang Esai",
        "Needs a check",
        "Poster: Rp 50,000 per person",
        "Document: Rp 45,000, Rp 60,000 per team",
      ],
      ["Event start", "Needs a check", "Caption: 2 August 2027", "Website: 3 October 2027"],
      ["Location", "Needs a check", "Needs a check: not stated in the sources"],
      [
        "Guidebook link",
        "Needs a check",
        "There is only a QR code. Scan the code, then fill in the link.",
      ],
      ["Total prizes (rupiah)", "Needs a check", "Poster: lima juta"],
      [
        "Results announcement",
        "Needs a check",
        "Read as 5 March 2027, before registration closes. It may mean 5 March 2028.",
      ],
      ["Branch name", "Needs a check", "Needs a check: same as the competition title"],
      [
        "Award ceremony",
        "Needs a check",
        "Read as 7 May 2027, before the results announcement, the event end, the event start or the close of registration.",
      ],
    ]);
  });
});

describe("every refusal in both languages", () => {
  const titleOnly = { ...emptyProposal, competition: { title: "Olimpiade Sains Contoh" } };
  const contactOnly = { ...emptyProposal, contacts: [rina] };

  it.each([
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_host_check_pending",
      "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
      "The draft is locked while the check runs. Withdraw the check request to change it.",
    ],
    [
      "no_such_code",
      "Perubahan gagal disimpan. Coba lagi.",
      "Could not save the changes. Try again.",
    ],
  ])("says why a competition save was refused with %s", async (code, indonesian, english) => {
    const sentences = { id: indonesian, en: english };
    for (const language of ["id", "en"] as const) {
      stubFetch({
        reading: { proposal: titleOnly },
        answers: { [`PATCH ${BASE}`]: () => refusedWith(code) },
      });
      mount(language);
      await openResult(language);

      await saveFromLastPage(language);

      expect(await screen.findByText(sentences[language])).toBeTruthy();
      cleanup();
    }
  });

  it.each([
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_host_check_pending",
      "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
      "The draft is locked while the check runs. Withdraw the check request to change it.",
    ],
    [
      "no_such_code",
      "Kontak gagal disimpan. Coba lagi.",
      "Could not save the contacts. Try again.",
    ],
  ])("says why a contacts save was refused with %s", async (code, indonesian, english) => {
    const sentences = { id: indonesian, en: english };
    for (const language of ["id", "en"] as const) {
      stubFetch({
        reading: { proposal: contactOnly },
        answers: { [`PUT ${BASE}/contacts`]: () => refusedWith(code) },
      });
      mount(language);
      await openResult(language);

      await saveFromLastPage(language);

      expect(await screen.findByText(sentences[language])).toBeTruthy();
      cleanup();
    }
  });

  it("says in English that a save could not be sent", async () => {
    stubFetch({
      reading: { proposal: titleOnly },
      answers: { [`PATCH ${BASE}`]: () => Promise.reject(new TypeError("offline")) },
    });
    mount();
    await openResult();

    await saveFromLastPage();

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("a sentence any route can send, on the hosted AI Fill in English", () => {
  const titleOnly = { ...emptyProposal, competition: { title: "Olimpiade Sains Contoh" } };
  const contactOnly = { ...emptyProposal, contacts: [rina] };

  it.each([
    ["competition", titleOnly, `PATCH ${BASE}`],
    ["contacts", contactOnly, `PUT ${BASE}/contacts`],
  ] as const)("reads in English when the %s save is refused", async (_part, proposal, entry) => {
    stubFetch({
      reading: { proposal },
      answers: { [entry]: () => refusedWith("unauthenticated") },
    });
    mount("en");
    await openResult("en");

    await saveFromLastPage("en");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
