// @vitest-environment jsdom
//
// A refused value of a repost, a claim or a takedown request, as a page says it.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  REPOST_VALUE_WORDS,
  type RepostValueReason,
} from "@/lib/language/words/repost-value-words";
import { RepostForm } from "./repost-form";
import { toRefusal } from "./repost-form-refusal";
import { EMPTY_REPOST_FORM_VALUES } from "./repost-form-values";

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

const refusedWith = (
  details: Record<string, unknown>,
  message: string,
  code = "repost_invalid_value",
): Response => new Response(JSON.stringify({ error: { code, message, details } }), { status: 400 });

type Row = {
  reason: RepostValueReason["reason"];
  field: string;
  limit?: number;
  branchCount?: number;
  indonesian: string;
  english: string;
};

const ROWS: Row[] = [
  {
    reason: "too_long",
    field: "sourceAccount",
    limit: 200,
    indonesian: "Akun penyelenggara terlalu panjang. Maksimal 200 karakter.",
    english: "Organizer account is too long. Max. 200 characters.",
  },
  {
    reason: "not_a_web_link",
    field: "registrationUrl",
    indonesian: "Tautan pendaftaran harus diawali http:// atau https://.",
    english: "Registration link must start with http:// or https://.",
  },
  {
    reason: "not_a_date",
    field: "eventStartDate",
    indonesian: "Acara mulai bukan tanggal valid.",
    english: "Event start is not a valid date.",
  },
  {
    reason: "not_a_time",
    field: "categories.0.registrationEnd",
    indonesian: "Jam pada Pendaftaran ditutup tidak valid.",
    english: "The time in Registration closes is not valid.",
  },
  {
    reason: "not_a_whole_number",
    field: "categories.1.prizeTotalAmount",
    branchCount: 2,
    indonesian: "Total hadiah (rupiah) harus berupa bilangan bulat yang valid.",
    english: "Branch 2 · Total prizes (rupiah) must be a valid whole number.",
  },
  {
    reason: "contact_name_missing",
    field: "contacts",
    indonesian: "Nama kontak wajib diisi.",
    english: "The contact name is required.",
  },
  {
    reason: "contact_phone_not_valid",
    field: "contacts",
    indonesian: "Nomor telepon kontak tidak valid.",
    english: "The phone number of the contact is not valid.",
  },
  {
    reason: "too_many_contacts",
    field: "contacts",
    limit: 10,
    indonesian: "Maksimal 10 kontak.",
    english: "Max. 10 contacts.",
  },
  {
    reason: "over_character_limit",
    field: "title",
    limit: 200,
    indonesian: "Judul maksimal 200 karakter.",
    english: "Title is too long. Max. 200 characters.",
  },
  {
    reason: "over_character_limit",
    field: "categoryDescriptions",
    limit: 500,
    indonesian: "Deskripsi maksimal 500 karakter.",
    english: "Branch description is too long. Max. 500 characters.",
  },
  {
    reason: "over_character_limit",
    field: "caption",
    limit: 5000,
    indonesian: "Teks postingan maksimal 5000 karakter.",
    english: "Post caption is too long. Max. 5000 characters.",
  },
  {
    reason: "over_character_limit",
    field: "websiteUrl",
    limit: 2048,
    indonesian: "Tautan situs maksimal 2048 karakter.",
    english: "Competition website link is too long. Max. 2048 characters.",
  },
  {
    reason: "over_character_limit",
    field: "reason",
    limit: 1000,
    indonesian: "Alasan maksimal 1000 karakter.",
    english: "Reason is too long. Max. 1000 characters.",
  },
  {
    reason: "too_long",
    field: "note",
    limit: 1000,
    indonesian: "Catatan terlalu panjang. Maksimal 1000 karakter.",
    english: "Note is too long. Max. 1000 characters.",
  },
  {
    reason: "too_long",
    field: "requesterEmail",
    limit: 254,
    indonesian: "Email terlalu panjang. Maksimal 254 karakter.",
    english: "Email is too long. Max. 254 characters.",
  },
  {
    reason: "platform_name_missing",
    field: "sourcePlatformOther",
    indonesian: "Isi nama platform lainnya.",
    english: "Enter the name of the other platform.",
  },
  {
    reason: "event_ends_before_start",
    field: "eventEndDate",
    indonesian: "Acara berakhir harus setelah acara mulai.",
    english: "The event must end after it starts.",
  },
  {
    reason: "results_before_event_end",
    field: "resultAnnouncementDate",
    indonesian: "Pengumuman hasil harus pada atau setelah acara berakhir.",
    english: "The results announcement must be on or after the end of the event.",
  },
  {
    reason: "too_many_topics",
    field: "categories.0.topics",
    limit: 5,
    indonesian: "Topik maksimal 5.",
    english: "Max. 5 topics.",
  },
  {
    reason: "not_above_zero",
    field: "categories.0.prizeTotalAmount",
    indonesian: "Total hadiah (rupiah) harus lebih dari nol.",
    english: "Total prizes (rupiah) must be more than zero.",
  },
  {
    reason: "below_one",
    field: "categories.0.minTeamSize",
    indonesian: "Anggota tim minimum minimal 1.",
    english: "Minimum team members must be at least 1.",
  },
  {
    reason: "min_members_above_max",
    field: "categories.0.minTeamSize",
    indonesian: "Anggota tim minimum tidak boleh melebihi anggota tim maksimum.",
    english: "Minimum team members cannot be more than the maximum team members.",
  },
  {
    reason: "fee_amount_missing",
    field: "categories.0.feeWaves.0.amount",
    indonesian: "Biaya (rupiah) wajib diisi.",
    english: "Fee (rupiah) is required.",
  },
  {
    reason: "not_a_date",
    field: "categories.1.feeWaves.0.endsOn",
    branchCount: 2,
    indonesian: "Sampai tanggal bukan tanggal valid.",
    english: "Branch 2 · Until date is not a valid date.",
  },
  {
    reason: "wave_end_date_missing",
    field: "categories.0.feeWaves.0.endsOn",
    indonesian: "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
    english: "Only the last fee period can have no end date.",
  },
  {
    reason: "wave_end_dates_not_rising",
    field: "categories.0.feeWaves.1.endsOn",
    indonesian: "Tanggal akhir gelombang harus makin lambat.",
    english: "The end date of a fee period must be later than the one before it.",
  },
  {
    reason: "wave_end_after_close",
    field: "categories.0.feeWaves.0.endsOn",
    indonesian: "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
    english: "The end date of a fee period cannot be after registration closes.",
  },
  {
    reason: "wave_end_date_on_last_price",
    field: "categories.0.feeWaves.0.endsOn",
    indonesian:
      "Harga terakhir tanpa nama berlaku sampai pendaftaran tutup. Kosongkan tanggalnya atau beri harga ini nama.",
    english:
      "The last price without a name holds until registration closes. Empty its date or give this price a name.",
  },
  {
    reason: "fee_missing",
    field: "categories.0.feeWaves",
    indonesian: "Isi minimal satu biaya.",
    english: "Enter at least one fee.",
  },
  {
    reason: "fee_wave_repeated",
    field: "categories.0.feeWaves.1.name",
    indonesian: "Dua harga dengan nama dan batas tanggal yang sama tidak bisa disimpan.",
    english: "Two prices cannot share one name and one last day.",
  },
  {
    reason: "fee_wave_needs_name",
    field: "categories.0.feeWaves.1.name",
    indonesian: "Harga ini perlu nama. Ketik nama lain.",
    english: "This price needs a name. Type another one.",
  },
  {
    reason: "too_long",
    field: "categories.0.feeWaves.1.name",
    limit: 80,
    indonesian: "Nama harga terlalu panjang. Maksimal 80 karakter.",
    english: "Price name is too long. Max. 80 characters.",
  },
  {
    reason: "place_holds_contact",
    field: "categories.0.locationCity",
    indonesian: "Tempat tidak boleh memuat tautan atau nomor telepon.",
    english: "The venue cannot hold a link or a phone number.",
  },
  {
    reason: "online_has_no_place",
    field: "categories.0.locationCity",
    indonesian: "Lomba daring tidak punya tempat. Kosongkan Tempat atau ubah formatnya.",
    english: "An online competition has no venue. Empty the venue or change the format.",
  },
  {
    reason: "stage_title_missing",
    field: "stages.0.title",
    indonesian: "Isi nama jadwal.",
    english: "Enter a name for this date.",
  },
  {
    reason: "stage_holds_contact",
    field: "stages.0.title",
    indonesian: "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
    english: "The name of a date cannot hold a link or a phone number.",
  },
  {
    reason: "stage_start_missing",
    field: "stages.0.startDate",
    indonesian: "Isi tanggal mulai jadwal ini.",
    english: "Enter the first day of this date.",
  },
  {
    reason: "stage_ends_before_start",
    field: "stages.0.endDate",
    indonesian: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    english: "The last day cannot be before the first day.",
  },
  {
    reason: "too_many_stages",
    field: "stages",
    limit: 15,
    indonesian: "Jadwal lain paling banyak 15 baris.",
    english: "Other dates can hold at most 15 rows.",
  },
  {
    reason: "too_many_fee_waves",
    field: "categories.0.feeWaves",
    limit: 5,
    indonesian: "Gelombang biaya maksimal 5.",
    english: "Max. 5 fee periods.",
  },
  {
    reason: "first_prize_above_total",
    field: "categories.0.prizeFirstAmount",
    indonesian: "Hadiah juara 1 (rupiah) tidak boleh melebihi total hadiah.",
    english: "First place prize (rupiah) cannot be more than the total prizes.",
  },
  {
    reason: "audience_and_not_stated",
    field: "categories.0.audience",
    indonesian: "Pilih audiens atau Tidak disebut, bukan keduanya.",
    english: 'Choose an audience or "Not stated", not both.',
  },
  {
    reason: "prize_holds_contact",
    field: "categories.0.prizes.0.description",
    indonesian: "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.",
    english: "A prize row cannot hold a link, an account name or a phone number.",
  },
  {
    reason: "prize_title_missing",
    field: "categories.0.prizes.0.title",
    indonesian: "Isi nama hadiah.",
    english: "Enter the name of the prize.",
  },
  {
    reason: "prize_description_missing",
    field: "categories.0.prizes.0.description",
    indonesian: "Isi keterangan hadiah.",
    english: "Enter what the winner gets.",
  },
  {
    reason: "too_many_prize_rows",
    field: "categories.0.prizes",
    limit: 10,
    indonesian: "Hadiah maksimal 10 baris.",
    english: "Max. 10 prize rows.",
  },
  {
    reason: "guidebook_wrong_type",
    field: "mimeType",
    indonesian: "Berkas harus berupa PDF atau DOCX.",
    english: "The file must be a PDF or DOCX.",
  },
  {
    reason: "guidebook_size_not_valid",
    field: "sizeBytes",
    indonesian: "Ukuran berkas tidak valid.",
    english: "The size of the file is not valid.",
  },
  {
    reason: "guidebook_too_large",
    field: "sizeBytes",
    indonesian: "Ukuran berkas melebihi 10 MB.",
    english: "The file is larger than 10 MB.",
  },
  {
    reason: "guidebook_not_uploaded",
    field: "fileKey",
    indonesian: "Berkas belum selesai diunggah.",
    english: "The file has not finished uploading.",
  },
  {
    reason: "guidebook_upload_expired",
    field: "fileKey",
    indonesian: "Berkas ini sudah terlalu lama diunggah. Unggah berkasnya lagi.",
    english: "This file was uploaded too long ago. Upload the file again.",
  },
  {
    reason: "guidebook_already_attached",
    field: "fileKey",
    indonesian: "Berkas ini sudah dilampirkan.",
    english: "This file is already attached.",
  },
  {
    reason: "guidebook_not_found",
    field: "categories.0.guidebookFileId",
    indonesian: "Berkas dokumen lomba tidak ditemukan pada repost ini.",
    english: "The competition document file was not found on this repost.",
  },
  {
    reason: "too_many_branches",
    field: "categories",
    limit: 20,
    indonesian: "Maksimal 20 cabang lomba.",
    english: "Max. 20 competition branches.",
  },
  {
    reason: "title_missing",
    field: "title",
    indonesian: "Judul wajib diisi.",
    english: "The title is required.",
  },
  {
    reason: "title_address_taken",
    field: "title",
    indonesian: "Judul ini sudah dipakai. Ubah judul lalu coba lagi.",
    english: "This title is already in use. Change the title, then try again.",
  },
  {
    reason: "website_social_media",
    field: "websiteUrl",
    indonesian: "Tautan media sosial tidak bisa dibaca di sini. Pakai tautan situs lomba.",
    english: "A social media link cannot be read here. Use the link of the competition website.",
  },
  {
    reason: "website_not_public",
    field: "websiteUrl",
    indonesian: "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.",
    english: "The website link must be a public web address that starts with http:// or https://.",
  },
  {
    reason: "post_as_fixed",
    field: "postAsInstitutionId",
    indonesian: "Posting sebagai tidak bisa diubah setelah repost tayang.",
    english: '"Post as" cannot be changed after the repost is live.',
  },
  {
    reason: "address_just_taken",
    field: "postAsInstitutionId",
    indonesian: "Alamat repost ini baru saja dipakai. Coba simpan lagi.",
    english: "The address of this repost was just taken. Try saving again.",
  },
  {
    reason: "address_taken_in_institution",
    field: "slug",
    indonesian: "Alamat lomba tidak tersedia di institusi ini.",
    english: "The address of the competition is not available in this institution.",
  },
  {
    reason: "field_staff_only",
    field: "organizerDisplayName",
    indonesian: "Kolom ini hanya bisa diubah oleh tim Lombakita.",
    english: "Only Lombakita staff can change this field.",
  },
  {
    reason: "field_locked_by_claim",
    field: "sourceAccount",
    indonesian: "Kolom ini terkunci selama ada klaim atas info lomba ini.",
    english: "These fields are locked while there is a claim on this competition info.",
  },
  {
    reason: "image_wrong_type",
    field: "mimeType",
    indonesian: "Gambar harus berupa JPEG, PNG, atau WebP.",
    english: "The image must be JPEG, PNG or WebP.",
  },
  {
    reason: "image_size_not_valid",
    field: "sizeBytes",
    indonesian: "Ukuran gambar tidak valid.",
    english: "The size of the image is not valid.",
  },
  {
    reason: "image_too_large",
    field: "sizeBytes",
    indonesian: "Ukuran gambar melebihi 8 MB.",
    english: "The image is larger than 8 MB.",
  },
  {
    reason: "image_not_uploaded",
    field: "fileKey",
    indonesian: "Gambar belum selesai diunggah.",
    english: "The image has not finished uploading.",
  },
  {
    reason: "image_upload_expired",
    field: "fileKey",
    indonesian: "Gambar ini sudah terlalu lama diunggah. Unggah gambarnya lagi.",
    english: "This image was uploaded too long ago. Upload the image again.",
  },
  {
    reason: "image_already_attached",
    field: "fileKey",
    indonesian: "Gambar ini sudah dilampirkan.",
    english: "This image is already attached.",
  },
  {
    reason: "image_order_mismatch",
    field: "imageIds",
    indonesian: "Urutan gambar tidak cocok dengan gambar yang ada.",
    english: "The order of the images does not match the images that are there.",
  },
  {
    reason: "reading_document_wrong_type",
    field: "mimeType",
    indonesian: "Dokumen harus berupa PDF atau DOCX.",
    english: "The document must be in one of these formats: PDF or DOCX.",
  },
  {
    reason: "claim_document_wrong_type",
    field: "mimeType",
    indonesian: "Dokumen harus berupa PDF, JPEG, atau PNG.",
    english: "The document must be in one of these formats: PDF, JPEG or PNG.",
  },
  {
    reason: "document_size_not_valid",
    field: "sizeBytes",
    indonesian: "Ukuran dokumen tidak valid.",
    english: "The size of the document is not valid.",
  },
  {
    reason: "document_too_large",
    field: "sizeBytes",
    indonesian: "Ukuran dokumen melebihi 10 MB.",
    english: "The document is larger than 10 MB.",
  },
  {
    reason: "document_not_uploaded",
    field: "fileKey",
    indonesian: "Dokumen belum selesai diunggah.",
    english: "The document has not finished uploading.",
  },
  {
    reason: "document_upload_expired",
    field: "fileKey",
    indonesian: "Dokumen ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
    english: "This document was uploaded more than 6 days ago. Upload it again.",
  },
  {
    reason: "document_already_attached",
    field: "fileKey",
    indonesian: "Dokumen ini sudah dilampirkan.",
    english: "This document is already attached.",
  },
  {
    reason: "proof_type_missing",
    field: "method",
    indonesian: "Pilih cara bukti.",
    english: "Choose a type of proof.",
  },
  {
    reason: "claim_action_missing",
    field: "claimAction",
    indonesian: "Pilih tindakan.",
    english: "Choose an action.",
  },
  {
    reason: "claim_target_missing",
    field: "targetInstitutionId",
    indonesian: "Pilih institusi tujuan.",
    english: "Choose the destination institution.",
  },
  {
    reason: "email_missing",
    field: "requesterEmail",
    indonesian: "Email wajib diisi.",
    english: "Enter an email address.",
  },
  {
    reason: "email_not_valid",
    field: "requesterEmail",
    indonesian: "Email tidak valid.",
    english: "The email address is not valid.",
  },
  {
    reason: "request_reason_missing",
    field: "reason",
    indonesian: "Alasan wajib diisi.",
    english: "A reason is required.",
  },
  {
    reason: "takedown_scope_missing",
    field: "scope",
    indonesian: "Pilih apa yang ingin diturunkan.",
    english: "Choose what you want taken down.",
  },
  {
    reason: "takedown_reason_missing",
    field: "reason",
    indonesian: "Alasan penurunan wajib diisi.",
    english: "A reason for the takedown is required.",
  },
  {
    reason: "note_missing",
    field: "note",
    indonesian: "Catatan wajib diisi.",
    english: "A note is required.",
  },
  {
    reason: "takedown_only_dismiss",
    field: "action",
    indonesian: "Repost ini sudah diturunkan. Permintaan ini hanya bisa ditolak.",
    english: "This repost has already been taken down. This request can only be rejected.",
  },
  {
    reason: "guidebook_link_or_file",
    field: "guidebooks.0.url",
    indonesian: "Setiap dokumen lomba diisi tautan atau berkas, salah satu saja.",
    english: "Give each competition document either a link or a file.",
  },
  {
    reason: "guidebook_repeated",
    field: "guidebooks.1.url",
    indonesian: "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.",
    english: "The same competition document cannot be listed twice.",
  },
  {
    reason: "guidebook_name_link",
    field: "guidebooks.0.name",
    indonesian: "Nama dokumen lomba tidak boleh berisi tautan.",
    english: "A competition document name cannot hold a link.",
  },
  {
    reason: "guidebook_entry_not_found",
    field: "guidebooks",
    indonesian: "Dokumen lomba tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.",
    english:
      "The competition document was not found on this repost. Reload the page, then try again.",
  },
  {
    reason: "too_many_guidebooks",
    field: "guidebooks",
    limit: 10,
    indonesian: "Maksimal 10 dokumen lomba.",
    english: "Max. 10 competition documents.",
  },
];

