// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REPOST_VALUE_WORDS,
  type RepostValueReason,
} from "@/lib/language/words/repost-value-words";
import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
  createCompetitionImageUploadGrant,
  reorderCompetitionImages,
} from "@/server/competitions/competition-image-service";
import type { Database } from "@/server/db/client";
import { storeCabangCorrections } from "@/server/reposts/repost-cabang-corrections";
import { readCategory } from "@/server/reposts/repost-category-fields";
import { targetSlugUnavailableError } from "@/server/reposts/repost-claim-approval";
import {
  attachClaimDocument,
  createClaimDocumentUploadGrant,
  fileRepostClaim,
} from "@/server/reposts/repost-claim-service";
import { RepostError } from "@/server/reposts/repost-error";
import { guidebookKeyPrefix } from "@/server/reposts/repost-guidebook-store";
import {
  attachGuidebookFile,
  createGuidebookUploadGrant,
} from "@/server/reposts/repost-guidebook-upload";
import type { RepostReadingActor } from "@/server/reposts/repost-reading-access";
import {
  buildRepostPatch,
  parseRepostInput,
  type RepostInput,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import { updateManualRepost } from "@/server/reposts/repost-manual-service";
import {
  decideTakedownRequest,
  readRequiredNote,
} from "@/server/reposts/repost-moderation-service";
import {
  presignReadingDocumentUpload,
  readReadingDocumentText,
} from "@/server/reposts/repost-reading-document";
import { parseReadingBody } from "@/server/reposts/repost-reading-request";
import { takedownRepostAsStaff } from "@/server/reposts/repost-staff-service";
import { readTakedownRequestOnLiveRepost } from "@/server/reposts/repost-takedown-request-service";
import { createDraftWithFreeSlug, writeRepostInput } from "@/server/reposts/repost-write-steps";
import { R2_PREFIX_REPOST_CLAIMS } from "@/server/storage/r2-key-prefixes";

const state = vi.hoisted(() => ({
  repost: {} as Record<string, unknown>,
  tx: null as unknown,
  storedObject: null as null | { sizeBytes: number; contentType: string; lastModified: Date },
  objectHead: new Uint8Array() as Uint8Array,
  isAddressTaken: false,
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  headObject: async () => state.storedObject,
  generatePresignedPutUrl: async () => "https://r2.test/put",
  generatePresignedGetUrl: async () => "https://r2.test/get",
  readObjectHead: async () => state.objectHead,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/competitions/competition-address", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-address")>()),
  isCompetitionAddressTaken: async () => state.isAddressTaken,
}));

vi.mock("@/server/reposts/repost-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/reposts/repost-store")>()),
  loadRepost: async () => state.repost,
  loadRepostForUpdate: async () => state.repost,
  loadHouseWorkspaceId: async () => "house-workspace",
  assertRepostIsUnclaimedStaffRepost: () => undefined,
  assertEditorMayEditRepost: async () => undefined,
}));

vi.mock("@/server/reposts/repost-staff-mutation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/reposts/repost-staff-mutation")>()),
  runStaffRepostMutation: async (
    _actorUserId: string,
    _competitionId: string,
    _db: unknown,
    mutate: (context: unknown) => unknown,
  ) => mutate({ tx: state.tx, repost: state.repost, actor: { userId: "staff-1" } }),
  writeAuditRow: async () => undefined,
}));

vi.mock("@/server/reposts/repost-manual-mutation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/reposts/repost-manual-mutation")>()),
  runManualRepostMutation: async (
    _poster: unknown,
    _competitionId: string,
    _db: unknown,
    mutate: (mutation: unknown) => unknown,
  ) => mutate({ tx: state.tx, repost: state.repost }),
  isLockedByContactRemoval: async () => true,
  areSourceFieldsLockedByClaim: async () => true,
  writeManualAuditRow: async () => undefined,
}));

vi.mock("@/server/platform-ops/operator-actor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform-ops/operator-actor")>()),
  resolvePlatformOpsActor: async () => ({ userId: "staff-1" }),
}));

vi.mock("@/server/institution-verification/operator-institution-conflict", async (original) => ({
  ...(await original<
    typeof import("@/server/institution-verification/operator-institution-conflict")
  >()),
  assertOperatorHasNoInstitutionRelationship: async () => undefined,
}));

// Every query of this database answers with the next of the given results, and with no rows once
// they run out. An Error among them rejects its query.
const databaseAnswering = (...results: unknown[]): Database => {
  const query = (): unknown =>
    new Proxy(() => undefined, {
      get: (_target, property) => {
        if (property !== "then") return () => query();
        return (resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
          const next = results.shift() ?? [];
          if (next instanceof Error) reject(next);
          else resolve(next);
        };
      },
    });
  const database = {
    select: () => query(),
    insert: () => query(),
    update: () => query(),
    delete: () => query(),
    // The link locks, which answer nothing.
    execute: async () => undefined,
    transaction: async (run: (tx: unknown) => unknown) => run(database),
  };
  return database as unknown as Database;
};

