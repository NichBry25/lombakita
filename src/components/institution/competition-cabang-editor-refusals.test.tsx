// @vitest-environment jsdom
//
// Every refusal in both languages: each code and reason of a save goes through the control that can
// receive it, the branch editor, the AI Fill panel and the pictures of a hosted competition. An
// Indonesian page shows the server's sentence or the one the page already had.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CompetitionImageSection } from "@/components/competitions/competition-image-section";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { CompetitionCabangEditor } from "./competition-cabang-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";
import { HostedReadingPanel } from "./hosted-reading-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/institution/inst/competitions/comp/edit",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SERVER_SENTENCE = "Kalimat dari server.";

type AnswerDetails = { fields?: string[]; reason?: string; limit?: number };

const refusal = (code: string, details?: AnswerDetails): Response =>
  new Response(JSON.stringify({ error: { code, message: SERVER_SENTENCE, details } }), {
    status: 409,
  });

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const stubFetch = (answerOf: (entry: string) => Response) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      answerOf(`${init?.method ?? "GET"} ${String(input)}`),
    ),
  );
};

// ── The branch editor ────────────────────────────────────────────────────────────────────────

const STORED_CABANG = {
  id: "cat_1",
  position: 0,
  title: "Biologi",
  registrationEnd: { date: "2027-03-10", time: null },
  submissionDeadline: { date: "2027-03-20", time: null },
  audience: ["umum"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeWaves: [
    { amount: 50_000, endsOn: "2027-03-01" },
    { amount: 75_000, endsOn: null },
  ],
  topics: ["hackathon"],
  description: "Deskripsi",
  minimumParticipantEntries: 5,
  groupLinks: [{ url: "https://chat.example.test/a", description: "Grup" }],
  resultAnnouncement: { date: "2027-03-27", time: null },
};

const reportPart = vi.fn<ReportCompetitionEditorPart>();

const savedPart = (): CompetitionEditorPart => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "cabang");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the branch editor reported no part");
  return part;
};

const saveRefused = async (
  language: AppLanguage,
  answer: () => Response,
): Promise<CompetitionPartSaveResult> => {
  reportPart.mockClear();
  stubFetch((entry) => {
    if (entry.includes("/prizes")) return okJson({ prizes: [], locked: false });
    if (entry.startsWith("PUT")) return answer();
    return okJson({ categories: [STORED_CABANG], locked: false });
  });
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionCabangEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});

  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await savedPart().save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

type CodeRow = [code: string, id: string, en: string];

const SAVE_FALLBACK_ID = "Detail lomba gagal disimpan. Coba lagi.";

