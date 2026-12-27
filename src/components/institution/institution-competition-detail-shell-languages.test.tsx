// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatDateIn } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import type {
  CompetitionPublishBlockerCode,
  CompetitionPublishReadiness,
} from "@/server/competitions/competition-publish-readiness";
import { CompetitionGuidelinesCard } from "./competition-guidelines-card";
import {
  InstitutionCompetitionDetailShell,
  type OrganizerFreezeNoticeView,
} from "./institution-competition-detail-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/seed-academy/competitions/lomba-1",
}));

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const DRAFT = {
  id: "comp_1",
  institutionId: "inst_1",
  slug: "lomba-1",
  title: "Lomba Contoh",
  description: "Deskripsi.",
  status: "draft",
  mode: "individual",
  registrationStartAt: daysFromNow(-30),
  registrationEndAt: daysFromNow(-20),
  eventStartAt: daysFromNow(10),
  eventEndAt: daysFromNow(11),
  resultAnnouncementAt: daysFromNow(20),
  minimumParticipantEntries: 1,
  participationConfirmedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  publishedAt: null,
  frozenAt: null,
  dateCheckRequiredAt: null,
};

const PUBLISHED = {
  ...DRAFT,
  status: "published",
  publishedAt: daysFromNow(-25),
  registrationEndAt: daysFromNow(5),
};

const PARTICIPATION = {
  minimumParticipantEntries: 1,
  participationConfirmedAt: null,
  participantEntryCount: 0,
  state: "decision_due",
  canCancel: true,
  canConfirmProceed: true,
};

const BRANCH = {
  id: "cat_1",
  position: 0,
  title: "Fisika",
  registrationEndAt: null,
  isPaid: false,
  feeWaves: [],
  participationState: "collecting_entries",
  entrantCount: 0,
  unpaidCount: null,
  missingDocumentCount: 0,
  resultPublishedCount: 0,
};

const READY: CompetitionPublishReadiness = { canPublish: true, blockers: [] };

type Page = {
  competition?: Record<string, unknown>;
  cabang?: unknown[];
  readiness?: CompetitionPublishReadiness;
  freezeNotice?: OrganizerFreezeNoticeView | null;
  // The answer of every request that is not the competition read.
  write?: () => Response;
  language?: AppLanguage;
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refusal = (code: string, details?: unknown) =>
  jsonResponse(409, { error: { code, message: "x", details } });

const show = (element: React.ReactNode, language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>{element}</PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const shell = (
  readiness: CompetitionPublishReadiness,
  notice: OrganizerFreezeNoticeView | null,
) => (
  <InstitutionCompetitionDetailShell
    institutionSlug="seed-academy"
    competitionId="comp_1"
    expectedUserId="org_1"
    initialPublishReadiness={readiness}
    freezeNotice={notice}
    publicLinimasaNodes={null}
    primaryTopic={null}
    nowIso={new Date().toISOString()}
  />
);

const mount = async ({
  competition = DRAFT,
  cabang = [],
  readiness = READY,
  freezeNotice = null,
  write = () => jsonResponse(200, {}),
  language = "en",
}: Page = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method) return write();
      return jsonResponse(200, {
        competition,
        cabang,
        withdrawalClosesAt: competition.registrationEndAt,
        hasActiveRegistrations: false,
        participation: PARTICIPATION,
        publishReadiness: readiness,
      });
    }),
  );
  show(shell(readiness, freezeNotice), language);
  await screen.findByRole("heading", { level: 1, name: /Lomba Contoh/ });
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const askedBy = async (button: string, role: "alertdialog" | "dialog" = "alertdialog") => {
  press(button);
  return screen.findByRole(role);
};