const storedRepost = (values: Record<string, unknown> = {}): RepostRow =>
  ({
    id: "11111111-1111-4111-8111-111111111111",
    institutionId: "workspace-1",
    createdByUserId: "poster-1",
    channel: "manual_repost",
    status: "draft",
    title: "Lomba Esai",
    sourcePlatform: null,
    sourcePlatformOther: null,
    sourceAccount: null,
    organizerDisplayName: null,
    location: null,
    locationCity: null,
    registrationStartAt: null,
    registrationEndAt: null,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    awardingAt: null,
    takenDownAt: null,
    takenDownKind: null,
    ...values,
  }) as unknown as RepostRow;

const ID = "11111111-1111-4111-8111-111111111111";
const CLAIM_ID = "22222222-2222-4222-8222-222222222222";
const CLAIMANT = { userId: "claimant-1" };
const POSTER = { userId: "poster-1" } as Parameters<typeof updateManualRepost>[0];
const STAFF: RepostReadingActor = { kind: "staff", userId: "staff-1" };
const AS_POSTER: RepostReadingActor = { kind: "poster", editor: POSTER };
const GUIDEBOOK_KEY = `${guidebookKeyPrefix(ID)}panduan.pdf`;
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7");

const IMAGE_KEY = `${competitionImageKeyPrefix(ID)}poster.png`;
const CLAIM_KEY = `${R2_PREFIX_REPOST_CLAIMS.replace("{userId}", CLAIMANT.userId).replace(
  "{claimId}",
  CLAIM_ID,
)}proof.pdf`;
const OPEN_CLAIM = { id: CLAIM_ID, status: "pending", documentR2Keys: [] as string[] };

const storedFile = (contentType: string, lastModified = new Date()) => ({
  sizeBytes: 100,
  contentType,
  lastModified,
});

const input = (value: Record<string, unknown>) => () => parseRepostInput(value);
const branch = (value: Record<string, unknown>) => input({ categories: [value] });
const prizeRows = (prizes: unknown[]) => branch({ prizes });
const statedFees = (feeWaves: unknown[], extra: Record<string, unknown> = {}) =>
  branch({ feeState: "stated", feeWaves, ...extra });
const patch = (value: RepostInput) => () => buildRepostPatch(storedRepost(), value);
const write =
  (value: RepostInput, stored: Record<string, unknown> = {}) =>
  () =>
    writeRepostInput(databaseAnswering() as never, storedRepost(stored), value);

const update =
  (value: RepostInput, stored: Record<string, unknown>, ...results: unknown[]) =>
  () => {
    state.repost = storedRepost(stored);
    state.tx = databaseAnswering(...results);
    return updateManualRepost(POSTER, ID, value, databaseAnswering());
  };

const moveDraft =
  (stored: Record<string, unknown>, ...results: unknown[]) =>
  () => {
    state.repost = storedRepost(stored);
    state.tx = databaseAnswering(...results);
    return updateManualRepost(POSTER, ID, {}, databaseAnswering(), null);
  };

const takedownRequest = (value: Record<string, unknown>) => () =>
  readTakedownRequestOnLiveRepost(
    ID,
    {
      scope: "whole_listing",
      requesterEmail: "panitia@example.com",
      reason: "Poster salah",
      ...value,
    },
    databaseAnswering(),
  );

const claim = (value: Record<string, unknown>) => () =>
  fileRepostClaim(
    CLAIMANT,
    ID,
    { method: "staff_check", claimAction: "move", targetInstitutionId: "workspace-1", ...value },
    databaseAnswering(),
  );

const claimUpload = (contentType: string, sizeBytes: number) => () =>
  createClaimDocumentUploadGrant(
    CLAIMANT,
    ID,
    CLAIM_ID,
    { contentType, sizeBytes },
    databaseAnswering([OPEN_CLAIM]),
  );

const claimAttach =
  (stored: typeof state.storedObject, documentR2Keys: string[] = []) =>
  () => {
    state.storedObject = stored;
    const claimRow = { ...OPEN_CLAIM, documentR2Keys };
    return attachClaimDocument(CLAIMANT, ID, CLAIM_ID, CLAIM_KEY, databaseAnswering([claimRow]));
  };

const readingUpload = (contentType: string, sizeBytes: number) => () =>
  presignReadingDocumentUpload(ID, { contentType, sizeBytes }, new Date());

const imageUpload = (contentType: string, sizeBytes: number) => () =>
  createCompetitionImageUploadGrant(STAFF, ID, { contentType, sizeBytes }, databaseAnswering());