const CODE_ROWS: CodeRow[] = [
  ["competition_not_found", SERVER_SENTENCE, "Competition not found."],
  [
    "competition_frozen",
    SERVER_SENTENCE,
    "Staff are checking this competition. Changes can be made after the check is finished.",
  ],
  [
    "competition_public_edit_blocked_trust_removed",
    SERVER_SENTENCE,
    "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
  ],
  [
    "competition_invalid_payload",
    SERVER_SENTENCE,
    "The request cannot be processed. Reload the page, then try again.",
  ],
  ["competition_invalid_value", SERVER_SENTENCE, "Check the form entries, then try again."],
  ["competition_not_draft", SERVER_SENTENCE, "This competition can no longer be changed."],
  [
    "competition_field_immutable",
    SERVER_SENTENCE,
    "Some fields cannot be changed after the competition is published.",
  ],
  [
    "competition_post_publish_blocked",
    SERVER_SENTENCE,
    "This change cannot be saved after the competition is published.",
  ],
  [
    "competition_publish_validation_failed",
    SERVER_SENTENCE,
    "Required fields of a published competition cannot be emptied.",
  ],
  [
    "competition_changed_during_edit",
    SERVER_SENTENCE,
    "This competition was just changed or published. Reload the page, then try again.",
  ],
  [
    "competition_close_waits_for_transfer_review",
    SERVER_SENTENCE,
    "Registration cannot be extended yet, because a proof of transfer is still waiting for verification. First verify or reject that proof of transfer, then save again.",
  ],
  [
    "competition_categories_locked_after_publish",
    SERVER_SENTENCE,
    "The list of branches is locked after the competition is published. Branches cannot be added or removed.",
  ],
  [
    "competition_category_referenced",
    SERVER_SENTENCE,
    "This branch already has registrants, teams or a fee consent, so it cannot be deleted.",
  ],
  [
    "competition_category_close_locked",
    SERVER_SENTENCE,
    "The registration close of this branch cannot be changed because the branch is already canceled or confirmed.",
  ],
  [
    "competition_category_not_found",
    SERVER_SENTENCE,
    "The branch was not found in this competition.",
  ],
  [
    "competition_fee_locked_after_publish",
    SERVER_SENTENCE,
    "The registration fee cannot be changed after the competition is published.",
  ],
  [
    "competition_fee_blocked_active_registrations",
    SERVER_SENTENCE,
    "The registration fee cannot be changed because this competition still has active registered participants. Contact Lombakita staff.",
  ],
  [
    "competition_institution_not_verified",
    SERVER_SENTENCE,
    "The institution must be verified before it can charge a registration fee. Free competitions can still be published.",
  ],
  [
    "payment_instructions_missing",
    SERVER_SENTENCE,
    "The payment details of the institution are not filled in yet. The institution owner fills them in under Settings.",
  ],
  [
    "fee_rule_not_in_force",
    SERVER_SENTENCE,
    "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
  ],
  // The codes whose sentences the page had before this map.
  [
    "forbidden",
    "Anda tidak punya akses untuk mengubah repost ini.",
    "You do not have access to change this repost.",
  ],
  [
    "competition_organizer_contact_missing",
    "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
    "Add at least one committee contact before you save.",
  ],
  [
    "competition_host_check_pending",
    "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
    "The draft is locked while the check runs. Withdraw the check request to change it.",
  ],
  [
    "competition_not_hosted",
    "Lomba ini dikelola di luar Lombakita. Pendaftaran dan pembayaran dilakukan lewat tautan penyelenggara.",
    "This competition is run outside Lombakita. Registration and payment are done through the organizer's link.",
  ],
  [
    "session_user_mismatch",
    "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    "The session has changed to another account. Reload the page and try again.",
  ],
  [
    "unauthenticated",
    "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.",
    "Your session has ended. Sign in again, then try again.",
  ],
  [
    "account_suspended",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "account_state_unavailable",
    "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.",
    "The status of your account cannot be checked yet. Try again in a moment.",
  ],
  // The guard failed, so the page has only its general sentence.
  ["access_guard_failed", SERVER_SENTENCE, "Could not save the competition details. Try again."],
  // A code with no sentence.
  ["no_such_code", SERVER_SENTENCE, "Could not save the competition details. Try again."],
];

describe("every refusal in both languages of a branch save, by its code", () => {
  it.each(CODE_ROWS)("words %s in Indonesian", async (code, id) => {
    const result = await saveRefused("id", () => refusal(code));

    expect(result).toEqual({ ok: false, errorMessage: id });
  });

  it.each(CODE_ROWS)("words %s in English", async (code, _id, en) => {
    const result = await saveRefused("en", () => refusal(code));

    expect(result).toEqual({ ok: false, errorMessage: en });
  });

  it("shows the sentence of the editor for an Indonesian answer with no message", async () => {
    const result = await saveRefused(
      "id",
      () => new Response(JSON.stringify({ error: { code: "no_such_code" } }), { status: 409 }),
    );

    expect(result).toEqual({ ok: false, errorMessage: SAVE_FALLBACK_ID });
  });
});

type ReasonRow = [reason: string, field: string, en: string, code?: string, limit?: number];

const INVALID = "competition_invalid_value";