const confirmIn = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole("button", { name }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a draft competition page in English", () => {
  it("names its header, timeline, participation and actions", async () => {
    await mount();

    expect(screen.getByRole("link", { name: "Back to Competitions" })).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Timeline" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit competition details" })).toBeTruthy();
    expect(screen.getAllByText("Registration opens").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Awaiting decision" })).toBeTruthy();
    expect(screen.getByText("0 of 1 registration")).toBeTruthy();
    expect(
      screen.getByText("One individual participant or one team counts as one registration."),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Status actions" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Competition guidelines" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the full guide" }).getAttribute("href")).toBe(
      "/en/panduan#pedoman",
    );
  });

  it("says why it cannot be published yet", async () => {
    await mount({
      readiness: { canPublish: false, blockers: ["competition_institution_not_verified"] },
    });

    expect(
      screen.getByText("Only a verified institution can publish a paid competition."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Request verification" })).toBeTruthy();
  });

  it("asks before it deletes", async () => {
    await mount();

    const dialog = await askedBy("Delete");

    expect(within(dialog).getByText("Delete this draft competition?")).toBeTruthy();
    expect(
      within(dialog).getByText("“Lomba Contoh” will be deleted and cannot be restored."),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("asks before it goes ahead with too few participants, then says so", async () => {
    await mount();

    const dialog = await askedBy("Go ahead", "dialog");

    expect(within(dialog).getByText("Go ahead with the competition?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "You confirm that the competition goes ahead although the minimum number of participants has not been reached. After that, it cannot be canceled for having too few participants.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    confirmIn(dialog, "Go ahead");
    expect(await screen.findByText("Competition confirmed to go ahead.")).toBeTruthy();
  });

  it("asks before it cancels for too few participants, then says so", async () => {
    await mount();

    const dialog = await askedBy("Cancel competition");

    expect(within(dialog).getByText("Cancel the competition?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "The minimum number of participants has not been reached. The competition stays visible with the status Canceled, all active registrations are canceled and the participants are notified. This cannot be undone.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    confirmIn(dialog, "Cancel competition");
    expect(await screen.findByText("Competition canceled.")).toBeTruthy();
  });

  it("says that it was published", async () => {
    await mount();

    press("Publish");

    expect(await screen.findByText("Competition published.")).toBeTruthy();
  });

  it("says why a publish press was refused", async () => {
    await mount({ write: () => refusal("competition_audience_missing") });

    press("Publish");

    expect(
      await screen.findByText(
        "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
      ),
    ).toBeTruthy();
  });
});

describe("a published competition page in English", () => {
  it("names its status, its public link and its date", async () => {
    await mount({ competition: PUBLISHED });

    expect(screen.getByText("Published", { selector: ".status-badge" })).toBeTruthy();
    expect(screen.getByText("Public link")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View page" }).getAttribute("href")).toBe(
      "/en/competitions/seed-academy/lomba-1",
    );
    expect(
      screen.getByText(`${window.location.origin}/en/competitions/seed-academy/lomba-1`),
    ).toBeTruthy();
    expect(screen.getByText(/^Published/, { selector: ".page-card-head-note" })).toBeTruthy();
  });

  it.each([
    ["Link copied to the clipboard.", () => Promise.resolve()],
    ["Could not copy the link. Try again.", () => Promise.reject(new Error("denied"))],
  ])("says %s", async (sentence, writeText) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await mount({ competition: PUBLISHED });

    press("Copy link");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("asks before it is unpublished, then says so", async () => {
    await mount({ competition: PUBLISHED });

    const dialog = await askedBy("Unpublish");

    expect(within(dialog).getByText("Unpublish this competition?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Unpublishing turns this competition back into a draft and removes it from the public list. All registrations for “Lomba Contoh” are canceled, all teams are disbanded and every participant is notified. If the competition is published again, the canceled registrations do not come back.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    confirmIn(dialog, "Unpublish");
    expect(
      await screen.findByText(
        "The competition is a draft again and all registrations are canceled.",
      ),
    ).toBeTruthy();
  });

  it("names a failed field in the page's language", async () => {
    await mount({
      competition: PUBLISHED,
      write: () =>
        refusal("competition_invalid_transition", {
          failures: [{ field: "registrationStartAt", code: "missing", message: "wajib" }],
        }),
    });

    confirmIn(await askedBy("Unpublish"), "Unpublish");

    expect(
      await screen.findByText(
        "The competition status has changed. Reload the page, then try again. (Registration opens: Wajib)",
      ),
    ).toBeTruthy();
  });

  it.each([
    [
      daysFromNow(-1),
      "A registration deadline has passed. The competition can no longer be unpublished. If a decision about the minimum number of participants is still open, make that decision instead.",
    ],
    [
      daysFromNow(5),
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
  ])("says why it cannot be unpublished (registration ends %s)", async (end, sentence) => {
    const frozenAt = Date.parse(end) > Date.now() ? daysFromNow(-1) : null;
    await mount({ competition: { ...PUBLISHED, registrationEndAt: end, frozenAt } });

    expect(screen.getAllByText(sentence).length).toBeGreaterThan(0);
  });
});

describe("a canceled competition page in English", () => {
  const canceled = (cancellationReason: string | null) => ({
    ...PUBLISHED,
    cancelledAt: daysFromNow(-1),
    cancellationReason,
  });

  it.each([
    [0, "All competition branches were canceled."],
    [1, "The minimum number of participants was not reached."],
    [2, "All competition branches were canceled."],
  ])("gives the reason with %i branches", async (count, sentence) => {
    const cabang = Array.from({ length: count }, (_, index) => ({ ...BRANCH, id: `c${index}` }));
    await mount({ competition: canceled("all_cabang_cancelled"), cabang });

    expect(screen.getByText("Canceled", { selector: ".status-badge" })).toBeTruthy();
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it.each([0, 1, 2])("says only that it was canceled with %i branches", async (count) => {
    const cabang = Array.from({ length: count }, (_, index) => ({ ...BRANCH, id: `c${index}` }));
    await mount({ competition: canceled(null), cabang });

    expect(screen.getByText("Competition canceled.")).toBeTruthy();
  });

  it("heads its branches", async () => {
    await mount({
      competition: canceled(null),
      cabang: [BRANCH, { ...BRANCH, id: "cat_2", title: "Kimia" }],
    });

    expect(screen.getByRole("heading", { name: "Competition branches" })).toBeTruthy();
  });
});

describe("a frozen competition page in English", () => {
  it("says that staff check it, until when and where to read more", async () => {
    const decisionDueAt = "2027-01-12T03:00:00.000Z";
    await mount({
      competition: { ...PUBLISHED, frozenAt: daysFromNow(-1) },
      freezeNotice: { decisionDueAt, guidelineItem: "tanpa-kata-sandi", staffNote: "Catatan A" },
    });

    const date = formatDateIn(new Date(decisionDueAt), "longDate", undefined, "en");
    expect(screen.getByText("Under review", { selector: ".status-badge" })).toBeTruthy();
    expect(screen.getByText("Staff are checking this competition")).toBeTruthy();
    expect(screen.getByText(/^Lombakita staff froze/).textContent).toBe(
      `Lombakita staff froze this competition. During the check you can only view the data and verify or reject proofs of transfer. Staff will decide by ${date}.`,
    );
    expect(screen.getByText("Guideline:").parentElement?.textContent).toBe(
      "Guideline: The organizer does not ask for a password, an OTP code, a PIN or bank account details other than for the payment written on the competition page.",
    );
    expect(screen.getByText("Staff note:").parentElement?.textContent).toBe(
      "Staff note: Catatan A",
    );
    expect(
      screen.getByRole("link", { name: "What happens during the check" }).getAttribute("href"),
    ).toBe("/en/panduan#pemeriksaan");
  });

  it("shows no guideline line for a freeze without a listed guideline", async () => {
    await mount({
      competition: { ...PUBLISHED, frozenAt: daysFromNow(-1) },
      freezeNotice: {
        decisionDueAt: "2027-01-12T03:00:00.000Z",
        guidelineItem: null,
        staffNote: "Catatan A",
      },
    });

    expect(screen.getByText("Staff note:").parentElement?.textContent).toBe(
      "Staff note: Catatan A",
    );
    expect(screen.queryByText("Guideline:")).toBeNull();
  });
});

describe("a competition page that waits for its date to be moved, in English", () => {
  const WAITING = { ...PUBLISHED, dateCheckRequiredAt: daysFromNow(-1) };

  it("asks for a later deadline and says when it is listed again", async () => {
    await mount({ competition: WAITING });

    expect(screen.getByText("Update the schedule, then show it again")).toBeTruthy();
    expect(
      screen.getByText(
        "The check is finished, but the registration deadline passed during the check. Move the registration deadline later, then press “Show again” so the competition appears in the list and takes registrations.",
      ),
    ).toBeTruthy();
    press("Show again");
    expect(await screen.findByText("The competition is listed again.")).toBeTruthy();
  });

  it("says a lost connection", async () => {
    await mount({
      competition: WAITING,
      write: () => {
        throw new Error("offline");
      },
    });

    press("Show again");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("a draft in a staff check, in English", () => {
  it("shuts the publish button and offers to withdraw", async () => {
    await mount({ readiness: { ...READY, hostCheck: { state: "pending" } } });

    expect(screen.getByRole("button", { name: "Under review" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(
      screen.getByText(
        "Lombakita staff are checking this competition. This takes about 24 hours on a working day.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Withdraw request" })).toBeTruthy();
  });

  it("says that a press sent the draft to be checked", async () => {
    await mount({
      readiness: { ...READY, hostCheck: { state: "needed" } },
      write: () => jsonResponse(202, {}),
    });

    press("Send for a check");

    expect(
      await screen.findByText(
        "Competition sent for a check. This takes about 24 hours on a working day.",
      ),
    ).toBeTruthy();
  });
});

describe("the guidelines card of the editor in English", () => {
  it("leads to the English guide", () => {
    show(<CompetitionGuidelinesCard />, "en");

    expect(screen.getByRole("heading", { name: "Competition guidelines" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the full guide" }).getAttribute("href")).toBe(
      "/en/panduan#pedoman",
    );
  });
});

const PUBLISH_REFUSALS: [CompetitionPublishBlockerCode, string, string][] = [
  [
    "forbidden",
    "Hanya pemilik dan staf institusi yang dapat menerbitkan lomba.",
    "Only an owner or staff member of the institution can publish competitions.",
  ],
  [
    "competition_invalid_transition",
    "Hanya lomba berstatus draf yang dapat diterbitkan.",
    "Only a draft competition can be published.",
  ],
  [
    "institution_suspended",
    "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
    "This institution is suspended by Lombakita staff. The competition cannot be published.",
  ],
  [
    "competition_publish_validation_failed",
    "Data lomba belum lengkap atau belum valid.",
    "The competition details are incomplete or not valid.",
  ],
  [
    "competition_organizer_contact_missing",
    "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
    "Add at least one committee contact before you publish.",
  ],
  [
    "competition_audience_missing",
    "Untuk siapa lomba ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
    "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
  ],
  [
    "competition_institution_not_verified",
    "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
    "Only a verified institution can publish a paid competition.",
  ],
  [
    "competition_institution_name_check_pending",
    "Nama institusi sedang diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
    "Staff are checking the institution name before its first paid competition goes live. This takes about 24 hours on a working day.",
  ],
  [
    "fee_rule_not_in_force",
    "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
  ],
];

// A press answers two of the readiness codes with a sentence about that attempt.
const PRESS_SENTENCES: Partial<Record<string, [string, string]>> = {
  competition_publish_validation_failed: [
    "Data lomba belum lengkap.",
    "The competition details are incomplete.",
  ],
  competition_invalid_transition: [
    "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
    "The competition status has changed. Reload the page, then try again.",
  ],
};

const PRESS_ONLY_REFUSALS: [string, string, string][] = [
  ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
  [
    "competition_changed_during_edit",
    "Biaya pendaftaran atau tarif layanan berubah. Muat ulang halaman, periksa rinciannya, lalu setujui lagi.",
    "The registration fee or the service fee rate has changed. Reload the page, check the details, then approve again.",
  ],
  [
    "host_check_pending_other_draft",
    "Lomba lain Anda masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.",
    "Staff are still checking another competition of yours. Wait for the result before you send another competition.",
  ],
  [
    "host_check_contact_missing",
    "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim lomba.",
    "Add your name and mobile number to your profile before you send the competition.",
  ],
  [
    "a_code_without_a_sentence",
    "Lomba gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.",
    "Could not publish the competition. Try again or contact Lombakita support.",
  ],
];

describe("every refusal in both languages", () => {
  const NOT_FOUND = ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."];
  const UNKNOWN = "a_code_without_a_sentence";
  const NO_ACCESS = [
    "forbidden",
    "Anda tidak memiliki akses ke lomba institusi ini.",
    "You do not have access to the competitions of this institution.",
  ];

  const casesOf = (rows: string[][]) =>
    rows.flatMap(([code, indonesian, english]) => [
      { code: code!, language: "id" as const, sentence: indonesian! },
      { code: code!, language: "en" as const, sentence: english! },
    ]);

  const BUTTONS = {
    id: {
      unpublish: "Tarik",
      remove: "Hapus",
      cancel: "Batalkan",
      showAgain: "Tampilkan lagi",
    },
    en: {
      unpublish: "Unpublish",
      remove: "Delete",
      cancel: "Cancel competition",
      showAgain: "Show again",
    },
  };

  it.each(
    casesOf([
      NOT_FOUND,
      NO_ACCESS,
      [
        UNKNOWN,
        "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
        "Could not load the competition details. Reload the page, then try again.",
      ],
    ]),
  )("loading: $code in $language", async ({ code, language, sentence }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => refusal(code)),
    );

    show(shell(READY, null), language);

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(
      screen.getByText(language === "id" ? "Lomba tidak ditemukan" : "Competition not found"),
    ).toBeTruthy();
  });

  it.each(
    casesOf([
      NOT_FOUND,
      [
        "forbidden",
        "Hanya pemilik dan staf institusi yang dapat menarik lomba.",
        "Only an owner or staff member of the institution can unpublish the competition.",
      ],
      [
        "competition_invalid_transition",
        "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
        "The competition status has changed. Reload the page, then try again.",
      ],
      [
        "competition_already_cancelled",
        "Lomba ini sudah dibatalkan.",
        "This competition is already canceled.",
      ],
      [
        "competition_frozen",
        "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
        "Staff are checking this competition. Changes can be made after the check is finished.",
      ],
      [
        "competition_unpublish_blocked_after_registration_close",
        "Lomba tidak dapat ditarik setelah pendaftaran ditutup.",
        "A competition cannot be unpublished after registration closes.",
      ],
      [
        "competition_unpublish_blocked_payment_in_flight",
        "Lomba tidak dapat ditarik selama masih ada bukti transfer yang menunggu verifikasi atau sudah diverifikasi. Verifikasi atau tolak dulu setiap bukti yang menunggu. Lomba dengan transfer yang sudah diverifikasi tidak dapat ditarik.",
        "The competition cannot be unpublished while a proof of transfer is waiting for verification or is already verified. First verify or reject every proof that is waiting. A competition with a verified transfer cannot be unpublished.",
      ],
      [
        "competition_unpublish_blocked_after_start",
        "Lomba yang sudah dimulai dan masih memiliki peserta tidak dapat ditarik. Ubah data lomba sebagai gantinya.",
        "A competition that has started and still has participants cannot be unpublished. Change the competition details instead.",
      ],
      [
        "competition_unpublish_blocked_trust_removed",
        "Status tepercaya akun Anda dicabut staf, jadi lomba yang sudah terbit tidak dapat Anda tarik. Minta pemilik atau staf lain di institusi ini menariknya, atau hubungi staf Lombakita lewat halaman Kontak.",
        "Staff removed the trusted status of your account, so you cannot unpublish a published competition. Ask another owner or staff member of this institution to unpublish it, or contact Lombakita staff through the Contact page.",
      ],
      [
        UNKNOWN,
        "Lomba gagal ditarik. Coba lagi atau hubungi dukungan Lombakita.",
        "Could not unpublish the competition. Try again or contact Lombakita support.",
      ],
    ]),
  )("unpublishing: $code in $language", async ({ code, language, sentence }) => {
    await mount({ competition: PUBLISHED, language, write: () => refusal(code) });

    const name = BUTTONS[language].unpublish;
    confirmIn(await askedBy(name), name);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(
    casesOf([
      NOT_FOUND,
      NO_ACCESS,
      [
        "competition_delete_not_allowed",
        "Hanya lomba berstatus draf yang dapat dihapus.",
        "Only a draft competition can be deleted.",
      ],
      [UNKNOWN, "Draf gagal dihapus. Coba lagi.", "Could not delete the draft. Try again."],
    ]),
  )("deleting: $code in $language", async ({ code, language, sentence }) => {
    await mount({ language, write: () => refusal(code) });

    const name = BUTTONS[language].remove;
    confirmIn(await askedBy(name), name);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(
    casesOf([
      NOT_FOUND,
      [
        "forbidden",
        "Hanya pemilik dan staf institusi yang dapat memutuskan kelanjutan lomba.",
        "Only an owner or staff member of the institution can decide whether the competition goes ahead.",
      ],
      [
        "competition_already_cancelled",
        "Lomba ini sudah dibatalkan.",
        "This competition is already canceled.",
      ],
      [
        "competition_frozen",
        "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
        "Staff are checking this competition. Changes can be made after the check is finished.",
      ],
      [
        "competition_participation_decision_blocked_trust_removed",
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat memutuskan kelanjutan lomba ini. Jika ada pemilik atau staf lain di institusi ini, mereka dapat memutuskannya.",
        "Staff removed the trusted status of your account, so you cannot decide whether this competition goes ahead. If this institution has another owner or staff member, they can decide it.",
      ],
      [
        "competition_invalid_payload",
        "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
        "The request cannot be processed. Reload the page, then try again.",
      ],
      [
        "competition_participation_decision_unavailable",
        "Keputusan kelanjutan belum tersedia atau sudah diambil. Muat ulang halaman lalu coba lagi.",
        "The decision about going ahead is not available yet or has already been made. Reload the page, then try again.",
      ],
      [
        "competition_participation_not_configured",
        "Lomba ini tidak memiliki syarat minimum peserta, jadi tidak perlu keputusan kelanjutan.",
        "This competition has no minimum participant requirement, so no decision about going ahead is needed.",
      ],
      [UNKNOWN, "Keputusan gagal disimpan. Coba lagi.", "Could not save the decision. Try again."],
    ]),
  )("deciding: $code in $language", async ({ code, language, sentence }) => {
    await mount({ language, write: () => refusal(code) });

    const name = BUTTONS[language].cancel;
    confirmIn(await askedBy(name), name);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(
    casesOf([
      [
        "competition_dates_still_passed",
        "Batas pendaftaran masih terlewat. Majukan dulu batas pendaftaran.",
        "The registration deadline is still in the past. Move the registration deadline later first.",
      ],
      [
        "competition_not_waiting_for_date_check",
        "Lomba ini tidak sedang menunggu untuk ditampilkan lagi.",
        "This competition is not waiting to be shown again.",
      ],
      [
        UNKNOWN,
        "Lomba gagal ditampilkan lagi. Coba lagi.",
        "Could not show the competition again. Try again.",
      ],
    ]),
  )("showing again: $code in $language", async ({ code, language, sentence }) => {
    await mount({
      competition: { ...PUBLISHED, dateCheckRequiredAt: daysFromNow(-1) },
      language,
      write: () => refusal(code),
    });

    press(BUTTONS[language].showAgain);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  const inBothLanguages = (rows: [string, string, string][]) =>
    casesOf(rows.map((row) => [...row]));

  it.each(inBothLanguages(PUBLISH_REFUSALS))(
    "shown as a reason against publishing: $code in $language",
    async ({ code, language, sentence }) => {
      const blocker = code as CompetitionPublishBlockerCode;
      await mount({ language, readiness: { canPublish: false, blockers: [blocker] } });

      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );

  const PRESS_REFUSALS = [
    ...PUBLISH_REFUSALS.map(([code, indonesian, english]): [string, string, string] => [
      code,
      ...(PRESS_SENTENCES[code] ?? [indonesian, english]),
    ]),
    ...PRESS_ONLY_REFUSALS,
  ];

  it.each(inBothLanguages(PRESS_REFUSALS))(
    "publishing: $code in $language",
    async ({ code, language, sentence }) => {
      await mount({ language, write: () => refusal(code) });

      press(language === "id" ? "Terbitkan" : "Publish");

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

describe("the words of the participation decision in both languages", () => {
  it.each([
    { language: "id", proceed: "Tetap jalankan", dismiss: "Batal" },
    { language: "en", proceed: "Go ahead", dismiss: "Go back" },
  ] as const)(
    "dismisses the pop-up for going ahead in $language",
    async ({ language, proceed, dismiss }) => {
      await mount({ language });

      const dialog = await askedBy(proceed, "dialog");

      expect(within(dialog).getByRole("button", { name: dismiss })).toBeTruthy();
    },
  );

  it.each([
    { language: "id", cancel: "Batalkan" },
    { language: "en", cancel: "Cancel competition" },
  ] as const)("names the cancel button in $language", async ({ language, cancel }) => {
    await mount({ language });

    expect(screen.getByRole("button", { name: cancel })).toBeTruthy();
  });
});

describe("a change of the language of a paid draft page", () => {
  const COMPETITION_URL = "/api/v1/competitions/comp_1";
  const READ_DELAY_MS = 40;
  const PAID_BRANCH = {
    ...BRANCH,
    isPaid: true,
    feeWaves: [{ position: 0, amount: 50000, endDate: null }],
  };
  const FEE_RULE = {
    id: "rule_1",
    basisPoints: 250,
    flatAmount: 0,
    minimumFeeAmount: null,
    maximumFeeAmount: null,
    currency: "IDR",
  };

  const wait = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) !== COMPETITION_URL) {
      return jsonResponse(200, { feeRule: FEE_RULE, scheduledFeeRule: null });
    }
    await wait(READ_DELAY_MS);
    return jsonResponse(200, {
      competition: DRAFT,
      cabang: [PAID_BRANCH],
      withdrawalClosesAt: DRAFT.registrationEndAt,
      hasActiveRegistrations: false,
      participation: PARTICIPATION,
      publishReadiness: READY,
    });
  });

  const readsOfTheCompetition = () =>
    fetchMock.mock.calls.filter(([input]) => String(input) === COMPETITION_URL).length;

  const pageIn = (language: AppLanguage) => (
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>{shell(READY, null)}</PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>
  );

  const pageWithTickedApprovalInIndonesian = async () => {
    vi.stubGlobal("fetch", fetchMock);
    const view = render(pageIn("id"));
    const approval = await screen.findByRole("checkbox", {
      name: "Saya menyetujui rincian biaya layanan di atas.",
    });
    fireEvent.click(approval);
    return view;
  };

  const approvalInEnglish = () =>
    screen.getByRole("checkbox", {
      name: "I approve the service fee details above.",
    }) as HTMLInputElement;

  it("does not read the competition again and keeps the ticked fee approval", async () => {
    const view = await pageWithTickedApprovalInIndonesian();
    const readsBefore = readsOfTheCompetition();

    view.rerender(pageIn("en"));
    await act(() => wait(READ_DELAY_MS * 4));

    expect(readsOfTheCompetition()).toBe(readsBefore);
    expect(approvalInEnglish().checked).toBe(true);
  });

  it("keeps the ticked fee approval standing", async () => {
    const view = await pageWithTickedApprovalInIndonesian();

    view.rerender(pageIn("en"));
    // React draws at the end of an act. This first one ends before a second read could answer,
    // so a loading state that such a read starts is drawn and takes the tick with it.
    await act(() => wait(0));
    await act(() => wait(READ_DELAY_MS * 4));

    expect(approvalInEnglish().checked).toBe(true);
  });

  it("says in English why the waiting first read was refused", async () => {
    let answerTheRead = () => {};
    const theReadWaits = new Promise<void>((resolve) => {
      answerTheRead = resolve;
    });
    const refusedRead = vi.fn(async () => {
      await theReadWaits;
      return refusal("forbidden");
    });
    vi.stubGlobal("fetch", refusedRead);
    const view = render(pageIn("id"));
    await waitFor(() => expect(refusedRead).toHaveBeenCalled());

    view.rerender(pageIn("en"));
    answerTheRead();

    expect(
      await screen.findByText("You do not have access to the competitions of this institution."),
    ).toBeTruthy();
  });
});

describe("a sentence any route can send, on the competition page in English", () => {
  const SENTENCE = "Your session has ended. Sign in again, then try again.";
  const write = () => refusal("unauthenticated");

  it("reads in English when the competition cannot load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => refusal("unauthenticated")),
    );

    show(shell(READY, null), "en");

    expect(await screen.findByText(SENTENCE)).toBeTruthy();
  });

  it.each([
    ["unpublishing", PUBLISHED, "Unpublish"],
    ["deleting", DRAFT, "Delete"],
    ["deciding", DRAFT, "Cancel competition"],
  ] as const)("reads in English when %s is refused", async (_action, competition, name) => {
    await mount({ competition, write });

    confirmIn(await askedBy(name), name);

    expect(await screen.findByText(SENTENCE)).toBeTruthy();
  });

  it("reads in English when showing again is refused", async () => {
    await mount({ competition: { ...PUBLISHED, dateCheckRequiredAt: daysFromNow(-1) }, write });

    press("Show again");

    expect(await screen.findByText(SENTENCE)).toBeTruthy();
  });

  it("says a changed session in English when publishing is refused", async () => {
    await mount({ write: () => refusal("session_user_mismatch") });

    press("Publish");

    expect(
      await screen.findByText(
        "The session has changed to another account. Reload the page and try again.",
      ),
    ).toBeTruthy();
  });
});