const imageAttach =
  (stored: typeof state.storedObject, ...results: unknown[]) =>
  () => {
    state.storedObject = stored;
    state.tx = databaseAnswering(...results);
    return attachCompetitionImage(STAFF, ID, IMAGE_KEY, databaseAnswering());
  };

const guidebookUpload = (contentType: string, sizeBytes: number) => () =>
  createGuidebookUploadGrant(STAFF, ID, { contentType, sizeBytes }, databaseAnswering());

const guidebookAttach =
  (
    stored: typeof state.storedObject,
    {
      actor = STAFF,
      objectHead = PDF_BYTES,
      rows = [],
    }: { actor?: RepostReadingActor; objectHead?: Uint8Array; rows?: unknown[] } = {},
  ) =>
  () => {
    state.storedObject = stored;
    state.objectHead = objectHead;
    state.tx = databaseAnswering(rows);
    const file = { fileKey: GUIDEBOOK_KEY, fileName: "panduan.pdf" };
    return attachGuidebookFile(actor, ID, file, databaseAnswering());
  };

type Case = {
  reason: RepostValueReason["reason"];
  provoke: () => unknown;
  field: string;
  message: string;
  limit?: number;
  code?: "repost_field_locked";
};

const CASES: Case[] = [
  {
    reason: "too_long",
    provoke: input({ sourceAccount: "a".repeat(201) }),
    field: "sourceAccount",
    message: "Akun penyelenggara terlalu panjang. Maksimal 200 karakter.",
    limit: 200,
  },
  {
    reason: "not_a_web_link",
    provoke: branch({ registrationUrl: "ftp://example.com" }),
    field: "categories.0.registrationUrl",
    message: "Tautan pendaftaran harus diawali http:// atau https://.",
  },
  {
    reason: "not_a_date",
    provoke: branch({ eventStartDate: "2027-13" }),
    field: "categories.0.eventStartDate",
    message: "Pelaksanaan mulai bukan tanggal valid.",
  },
  {
    reason: "not_a_time",
    provoke: branch({ registrationEnd: { date: "2027-05-10", time: "99:99" } }),
    field: "categories.0.registrationEnd",
    message: "Jam pada Pendaftaran ditutup tidak valid.",
  },
  {
    reason: "not_a_whole_number",
    provoke: branch({ mode: "team", minTeamSize: 1.5 }),
    field: "categories.0.minTeamSize",
    message: "Anggota tim minimum harus berupa bilangan bulat yang valid.",
  },
  {
    reason: "contact_name_missing",
    provoke: input({ contacts: [{ name: "" }] }),
    field: "contacts",
    message: "Nama kontak wajib diisi.",
  },
  {
    reason: "contact_phone_not_valid",
    provoke: input({ contacts: [{ name: "Budi", phone: "123" }] }),
    field: "contacts",
    message: "Nomor telepon kontak tidak valid.",
  },
  {
    reason: "too_many_contacts",
    provoke: input({ contacts: Array.from({ length: 11 }, () => ({ name: "Budi" })) }),
    field: "contacts",
    message: "Maksimal 10 kontak.",
    limit: 10,
  },
  {
    reason: "over_character_limit",
    provoke: input({ title: "a".repeat(201) }),
    field: "title",
    message: "Judul maksimal 200 karakter.",
    limit: 200,
  },
  {
    reason: "over_character_limit",
    provoke: branch({ description: "a".repeat(2001) }),
    field: "categories.0.description",
    message: "Deskripsi cabang maksimal 2000 karakter.",
    limit: 2000,
  },
  {
    reason: "over_character_limit",
    provoke: () => parseReadingBody({ caption: "a".repeat(5001) }),
    field: "caption",
    message: "Teks postingan maksimal 5000 karakter.",
    limit: 5000,
  },
  {
    reason: "over_character_limit",
    provoke: () => parseReadingBody({ websiteUrl: "a".repeat(2049) }),
    field: "websiteUrl",
    message: "Tautan situs maksimal 2048 karakter.",
    limit: 2048,
  },
  {
    reason: "over_character_limit",
    provoke: () => takedownRepostAsStaff("staff-1", ID, "a".repeat(1001), databaseAnswering()),
    field: "reason",
    message: "Alasan maksimal 1000 karakter.",
    limit: 1000,
  },
  {
    reason: "platform_name_missing",
    provoke: patch({ sourcePlatform: "other", sourcePlatformOther: null }),
    field: "sourcePlatformOther",
    message: "Isi nama platform lainnya.",
  },
  {
    reason: "event_ends_before_start",
    provoke: branch({ eventStartDate: "2027-05-10", eventEndDate: "2027-05-01" }),
    field: "categories.0.eventEndDate",
    message: "Acara berakhir harus setelah acara mulai.",
  },
  {
    reason: "results_before_event_end",
    provoke: branch({ eventEndDate: "2027-05-10", resultAnnouncementDate: "2027-05-01" }),
    field: "categories.0.resultAnnouncementDate",
    message: "Pengumuman hasil harus pada atau setelah acara berakhir.",
  },
  {
    reason: "too_many_topics",
    provoke: branch({
      topics: ["hackathon", "essay", "debate", "olympiad", "business", "engineering"],
    }),
    field: "categories.0.topics",
    message: "Topik maksimal 5.",
    limit: 5,
  },
  {
    reason: "not_above_zero",
    provoke: () => readCategory({ prizeTotalAmount: 0 }, 0),
    field: "categories.0.prizeTotalAmount",
    message: "Total hadiah (rupiah) harus lebih dari nol.",
  },
  {
    reason: "below_one",
    provoke: branch({ mode: "team", minTeamSize: 0 }),
    field: "categories.0.minTeamSize",
    message: "Anggota tim minimum minimal 1.",
  },
  {
    reason: "min_members_above_max",
    provoke: branch({ mode: "team", minTeamSize: 5, maxTeamSize: 2 }),
    field: "categories.0.minTeamSize",
    message: "Anggota tim minimum tidak boleh melebihi anggota tim maksimum.",
  },
  {
    reason: "fee_amount_missing",
    provoke: statedFees([{}]),
    field: "categories.0.feeWaves.0.amount",
    message: "Biaya (rupiah) wajib diisi.",
  },
  {
    reason: "wave_end_date_missing",
    provoke: statedFees([{ amount: 1 }, { amount: 2 }]),
    field: "categories.0.feeWaves.0.endsOn",
    message: "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
  },
  {
    reason: "wave_end_dates_not_rising",
    provoke: statedFees([
      { amount: 1, endsOn: "2027-05-10" },
      { amount: 2, endsOn: "2027-05-10" },
      { amount: 3 },
    ]),
    field: "categories.0.feeWaves.1.endsOn",
    message: "Tanggal akhir gelombang harus makin lambat.",
  },
  {
    reason: "wave_end_after_close",
    provoke: statedFees([{ amount: 1, endsOn: "2027-05-10" }, { amount: 2 }], {
      registrationEnd: { date: "2027-05-01" },
    }),
    field: "categories.0.feeWaves.0.endsOn",
    message: "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
  },
  {
    reason: "wave_end_date_on_last_price",
    provoke: statedFees([{ amount: 1, endsOn: "2027-05-10" }]),
    field: "categories.0.feeWaves.0.endsOn",
    message:
      "Harga terakhir tanpa nama berlaku sampai pendaftaran tutup. Kosongkan tanggalnya atau beri harga ini nama.",
  },
  {
    reason: "fee_missing",
    provoke: statedFees([]),
    field: "categories.0.feeWaves",
    message: "Isi minimal satu biaya.",
  },
  {
    reason: "too_many_fee_waves",
    provoke: statedFees(Array.from({ length: 11 }, () => ({ amount: 1 }))),
    field: "categories.0.feeWaves",
    message: "Gelombang biaya maksimal 10.",
    limit: 10,
  },
  {
    reason: "fee_wave_repeated",
    provoke: statedFees([
      { amount: 1, name: "Umum" },
      { amount: 2, name: " umum " },
    ]),
    field: "categories.0.feeWaves.1.name",
    message: "Dua harga dengan nama dan batas tanggal yang sama tidak bisa disimpan.",
  },
  {
    reason: "fee_wave_needs_name",
    provoke: () => {
      const cabang = { id: "cabang-1", title: "Cabang", feeState: "stated" };
      const price = { categoryId: cabang.id, amount: 1, endsOn: null };
      // The category ids, the cabang rows, their topics and their prices.
      const database = databaseAnswering(
        [cabang],
        [cabang],
        [],
        [
          { ...price, name: "Pelajar" },
          { ...price, name: null },
        ],
      );
      const corrections = { [cabang.id]: { feeWaveNames: ["", null] } };
      return storeCabangCorrections(database as never, storedRepost(), corrections, []);
    },
    field: "categories.0.feeWaves.0.name",
    message: "Harga ini perlu nama. Ketik nama lain.",
  },
  {
    reason: "place_holds_contact",
    provoke: branch({ locationCity: "Hubungi 0812 3456 7890" }),
    field: "categories.0.locationCity",
    message: "Tempat tidak boleh memuat tautan atau nomor telepon.",
  },
  {
    reason: "online_has_no_place",
    provoke: branch({ location: "online", locationCity: "Bandung" }),
    field: "categories.0.locationCity",
    message: "Lomba daring tidak punya tempat. Kosongkan Tempat atau ubah formatnya.",
  },
  {
    reason: "too_many_stages",
    provoke: input({ stages: Array.from({ length: 16 }, () => ({})) }),
    field: "stages",
    message: "Jadwal lain paling banyak 15 baris.",
    limit: 15,
  },
  {
    reason: "stage_title_missing",
    provoke: input({ stages: [{ startDate: "2027-05-10" }] }),
    field: "stages.0.title",
    message: "Isi nama jadwal.",
  },
  {
    reason: "stage_holds_contact",
    provoke: input({ stages: [{ title: "Hubungi 0812 3456 7890", startDate: "2027-05-10" }] }),
    field: "stages.0.title",
    message: "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
  },
  {
    reason: "stage_start_missing",
    provoke: input({ stages: [{ title: "Final" }] }),
    field: "stages.0.startDate",
    message: "Isi tanggal mulai jadwal ini.",
  },
  {
    reason: "stage_ends_before_start",
    provoke: input({
      stages: [{ title: "Final", startDate: "2027-05-10", endDate: "2027-05-09" }],
    }),
    field: "stages.0.endDate",
    message: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
  },
  {
    reason: "first_prize_above_total",
    provoke: () => readCategory({ prizeTotalAmount: 1, prizeFirstAmount: 2 }, 0),
    field: "categories.0.prizeFirstAmount",
    message: "Hadiah juara 1 (rupiah) tidak boleh melebihi total hadiah.",
  },
  {
    reason: "audience_and_not_stated",
    provoke: branch({ audience: ["umum"], audienceNotStated: true }),
    field: "categories.0.audience",
    message: "Pilih audiens atau Tidak disebut, bukan keduanya.",
  },
  {
    reason: "prize_holds_contact",
    provoke: prizeRows([{ title: "Juara 1", description: "Hubungi 0812 3456 7890" }]),
    field: "categories.0.prizes.0.description",
    message: "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.",
  },
  {
    reason: "prize_title_missing",
    provoke: prizeRows([{ title: " ", description: "Piala" }]),
    field: "categories.0.prizes.0.title",
    message: "Isi nama hadiah.",
  },
  {
    reason: "prize_description_missing",
    provoke: prizeRows([{ title: "Juara 1", description: "" }]),
    field: "categories.0.prizes.0.description",
    message: "Isi keterangan hadiah.",
  },
  {
    reason: "too_many_prize_rows",
    provoke: prizeRows(
      Array.from({ length: 21 }, () => ({ title: "Juara 1", description: "Piala" })),
    ),
    field: "categories.0.prizes",
    message: "Hadiah maksimal 20 baris.",
    limit: 20,
  },
  {
    reason: "guidebook_wrong_type",
    provoke: guidebookUpload("text/plain", 1),
    field: "mimeType",
    message: "Berkas harus berupa PDF atau DOCX.",
  },
  {
    reason: "guidebook_wrong_type",
    provoke: guidebookAttach(storedFile("application/pdf"), { objectHead: new Uint8Array() }),
    field: "fileKey",
    message: "Berkas harus berupa PDF atau DOCX.",
  },
  {
    reason: "guidebook_size_not_valid",
    provoke: guidebookUpload("application/pdf", 0),
    field: "sizeBytes",
    message: "Ukuran berkas tidak valid.",
  },
  {
    reason: "guidebook_size_not_valid",
    provoke: guidebookAttach({ ...storedFile("application/pdf"), sizeBytes: 0 }),
    field: "fileKey",
    message: "Ukuran berkas tidak valid.",
  },
  {
    reason: "guidebook_too_large",
    provoke: guidebookUpload("application/pdf", 11 * 1024 * 1024),
    field: "sizeBytes",
    message: "Ukuran berkas melebihi 10 MB.",
  },
  {
    reason: "guidebook_too_large",
    provoke: guidebookAttach({ ...storedFile("application/pdf"), sizeBytes: 11 * 1024 * 1024 }),
    field: "fileKey",
    message: "Ukuran berkas melebihi 10 MB.",
  },
  {
    reason: "guidebook_not_uploaded",
    provoke: guidebookAttach(null),
    field: "fileKey",
    message: "Berkas belum selesai diunggah.",
  },
  {
    reason: "guidebook_upload_expired",
    provoke: guidebookAttach(storedFile("application/pdf", new Date(0))),
    field: "fileKey",
    message: "Berkas ini sudah terlalu lama diunggah. Unggah berkasnya lagi.",
  },
  {
    reason: "guidebook_already_attached",
    provoke: guidebookAttach(storedFile("application/pdf"), { rows: [{ id: "file-1" }] }),
    field: "fileKey",
    message: "Berkas ini sudah dilampirkan.",
  },
  {
    reason: "guidebook_not_found",
    provoke: () => {
      const value = parseRepostInput({ guidebooks: [{ fileId: ID }] });
      return writeRepostInput(databaseAnswering() as never, storedRepost(), value);
    },
    field: "guidebooks.0.fileId",
    message: "Berkas dokumen lomba tidak ditemukan pada repost ini.",
  },
  {
    reason: "guidebook_name_link",
    provoke: () => {
      const guidebooks = [{ name: "kampus.ac.id/panduan", url: "https://lomba.example/p" }];
      const value = parseRepostInput({ guidebooks });
      return writeRepostInput(databaseAnswering() as never, storedRepost(), value);
    },
    field: "guidebooks.0.name",
    message: "Nama dokumen lomba tidak boleh berisi tautan.",
  },
  {
    reason: "guidebook_link_or_file",
    provoke: input({ guidebooks: [{ name: "Panduan" }] }),
    field: "guidebooks.0.url",
    message: "Setiap dokumen lomba diisi tautan atau berkas, salah satu saja.",
  },
  {
    reason: "guidebook_repeated",
    provoke: input({ guidebooks: [{ fileId: ID }, { fileId: ID }] }),
    field: "guidebooks.1.fileId",
    message: "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.",
  },
  {
    reason: "too_many_guidebooks",
    provoke: () => {
      const guidebooks = Array.from({ length: 11 }, (_unused, position) => ({
        url: `https://panduan.example.org/${position}`,
      }));
      const value = parseRepostInput({ guidebooks });
      return writeRepostInput(databaseAnswering() as never, storedRepost(), value);
    },
    field: "guidebooks",
    message: "Maksimal 10 dokumen lomba.",
    limit: 10,
  },
  {
    reason: "guidebook_entry_not_found",
    provoke: () => {
      const unknown = {
        url: "https://panduan.example.org/lain",
        fileId: null,
        change: { remove: true as const },
      };
      return storeCabangCorrections(databaseAnswering() as never, storedRepost(), {}, [unknown]);
    },
    field: "guidebooks",
    message: "Dokumen lomba tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.",
  },
  {
    reason: "field_staff_only",
    provoke: guidebookAttach(storedFile("application/pdf"), { actor: AS_POSTER }),
    field: "guidebooks",
    message: "Kolom ini hanya bisa diubah oleh tim Lombakita.",
    code: "repost_field_locked",
  },
  {
    reason: "too_many_branches",
    provoke: input({ categories: Array.from({ length: 21 }, () => ({})) }),
    field: "categories",
    message: "Maksimal 20 cabang lomba.",
    limit: 20,
  },
  {
    reason: "title_missing",
    provoke: write({ title: "" }),
    field: "title",
    message: "Judul wajib diisi.",
  },
  {
    reason: "title_address_taken",
    provoke: () => {
      state.isAddressTaken = true;
      return createDraftWithFreeSlug("Lomba Esai", "workspace-1", databaseAnswering(), vi.fn());
    },
    field: "title",
    message: "Judul ini sudah dipakai. Ubah judul lalu coba lagi.",
  },
  {
    reason: "website_social_media",
    provoke: () => parseReadingBody({ websiteUrl: "https://instagram.com/lomba" }),
    field: "websiteUrl",
    message: "Tautan media sosial tidak bisa dibaca di sini. Pakai tautan situs lomba.",
  },
  {
    reason: "website_not_public",
    provoke: () => parseReadingBody({ websiteUrl: "bukan alamat" }),
    field: "websiteUrl",
    message: "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.",
  },
  {
    reason: "post_as_fixed",
    provoke: moveDraft({ status: "published" }, [{ isHouseWorkspace: false }]),
    field: "postAsInstitutionId",
    message: "Posting sebagai tidak bisa diubah setelah repost tayang.",
  },
  {
    reason: "address_just_taken",
    provoke: moveDraft(
      {},
      [{ isHouseWorkspace: false }],
      Object.assign(new Error("duplicate key"), {
        code: "23505",
        constraint: "competitions_institution_id_slug_unique_idx",
      }),
    ),
    field: "postAsInstitutionId",
    message: "Alamat repost ini baru saja dipakai. Coba simpan lagi.",
  },
  {
    reason: "address_taken_in_institution",
    provoke: () => {
      throw targetSlugUnavailableError();
    },
    field: "slug",
    message: "Alamat lomba tidak tersedia di institusi ini.",
  },
  {
    reason: "field_staff_only",
    provoke: update({ organizerDisplayName: "Nama lain" }, {}, [{ isHouseWorkspace: false }]),
    field: "organizerDisplayName",
    message: "Kolom ini hanya bisa diubah oleh tim Lombakita.",
    code: "repost_field_locked",
  },
  {
    reason: "field_staff_only",
    provoke: () => {
      state.tx = databaseAnswering();
      return reorderCompetitionImages(AS_POSTER, ID, [], databaseAnswering());
    },
    field: "images",
    message: "Kolom ini hanya bisa diubah oleh tim Lombakita.",
    code: "repost_field_locked",
  },
  {
    reason: "field_locked_by_claim",
    provoke: update({ sourceAccount: "akunlain" }, {}, [{ isHouseWorkspace: true }]),
    field: "sourceAccount",
    message: "Kolom ini terkunci selama ada klaim atas info lomba ini.",
    code: "repost_field_locked",
  },
  {
    reason: "image_wrong_type",
    provoke: imageUpload("text/plain", 1),
    field: "mimeType",
    message: "Gambar harus berupa JPEG, PNG, atau WebP.",
  },
  {
    reason: "image_wrong_type",
    provoke: imageAttach(storedFile("text/plain")),
    field: "fileKey",
    message: "Gambar harus berupa JPEG, PNG, atau WebP.",
  },
  {
    reason: "image_size_not_valid",
    provoke: imageUpload("image/png", 0),
    field: "sizeBytes",
    message: "Ukuran gambar tidak valid.",
  },
  {
    reason: "image_too_large",
    provoke: imageUpload("image/png", 9 * 1024 * 1024),
    field: "sizeBytes",
    message: "Ukuran gambar melebihi 8 MB.",
  },
  {
    reason: "image_too_large",
    provoke: imageAttach({ ...storedFile("image/png"), sizeBytes: 9 * 1024 * 1024 }),
    field: "fileKey",
    message: "Ukuran gambar melebihi 8 MB.",
  },
  {
    reason: "image_not_uploaded",
    provoke: imageAttach(null),
    field: "fileKey",
    message: "Gambar belum selesai diunggah.",
  },
  {
    reason: "image_upload_expired",
    provoke: imageAttach(storedFile("image/png", new Date(0))),
    field: "fileKey",
    message: "Gambar ini sudah terlalu lama diunggah. Unggah gambarnya lagi.",
  },
  {
    reason: "image_already_attached",
    provoke: imageAttach(storedFile("image/png"), [{ r2Key: IMAGE_KEY }]),
    field: "fileKey",
    message: "Gambar ini sudah dilampirkan.",
  },
  {
    reason: "image_order_mismatch",
    provoke: () => {
      state.tx = databaseAnswering([{ id: "image-1" }]);
      return reorderCompetitionImages(STAFF, ID, [], databaseAnswering());
    },
    field: "imageIds",
    message: "Urutan gambar tidak cocok dengan gambar yang ada.",
  },
  {
    reason: "reading_document_wrong_type",
    provoke: readingUpload("text/plain", 1),
    field: "mimeType",
    message: "Dokumen harus berupa PDF atau DOCX.",
  },
  {
    reason: "claim_document_wrong_type",
    provoke: claimUpload("text/plain", 1),
    field: "mimeType",
    message: "Dokumen harus berupa PDF, JPEG, atau PNG.",
  },
  {
    reason: "claim_document_wrong_type",
    provoke: claimAttach(storedFile("text/plain")),
    field: "fileKey",
    message: "Dokumen harus berupa PDF, JPEG, atau PNG.",
  },
  {
    reason: "document_size_not_valid",
    provoke: claimUpload("application/pdf", 0),
    field: "sizeBytes",
    message: "Ukuran dokumen tidak valid.",
  },
  {
    reason: "document_size_not_valid",
    provoke: readingUpload("application/pdf", 0),
    field: "sizeBytes",
    message: "Ukuran dokumen tidak valid.",
  },
  {
    reason: "document_too_large",
    provoke: claimUpload("application/pdf", 11 * 1024 * 1024),
    field: "sizeBytes",
    message: "Ukuran dokumen melebihi 10 MB.",
  },
  {
    reason: "document_too_large",
    provoke: readingUpload("application/pdf", 11 * 1024 * 1024),
    field: "sizeBytes",
    message: "Ukuran dokumen melebihi 10 MB.",
  },
  {
    reason: "document_not_uploaded",
    provoke: claimAttach(null),
    field: "fileKey",
    message: "Dokumen belum selesai diunggah.",
  },
  {
    reason: "document_not_uploaded",
    provoke: () => {
      state.storedObject = null;
      return readReadingDocumentText("reading/key.pdf", "staff-1");
    },
    field: "documentKey",
    message: "Dokumen belum selesai diunggah.",
  },
  {
    reason: "document_upload_expired",
    provoke: claimAttach(storedFile("application/pdf", new Date(0))),
    field: "fileKey",
    message: "Dokumen ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
  },
  {
    reason: "document_already_attached",
    provoke: claimAttach(storedFile("application/pdf"), [CLAIM_KEY]),
    field: "fileKey",
    message: "Dokumen ini sudah dilampirkan.",
  },
  {
    reason: "proof_type_missing",
    provoke: claim({ method: null }),
    field: "method",
    message: "Pilih cara bukti.",
  },
  {
    reason: "claim_action_missing",
    provoke: claim({ claimAction: null }),
    field: "claimAction",
    message: "Pilih tindakan.",
  },
  {
    reason: "claim_target_missing",
    provoke: claim({ targetInstitutionId: "" }),
    field: "targetInstitutionId",
    message: "Pilih institusi tujuan.",
  },
  {
    reason: "email_missing",
    provoke: takedownRequest({ requesterEmail: "" }),
    field: "requesterEmail",
    message: "Email wajib diisi.",
  },
  {
    reason: "email_not_valid",
    provoke: takedownRequest({ requesterEmail: "panitia" }),
    field: "requesterEmail",
    message: "Email tidak valid.",
  },
  {
    reason: "request_reason_missing",
    provoke: takedownRequest({ reason: "" }),
    field: "reason",
    message: "Alasan wajib diisi.",
  },
  {
    reason: "takedown_scope_missing",
    provoke: takedownRequest({ scope: null }),
    field: "scope",
    message: "Pilih apa yang ingin diturunkan.",
  },
  {
    reason: "takedown_reason_missing",
    provoke: () => takedownRepostAsStaff("staff-1", ID, "", databaseAnswering()),
    field: "reason",
    message: "Alasan penurunan wajib diisi.",
  },
  {
    reason: "note_missing",
    provoke: () => readRequiredNote({}),
    field: "note",
    message: "Catatan wajib diisi.",
  },
  {
    reason: "takedown_only_dismiss",
    provoke: () => {
      state.repost = storedRepost({ takenDownAt: new Date(), takenDownKind: "staff" });
      const database = databaseAnswering([{ competitionId: ID }], [{ scope: "own_contact_only" }]);
      const decision = { action: "take_down", note: "Diturunkan" };
      return decideTakedownRequest("staff-1", "request-1", decision, database);
    },
    field: "action",
    message: "Repost ini sudah diturunkan. Permintaan ini hanya bisa ditolak.",
  },
];