const REASON_ROWS: ReasonRow[] = [
  ["branches_missing", "categories", "A competition needs at least one branch."],
  ["too_many_branches", "categories", "Max. 20 competition branches.", INVALID, 20],
  [
    "free_wave_price",
    "categories.0.feeWaves.0.amount",
    "The price of every fee period must be more than Rp0.",
  ],
  [
    "wave_end_not_before_close",
    "categories.0.feeWaves.0.endsOn",
    "The end date of a fee period must be before the branch's registration closing date.",
  ],
  [
    "wave_end_after_close",
    "categories.0.feeWaves.0.endsOn",
    "The end date of a fee period cannot be after registration closes.",
  ],
  [
    "team_size_below_minimum",
    "categories.0.minTeamSize",
    "In team mode, set the minimum team members to 2 or more.",
    INVALID,
    2,
  ],
  ["group_link_missing", "categories.0.groupLinks.0.url", "Enter the address of the group link."],
  [
    "not_a_web_link",
    "categories.0.groupLinks.0.url",
    "Group link must start with http:// or https://.",
  ],
  [
    "group_link_hidden_characters",
    "categories.0.groupLinks.0.url",
    "The group link holds hidden characters. Type the link again.",
  ],
  [
    "group_link_note_not_one_line",
    "categories.0.groupLinks.0.description",
    "The group link description must be on one line.",
  ],
  [
    "group_link_note_hidden_characters",
    "categories.0.groupLinks.0.description",
    "The group link description holds hidden characters. Type the description again.",
  ],
  [
    "too_long",
    "categories.0.groupLinks.0.description",
    "Group link description is too long. Max. 80 characters.",
    INVALID,
    80,
  ],
  ["too_many_group_links", "categories.0.groupLinks", "Max. 5 group links per branch.", INVALID, 5],
  ["too_many_group_links", "categories.0.groupLinks", "Max. 1 group link per branch.", INVALID, 1],
  [
    "group_link_repeated",
    "categories.0.groupLinks.0.url",
    "This group link is already on this branch.",
  ],
  [
    "submission_outside_event",
    "categories.0.submissionDeadline",
    "The submission deadline must be after the competition starts and no later than when it ends.",
  ],
  [
    "close_not_after_today",
    "categories.0.registrationEnd",
    "The registration close date must be after today.",
  ],
  [
    "registration_end_not_after_start",
    "categories.0.registrationEnd",
    "Must be after registration starts.",
  ],
  [
    "event_start_not_after_registration_end",
    "categories.0.registrationEnd",
    "The event must start after registration ends.",
  ],
  [
    "event_ends_before_start",
    "categories.0.submissionDeadline",
    "The event must end after it starts.",
  ],
  [
    "results_before_event_end",
    "categories.0.resultAnnouncement",
    "The results announcement must be on or after the end of the event.",
  ],
  [
    "minimum_only_lowered_before_close",
    "categories.0.minimumParticipantEntries",
    "The minimum number of participants can only be lowered, and only before registration for the branch closes.",
    "competition_field_immutable",
  ],
  ["not_a_date", "categories.0.registrationEnd", "Registration closes is not a valid date."],
  ["not_a_time", "categories.0.registrationEnd", "The time in Registration closes is not valid."],
  [
    "not_a_whole_number",
    "categories.0.minTeamSize",
    "Minimum team members must be a valid whole number.",
  ],
  ["below_one", "categories.0.minTeamSize", "Minimum team members must be at least 1."],
  [
    "min_members_above_max",
    "categories.0.minTeamSize",
    "Minimum team members cannot be more than the maximum team members.",
  ],
  ["fee_missing", "categories.0.feeWaves", "Enter at least one fee."],
  ["fee_amount_missing", "categories.0.feeWaves.0.amount", "Fee (rupiah) is required."],
  [
    "wave_end_date_missing",
    "categories.0.feeWaves.0.endsOn",
    "Only the last fee period can have no end date.",
  ],
  [
    "wave_end_dates_not_rising",
    "categories.0.feeWaves.0.endsOn",
    "The end date of a fee period must be later than the one before it.",
  ],
  [
    "over_character_limit",
    "categories.0.description",
    "Branch description is too long. Max. 500 characters.",
    INVALID,
    500,
  ],
  ["too_many_topics", "categories.0.topics", "Max. 3 topics.", INVALID, 3],
  ["too_many_fee_waves", "categories.0.feeWaves", "Max. 5 fee periods.", INVALID, 5],
];

