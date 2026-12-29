import { describe, expect, it } from "vitest";
import { competitionFieldLabelIn } from "@/lib/competitions/fields";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { CompetitionPublishBlockerCode } from "@/server/competitions/competition-publish-readiness";
import { competitionPartEnum, type CompetitionPart } from "@/server/db/schema";
import type { HostCheckReadout } from "@/server/host-trust/host-check-service";
import {
  describePublishControl,
  getPublishBlockerReason,
  resolvePublishReasonHref,
  resolvePublishRefusalToastText,
} from "./competition-publish-messages";

const LANGUAGES: AppLanguage[] = ["id", "en"];

const toastOf = (
  code: string | null,
  language: AppLanguage,
  failures?: { field: string }[],
  pendingTitle?: string,
  cabangCount?: number,
): string => resolvePublishRefusalToastText(code, failures, pendingTitle, cabangCount, language);

type BlockerRow = {
  code: CompetitionPublishBlockerCode;
  id: string;
  en: string;
  link: { kind: "edit" | "verification"; id: string; en: string } | null;
};

const BLOCKERS: BlockerRow[] = [
  {
    code: "forbidden",
    id: "Hanya pemilik dan staf institusi yang dapat menerbitkan lomba.",
    en: "Only an owner or staff member of the institution can publish competitions.",
    link: null,
  },
  {
    code: "competition_invalid_transition",
    id: "Hanya lomba berstatus draf yang dapat diterbitkan.",
    en: "Only a draft competition can be published.",
    link: null,
  },
  {
    code: "institution_suspended",
    id: "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
    en: "This institution is suspended by Lombakita staff. The competition cannot be published.",
    link: null,
  },
  {
    code: "competition_publish_validation_failed",
    id: "Data lomba belum lengkap atau belum valid.",
    en: "The competition details are incomplete or not valid.",
    link: null,
  },
  {
    code: "competition_organizer_contact_missing",
    id: "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
    en: "Add at least one committee contact before you publish.",
    link: { kind: "edit", id: "Isi kontak panitia", en: "Add committee contacts" },
  },
  {
    code: "competition_audience_missing",
    id: "Untuk siapa lomba ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
    en: "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
    link: { kind: "edit", id: "Isi Untuk", en: "Fill in “For”" },
  },
  {
    code: "competition_institution_not_verified",
    id: "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
    en: "Only a verified institution can publish a paid competition.",
    link: { kind: "verification", id: "Ajukan verifikasi", en: "Request verification" },
  },
  {
    code: "competition_institution_name_check_pending",
    id: "Nama institusi sedang diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
    en: "Staff are checking the institution name before its first paid competition goes live. This takes about 24 hours on a working day.",
    link: null,
  },
  {
    code: "fee_rule_not_in_force",
    id: "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    en: "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
    link: null,
  },
];

describe("every refusal in both languages", () => {
  const CASES = BLOCKERS.flatMap((row) => LANGUAGES.map((language) => ({ ...row, language })));

  it.each(CASES)("the reason of $code in $language", ({ code, language, id, en, link }) => {
    const reason = getPublishBlockerReason(code, language);

    expect(reason.text).toBe(language === "id" ? id : en);
    expect(reason.link).toEqual(link ? { kind: link.kind, label: link[language] } : null);
  });

  it.each([
    [
      "competition_publish_validation_failed",
      "Data lomba belum lengkap.",
      "The competition details are incomplete.",
    ],
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "competition_invalid_transition",
      "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
      "The competition status has changed. Reload the page, then try again.",
    ],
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
      "institution_suspended",
      "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
      "This institution is suspended by Lombakita staff. The competition cannot be published.",
    ],
    [
      "a_code_without_a_sentence",
      "Lomba gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.",
      "Could not publish the competition. Try again or contact Lombakita support.",
    ],
  ])("the toast of %s", (code, indonesian, english) => {
    expect(toastOf(code, "id")).toBe(indonesian);
    expect(toastOf(code, "en")).toBe(english);
  });

  it("names another draft that waits, between the same signs", () => {
    expect(toastOf("host_check_pending_other_draft", "en", undefined, "Lomba Poster")).toBe(
      'Staff are still checking the competition "Lomba Poster". Wait for the result before you send another competition.',
    );
  });
});