const messageOf = async (response: Response, language: AppLanguage, branchCount = 1) => {
  const refusal = await toRefusal(response, "fallback", language, { cabangCount: branchCount });
  return refusal.message;
};

describe("every refusal in both languages", () => {
  it.each(ROWS)(
    "writes $reason on $field",
    async ({ reason, field, limit, branchCount, indonesian, english }) => {
      const response = () => refusedWith({ fields: [field], reason, limit }, indonesian);

      const inIndonesian = await toRefusal(response(), "fallback", "id", {
        cabangCount: branchCount,
      });
      const inEnglish = await toRefusal(response(), "fallback", "en", { cabangCount: branchCount });

      expect(inIndonesian.message).toBe(indonesian);
      expect(inIndonesian.fieldErrors).toEqual({ [field]: indonesian });
      expect(inEnglish.message).toBe(english);
      expect(inEnglish.fieldErrors).toEqual({ [field]: english });
    },
  );

  it("has a row for every reason the word file holds", () => {
    const { fixed, named, limited } = REPOST_VALUE_WORDS.en;
    const everyReason = Object.keys({ ...fixed, ...named, ...limited }).sort();
    const listed = [...new Set(ROWS.map(({ reason }) => reason))].sort();

    expect(listed).toEqual(everyReason);
  });

  it.each([
    ["over_character_limit", "title", "Title is too long. Max. 1 character."],
    ["too_long", "title", "Title is too long. Max. 1 character."],
    ["too_many_contacts", "contacts", "Max. 1 contact."],
    ["too_many_branches", "categories", "Max. 1 competition branch."],
    ["too_many_topics", "categories.0.topics", "Max. 1 topic."],
    ["too_many_fee_waves", "categories.0.feeWaves", "Max. 1 fee period."],
    ["too_many_prize_rows", "categories.0.prizes", "Max. 1 prize row."],
  ])("writes %s with a limit of one in the singular", async (reason, field, english) => {
    const response = refusedWith({ fields: [field], reason, limit: 1 }, "Kalimat dari server.");

    await expect(messageOf(response, "en")).resolves.toBe(english);
  });
});