const refusalOf = async (provoke: () => unknown) => {
  try {
    await provoke();
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return { code: error.code, message: error.message, details: error.details };
  }
  throw new Error("nothing was refused");
};

beforeEach(() => {
  state.repost = storedRepost();
  state.tx = databaseAnswering();
  state.storedObject = null;
  state.objectHead = new Uint8Array();
  state.isAddressTaken = false;
});

describe("the reason of a refused value", () => {
  it.each(CASES)("$reason on $field", async ({ reason, provoke, field, message, limit, code }) => {
    await expect(refusalOf(provoke)).resolves.toEqual({
      code: code ?? "repost_invalid_value",
      message,
      details: { fields: [field], reason, ...(limit === undefined ? {} : { limit }) },
    });
  });

  it("is provoked for every reason the word file holds", () => {
    const { fixed, named, limited } = REPOST_VALUE_WORDS.id;
    const everyReason = Object.keys({ ...fixed, ...named, ...limited }).sort();
    const provoked = [...new Set(CASES.map(({ reason }) => reason))].sort();

    expect(provoked).toEqual(everyReason);
  });
});

describe("the reason of a removed sign-up link of one branch", () => {
  const holder = (values: Record<string, unknown>) => ({
    id: "holder-1",
    status: "published",
    takenDownAt: new Date(),
    takenDownKind: "staff",
    claimedAt: null,
    ...values,
  });

  // The stored cabang of the repost, which are none, then the rows of the holder of the link, then
  // the open whole-listing requests of that holder.
  it.each<[string, unknown[][], string]>([
    [
      "organizer_request",
      [[holder({ takenDownKind: "organizer_request" })]],
      "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
    ],
    [
      "open_request",
      [[holder({})], [{ id: "request-1" }]],
      "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
    ],
    [
      "claimed",
      [[holder({ claimedAt: new Date() })], []],
      "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    ],
    [
      "staff",
      [[holder({})], []],
      "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
    ],
  ])("is %s beside its field", async (reason, answers, sentence) => {
    const value = parseRepostInput({
      categories: [{ registrationUrl: "https://daftar.example.org/esai" }],
    });
    const database = databaseAnswering([], ...answers) as never;

    await expect(
      refusalOf(() => writeRepostInput(database, storedRepost(), value)),
    ).resolves.toEqual({
      code: "repost_link_removed",
      message: `Cabang 1: ${sentence}`,
      details: { fields: ["categories.0.registrationUrl"], reason },
    });
  });
});