describe("every missing field in both languages", () => {
  it.each([
    ["title", "Judul", "Title"],
    ["slug", "Slug", "Slug"],
    ["description", "Deskripsi", "Description"],
    ["topics", "Topik", "Topics"],
    ["mode", "Format peserta (mode)", "Participant format (mode)"],
    ["location", "Lokasi", "Location"],
    ["locationCity", "Kota", "City"],
    ["minTeamSize", "Minimum anggota tim", "Minimum team members"],
    ["maxTeamSize", "Maksimum anggota tim", "Maximum team members"],
    ["registrationStartAt", "Pendaftaran mulai", "Registration opens"],
    ["registrationEndAt", "Pendaftaran berakhir", "Registration closes"],
    ["eventStartAt", "Acara mulai", "Event start"],
    ["eventEndAt", "Acara berakhir", "Event end"],
    ["resultAnnouncementAt", "Pengumuman hasil", "Results announcement"],
    ["minimumParticipantEntries", "Minimum peserta", "Minimum participants"],
    ["feeAmount", "Biaya", "Fee"],
    ["feeCurrency", "Mata uang biaya", "Fee currency"],
    ["allowCancellation", "Pembatalan oleh peserta", "Cancellation by participants"],
    ["cancellationCutoffDays", "Batas pembatalan", "Cancellation deadline"],
  ])("%s", (field, indonesian, english) => {
    const failures = [{ field }];

    expect(toastOf("competition_publish_validation_failed", "id", failures)).toBe(
      `Data lomba belum lengkap: ${indonesian}.`,
    );
    expect(toastOf("competition_publish_validation_failed", "en", failures)).toBe(
      `The competition details are incomplete: ${english}.`,
    );
    expect(competitionFieldLabelIn(field, "en")).toBe(english);
  });

  it.each([
    ["title", "Nama cabang", "Branch name"],
    ["registrationEnd", "Pendaftaran ditutup", "Registration closes"],
    ["submissionDeadline", "Batas pengumpulan karya", "Submission deadline"],
    ["audience", "Audiens", "Audience"],
    ["mode", "Individu atau tim", "Individual or team"],
    ["minTeamSize", "Anggota tim minimum", "Minimum team members"],
    ["maxTeamSize", "Anggota tim maksimum", "Maximum team members"],
    ["feeState", "Biaya pendaftaran", "Registration fee"],
    ["feeBasis", "Biaya dihitung", "Fee is charged"],
    ["feeWaves", "Gelombang biaya", "Fee periods"],
    ["prizeTotalAmount", "Total hadiah (rupiah)", "Total prizes (rupiah)"],
    ["prizeFirstAmount", "Hadiah juara 1 (rupiah)", "First place prize (rupiah)"],
    ["topics", "Topik", "Topics"],
    ["description", "Deskripsi cabang", "Branch description"],
    ["minimumParticipantEntries", "Minimum peserta", "Minimum participants"],
    ["groupLinks", "Tautan grup", "Group links"],
    ["resultAnnouncement", "Tanggal pengumuman hasil", "Results announcement date"],
  ])("the branch field %s", (field, indonesian, english) => {
    const failures = [{ field: `categories.1.${field}` }];

    expect(toastOf("competition_publish_validation_failed", "id", failures)).toBe(
      `Data lomba belum lengkap: Cabang 2: ${indonesian}.`,
    );
    expect(toastOf("competition_publish_validation_failed", "en", failures)).toBe(
      `The competition details are incomplete: Branch 2: ${english}.`,
    );
  });
});