describe("a refused value without a reason the page can word", () => {
  it.each([
    ["a named field", { fields: ["title"] }, "The value of Title is not valid."],
    [
      "a field of one of two branches",
      { fields: ["categories.1.feeWaves.0.amount"] },
      "The value of Branch 2 · Fee (rupiah) is not valid.",
    ],
    [
      "the name of a prize row in one of two branches",
      { fields: ["categories.1.prizes.0.title"] },
      "The value of Branch 2 · Prize name is not valid.",
    ],
    [
      "the text of a prize row in one of two branches",
      { fields: ["categories.1.prizes.0.description"] },
      "The value of Branch 2 · Prize is not valid.",
    ],
    ["a field with no name", { fields: ["releaseLinks"] }, "One of the values is not valid."],
    ["no field", {}, "One of the values is not valid."],
    [
      "a reason the page does not know",
      { fields: ["title"], reason: "a_later_reason" },
      "The value of Title is not valid.",
    ],
    [
      "a limit reason without its limit",
      { fields: ["title"], reason: "too_long" },
      "The value of Title is not valid.",
    ],
  ])("says a general sentence for %s in English", async (_case, details, english) => {
    const response = () => refusedWith(details, "Kalimat dari server.");

    await expect(messageOf(response(), "en", 2)).resolves.toBe(english);
    await expect(messageOf(response(), "id", 2)).resolves.toBe("Kalimat dari server.");
  });

  it("says the fallback of the action for another code in English", async () => {
    const response = () =>
      refusedWith({ fields: ["sourceAccount"] }, "Kalimat dari server.", "repost_field_locked");

    await expect(messageOf(response(), "en")).resolves.toBe("fallback");
  });

  it("words a reason whatever the code of the answer is", async () => {
    const response = refusedWith(
      { fields: ["images"], reason: "field_staff_only" },
      "Kalimat dari server.",
      "repost_field_locked",
    );

    await expect(messageOf(response, "en")).resolves.toBe(
      "Only Lombakita staff can change this field.",
    );
  });
});