describe("every refusal in both languages of a branch save, by its reason", () => {
  it.each(REASON_ROWS)(
    "words %s on %s in English, below the field and in the banner",
    async (reason, field, en, code = INVALID, limit) => {
      const result = await saveRefused("en", () =>
        refusal(code, { fields: [field], reason, limit }),
      );

      expect(result).toEqual({ ok: false, errorMessage: en });
      expect(screen.getByText(en)).toBeTruthy();
    },
  );

  it.each(REASON_ROWS)(
    "keeps the server's sentence for %s on %s in Indonesian",
    async (reason, field, _en, code = INVALID, limit) => {
      const result = await saveRefused("id", () =>
        refusal(code, { fields: [field], reason, limit }),
      );

      expect(result).toEqual({ ok: false, errorMessage: SERVER_SENTENCE });
      expect(screen.getByText(SERVER_SENTENCE)).toBeTruthy();
    },
  );

  it("shows the sentence of the code in English for an answer with no reason", async () => {
    const result = await saveRefused("en", () =>
      refusal(INVALID, { fields: ["categories.0.minTeamSize"] }),
    );

    const sentence = "Check the form entries, then try again.";
    expect(result).toEqual({ ok: false, errorMessage: sentence });
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("shows the sentence of the code for a reason whose limit is missing", async () => {
    const result = await saveRefused("en", () =>
      refusal(INVALID, { fields: ["categories.0.groupLinks"], reason: "too_many_group_links" }),
    );

    expect(result).toEqual({ ok: false, errorMessage: "Check the form entries, then try again." });
  });
});

const YEAR_SENTENCES = {
  id: "Periksa tahunnya. Isi tahun antara 2000 dan 2100.",
  en: "Check the year. Enter a year between 2000 and 2100.",
};

const yearRefusal = (field: string): Response =>
  new Response(
    JSON.stringify({
      error: {
        code: INVALID,
        message: YEAR_SENTENCES.id,
        details: { fields: [field], reason: "implausible_year" },
      },
    }),
    { status: 400 },
  );

// Each date of the stored cabang is another day, so the value names the field.
const YEAR_FIELDS = [
  ["categories.0.registrationEnd", "2027-03-10"],
  ["categories.0.submissionDeadline", "2027-03-20"],
  ["categories.0.resultAnnouncement", "2027-03-27"],
  ["categories.0.feeWaves.0.endsOn", "2027-03-01"],
];

describe.each(["id", "en"] as const)("a refused year of a branch date in %s", (language) => {
  it.each(YEAR_FIELDS)("stands under %s", async (field, storedValue) => {
    await saveRefused(language, () => yearRefusal(field!));

    const marked = [...document.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]')];
    expect(marked.map((input) => input.value)).toEqual([storedValue]);
    const describedBy = marked[0]!.getAttribute("aria-describedby")!.split(" ")[0]!;
    expect(document.getElementById(describedBy)?.textContent).toBe(YEAR_SENTENCES[language]);
  });
});

// ── The AI Fill panel ────────────────────────────────────────────────────────────────────────

const BASE = "/api/v1/competitions/comp_1";

const PANEL_BUTTONS = {
  id: { read: "Isian AI", next: "Berikutnya", save: "Simpan yang dipilih" },
  en: { read: "AI Fill", next: "Next", save: "Save selected" },
};

const PROPOSED_CABANG = {
  id: null,
  title: "Cabang Esai",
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
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  minimumParticipantEntries: null,
};

const READING = {
  proposal: { competition: {}, contacts: [], cabang: [PROPOSED_CABANG] },
  checks: [],
  imageCutOff: false,
  imagesSent: 1,
  leftOutImagePositions: [],
  documentRead: false,
  websiteRead: false,
  websiteSkipReason: null,
};

const mountPanel = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <HostedReadingPanel
          competitionId="comp_1"
          expectedUserId="user_host"
          isPublished={false}
          startsOpen
          isReadOnly={false}
          currentValues={{
            title: "",
            description: "",
            location: "",
            locationCity: "",
            guidebookUrl: "",
            registrationStartAt: "",
            eventStartAt: "",
            eventEndAt: "",
          }}
          mainEditedAt={null}
          onSaved={() => {}}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const pressButton = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

type PanelRow = [code: string, language: AppLanguage, sentence: string];

const FILE_CODE_ROWS: PanelRow[] = [
  ["competition_not_found", "id", SERVER_SENTENCE],
  ["competition_not_found", "en", "Competition not found."],
  ["competition_frozen", "id", SERVER_SENTENCE],
  [
    "competition_frozen",
    "en",
    "Staff are checking this competition. Changes can be made after the check is finished.",
  ],
  ["competition_public_edit_blocked_trust_removed", "id", SERVER_SENTENCE],
  [
    "competition_public_edit_blocked_trust_removed",
    "en",
    "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
  ],
];

describe("every refusal in both languages of an AI Fill reading", () => {
  it.each<PanelRow>([
    ...FILE_CODE_ROWS,
    ["no_such_code", "id", SERVER_SENTENCE],
    ["no_such_code", "en", "Could not read the post. Try again or fill in the fields manually."],
  ])("words %s in %s", async (code, language, sentence) => {
    stubFetch(() => refusal(code));
    mountPanel(language);

    pressButton(PANEL_BUTTONS[language].read);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each<PanelRow>([
    ...FILE_CODE_ROWS,
    ["no_such_code", "id", SERVER_SENTENCE],
    ["no_such_code", "en", "Could not upload the document. Try again."],
  ])("words %s of a document upload in %s", async (code, language, sentence) => {
    stubFetch(() => refusal(code));
    mountPanel(language);
    const file = new File(["%PDF-1.4"], "guide.pdf", { type: "application/pdf" });
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*="pdf"]')!;
    fireEvent.change(input, { target: { files: [file] } });

    pressButton(PANEL_BUTTONS[language].read);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages of the branches the AI Fill saves", () => {
  it.each<[string, AnswerDetails | undefined, AppLanguage, string]>([
    ["competition_category_referenced", undefined, "id", SERVER_SENTENCE],
    [
      "competition_category_referenced",
      undefined,
      "en",
      "This branch already has registrants, teams or a fee consent, so it cannot be deleted.",
    ],
    [
      INVALID,
      { fields: ["categories"], reason: "too_many_branches", limit: 20 },
      "en",
      "Max. 20 competition branches.",
    ],
    [
      INVALID,
      { fields: ["categories.0.registrationEnd"], reason: "close_not_after_today" },
      "en",
      "The registration close date must be after today.",
    ],
    [
      INVALID,
      { fields: ["categories.0.prizeTotalAmount"], reason: "not_above_zero" },
      "en",
      "Total prizes (rupiah) must be more than zero.",
    ],
    [
      INVALID,
      { fields: ["categories.0.prizeFirstAmount"], reason: "first_prize_above_total" },
      "en",
      "First place prize (rupiah) cannot be more than the total prizes.",
    ],
    [
      INVALID,
      { fields: ["categories.0.registrationEnd"], reason: "implausible_year" },
      "en",
      "Check the year. Enter a year between 2000 and 2100.",
    ],
    [
      INVALID,
      { fields: ["categories.0.registrationEnd"], reason: "implausible_year" },
      "id",
      SERVER_SENTENCE,
    ],
    ["no_such_code", undefined, "en", "Could not save the competition branches. Try again."],
  ])("words %s %o in %s", async (code, details, language, sentence) => {
    stubFetch((entry) => {
      if (entry === `POST ${BASE}/reading`) return okJson(READING);
      if (entry === `PUT ${BASE}/categories`) return refusal(code, details);
      return okJson({ categories: [], locked: false });
    });
    mountPanel(language);
    const buttons = PANEL_BUTTONS[language];
    pressButton(buttons.read);
    await screen.findByRole("button", { name: new RegExp(`^(${buttons.next}|${buttons.save})$`) });
    while (screen.queryByRole("button", { name: buttons.next }) !== null) {
      pressButton(buttons.next);
    }

    fireEvent.click(await screen.findByRole("button", { name: buttons.save }));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

// ── The pictures ─────────────────────────────────────────────────────────────────────────────

const mountPictures = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionImageSection
          competitionId="comp_1"
          apiBasePath="/api/v1/competitions"
          heading="Poster"
          helpText="Help"
          initialImages={[
            { id: "image-1", previewUrl: null },
            { id: "image-2", previewUrl: null },
          ]}
          expectedUserId="user_host"
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const PICTURE_BUTTONS = {
  id: {
    first: "Hapus gambar 1",
    confirm: "Hapus gambar",
    later: "Pindahkan gambar 1 lebih akhir",
  },
  en: { first: "Delete image 1", confirm: "Delete image", later: "Move image 1 later" },
};

const deleteFirstPicture = (language: AppLanguage) => {
  pressButton(PICTURE_BUTTONS[language].first);
  const dialog = screen.getByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: PICTURE_BUTTONS[language].confirm }));
};

const choosePicture = () => {
  const file = new File([new Uint8Array(10)], "poster.png", { type: "image/png" });
  fireEvent.change(document.getElementById("repost-image-input")!, {
    target: { files: [file] },
  });
};

describe("every refusal in both languages of a picture of a hosted competition", () => {
  it.each<PanelRow>([
    ...FILE_CODE_ROWS,
    ["no_such_code", "id", SERVER_SENTENCE],
    ["no_such_code", "en", "Could not delete the image. Try again."],
  ])("words %s of a deletion in %s", async (code, language, sentence) => {
    stubFetch(() => refusal(code));
    mountPictures(language);

    deleteFirstPicture(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  const FROZEN_ROWS = FILE_CODE_ROWS.filter(([code]) => code === "competition_frozen");

  it.each(FROZEN_ROWS)("words %s of a new order in %s", async (code, language, sentence) => {
    stubFetch(() => refusal(code));
    mountPictures(language);

    fireEvent.click(screen.getAllByRole("button", { name: PICTURE_BUTTONS[language].later })[0]!);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(FROZEN_ROWS)("words %s of an upload grant in %s", async (code, language, sentence) => {
    stubFetch(() => refusal(code));
    mountPictures(language);

    choosePicture();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(FROZEN_ROWS)(
    "words %s of attaching an upload in %s",
    async (code, language, sentence) => {
      stubFetch((entry) => {
        if (entry.endsWith("/image-upload-url")) {
          return okJson({ uploadUrl: "https://storage.example.test/put", fileKey: "key-1" });
        }
        return refusal(code);
      });
      const uploads = stubStorageUploads();
      mountPictures(language);

      choosePicture();
      await vi.waitFor(() => expect(uploads).toHaveLength(1));
      act(() => uploads[0]!.answer(200));

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});