describe("the publish control in English", () => {
  it.each<[HostCheckReadout | undefined, string, string | null]>([
    [undefined, "Publish", null],
    [{ state: "not_needed" }, "Publish", null],
    [
      { state: "needed" },
      "Send for a check",
      "Staff check your first competition before it goes live. This takes about 24 hours on a working day.",
    ],
    [
      { state: "needed", trustRemoved: true },
      "Send for a check",
      "Staff check your competition before it goes live. This takes about 24 hours on a working day.",
    ],
    [
      { state: "pending" },
      "Under review",
      "Lombakita staff are checking this competition. This takes about 24 hours on a working day.",
    ],
    [
      { state: "pending_other_draft" },
      "Send for a check",
      "Staff are still checking another competition of yours. Wait for the result before you send another competition.",
    ],
  ])("%o", (hostCheck, label, note) => {
    const control = describePublishControl(hostCheck, "en");

    expect(control.label).toBe(label);
    expect(control.note).toBe(note);
  });

  it("gives a turn-down with the English guideline and the staff note as written", () => {
    const control = describePublishControl(
      { state: "turned_down", guidelineItem: "kontak-nyata", note: "Nomor kontak tidak aktif" },
      "en",
    );

    expect(control.note).toBe(
      "Cannot go live yet. Guideline: The organizer lists contact details that participants can really reach. Staff note: Nomor kontak tidak aktif. Fix the draft, then send it again in the step “Review and publish”.",
    );
  });

  it("leads each reason to the same page in both languages", () => {
    const context = { institutionSlug: "seed", competitionSlug: "lomba" };
    for (const { code } of BLOCKERS) {
      const hrefs = LANGUAGES.map((language) => {
        const { link } = getPublishBlockerReason(code, language);
        return link ? resolvePublishReasonHref(link.kind, context) : null;
      });
      expect(hrefs[1], code).toBe(hrefs[0]);
    }
  });
});

describe("the refusal of a publish over content saved after the page was read, in English", () => {
  const toastFor = (changedParts: CompetitionPart[], cabangCount = 2) =>
    resolvePublishRefusalToastText(
      "competition_changed_since_seen",
      undefined,
      undefined,
      cabangCount,
      "en",
      changedParts,
    );
  const sentenceWith = (names: string, nextStep: string) =>
    `${names} changed after you opened this page. The competition is still a draft. ${nextStep}`;
  const sentenceAbout = (names: string) =>
    sentenceWith(names, "Check the latest content on this page, then press the button again.");
  const linkedPartSentence = (names: string) =>
    sentenceWith(
      names,
      "Open that part under “Other parts that go live too”, then come back to this page to publish.",
    );
  const bothPlacesSentence = (names: string) =>
    sentenceWith(
      names,
      "Check the latest content on this page and under “Other parts that go live too”, then press the button again.",
    );

  it("names no part when the server names none", () => {
    expect(toastFor([])).toBe(sentenceAbout("The competition details"));
  });

  it.each<[CompetitionPart[], string]>([
    [["main_fields"], "Main competition data"],
    [["main_fields", "contacts"], "Main competition data and Committee contacts"],
  ])("joins the names of the shown parts %j", (changedParts, names) => {
    expect(toastFor(changedParts)).toBe(sentenceAbout(names));
  });

  it("sends the reader to the links for parts that are only linked", () => {
    expect(toastFor(["eligibility", "stages", "payment_window"])).toBe(
      linkedPartSentence("Eligibility, Timeline and Registration fee"),
    );
    expect(toastFor(["prizes"])).toBe(linkedPartSentence("Prizes"));
  });

  it("names both places for a shown part and a linked part together", () => {
    expect(toastFor(["main_fields", "prizes"])).toBe(
      bothPlacesSentence("Main competition data and Prizes"),
    );
  });

  it("calls the branch part by the name the editor of one cabang or of several gives it", () => {
    expect(toastFor(["cabang"], 1)).toBe(sentenceAbout("Competition details"));
    expect(toastFor(["cabang"], 2)).toBe(sentenceAbout("Competition branches"));
  });

  it("has a name for every part", () => {
    const names = competitionPartEnum.enumValues.map((part) => toastFor([part]));

    expect(names).toEqual([
      sentenceAbout("Main competition data"),
      linkedPartSentence("Eligibility"),
      linkedPartSentence("Registration fee"),
      sentenceAbout("Competition branches"),
      sentenceAbout("Committee contacts"),
      linkedPartSentence("Prizes"),
      linkedPartSentence("Timeline"),
      linkedPartSentence("Participant documents"),
    ]);
  });
});