const renderForm = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost"
              competitionId="repost-1"
              status="draft"
              initialValues={{
                ...EMPTY_REPOST_FORM_VALUES,
                title: "Lomba Uji",
                sourceAccount: "@himpunan",
              }}
              apiBasePath="/api/platform-ops/reposts"
              listHref="/repost"
              editHrefBase="/repost"
              poster={null}
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const textOfElement = (id: string) => document.getElementById(id)?.textContent;

describe("the repost form with a refused save that names two fields", () => {
  it.each([
    {
      language: "en",
      save: "Save",
      sentence: "These fields are locked while there is a claim on this competition info.",
    },
    {
      language: "id",
      save: "Simpan",
      sentence: "Kolom ini terkunci selama ada klaim atas info lomba ini.",
    },
  ] as const)(
    "says the sentence above and below both fields in $language",
    async ({ language, save, sentence }) => {
      fetchMock.mockResolvedValue(
        refusedWith(
          { fields: ["sourceAccount", "originalPostUrl"], reason: "field_locked_by_claim" },
          "Kolom ini terkunci selama ada klaim atas info lomba ini.",
          "repost_field_locked",
        ),
      );
      renderForm(language);

      fireEvent.click(screen.getByRole("button", { name: save }));

      await waitFor(() => expect(textOfElement("repost-form-refusal")).toBe(sentence));
      expect(textOfElement("repost-sourceAccount-error")).toBe(sentence);
      expect(textOfElement("repost-originalPostUrl-error")).toBe(sentence);
    },
  );
});
