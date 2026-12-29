// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatRupiah } from "@/lib/finance/payment-display";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import {
  readCategories,
  readCategory,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { parseRepostInput, type RepostRow } from "@/server/reposts/repost-fields";

type Body = Record<string, unknown>;

const OWN_KEYS = [
  "registrationUrl",
  "guidebookUrl",
  "guidebookFileId",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "location",
  "locationCity",
  "prizes",
];

const cabangOf = (body: Body): RepostCabangInput => {
  const [cabang] = parseRepostInput({ categories: [body] }).categories ?? [];
  if (!cabang) throw new Error("No cabang was parsed");
  return cabang;
};

const refusalOf = (body: Body): { message: string; fields: string[] | undefined } | null => {
  try {
    cabangOf(body);
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return { message: error.message, fields: error.details?.fields };
  }
  return null;
};

const prizeRow = (overrides: Body = {}): Body => ({
  title: "Juara 1",
  description: "Uang pembinaan",
  ...overrides,
});

const repostRow = (overrides: Partial<RepostRow> = {}): RepostRow =>
  ({
    status: "published",
    cabangFieldsMovedAt: null,
    registrationUrl: null,
    guidebookUrl: null,
    registrationStartAt: null,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    awardingAt: null,
    location: null,
    locationCity: null,
    description: "",
    ...overrides,
  }) as RepostRow;

const teamSizesOf = (body: Body) => {
  const [cabang] = readCategories([{ title: "Kimia", ...body }]);
  return { minTeamSize: cabang?.minTeamSize, maxTeamSize: cabang?.maxTeamSize };
};

describe("the team sizes of a repost cabang", () => {
  it("Individu/Tim has the smallest team size 1", () => {
    expect(teamSizesOf({ mode: "both" })).toEqual({ minTeamSize: 1, maxTeamSize: null });
  });

  it("a typed smallest size gives way to 1", () => {
    const below = teamSizesOf({ mode: "both", minTeamSize: 2, maxTeamSize: 3 });
    const above = teamSizesOf({ mode: "both", minTeamSize: 4, maxTeamSize: 3 });

    expect(below).toEqual({ minTeamSize: 1, maxTeamSize: 3 });
    expect(above).toEqual({ minTeamSize: 1, maxTeamSize: 3 });
  });

  it("Tim alone keeps its sizes", () => {
    expect(teamSizesOf({ mode: "team" })).toEqual({ minTeamSize: null, maxTeamSize: null });
  });
});

describe("repost cabang fields", () => {
  it("a cabang reads each own value it leaves out as empty", () => {
    const cabang = cabangOf({ title: "Kimia" });

    expect(cabang).toMatchObject({
      registrationUrl: null,
      guidebookUrl: null,
      guidebookFileId: null,
      registrationStartDate: null,
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: null,
      location: null,
      locationCity: null,
      prizes: [],
    });
  });

  it("a cabang with one new key reads all ten", () => {
    const cabang = cabangOf({ location: "online", locationCity: "Bandung" });

    expect(OWN_KEYS.filter((key) => key in cabang)).toEqual(OWN_KEYS);
    expect(cabang).toMatchObject({
      location: "online",
      locationCity: null,
      prizes: [],
      registrationUrl: null,
      guidebookUrl: null,
      guidebookFileId: null,
      registrationStartDate: null,
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: null,
    });
  });

  it("a prize list holds ten rows and no more", () => {
    const tenRows = Array.from({ length: 10 }, () => prizeRow());

    expect(cabangOf({ prizes: tenRows }).prizes).toHaveLength(10);
    expect(refusalOf({ prizes: [...tenRows, prizeRow()] })).toEqual({
      message: "Hadiah maksimal 10 baris.",
      fields: ["categories.0.prizes"],
    });
  });

  it("a prize text holds 300 characters", () => {
    const longest = "a".repeat(300);
    const tooLong = "a".repeat(301);

    expect(cabangOf({ prizes: [{ title: longest, description: longest }] }).prizes).toEqual([
      { title: longest, description: longest },
    ]);
    expect(refusalOf({ prizes: [prizeRow({ title: tooLong })] })).toEqual({
      message: "Nama terlalu panjang. Maksimal 300 karakter.",
      fields: ["categories.0.prizes.0.title"],
    });
    expect(refusalOf({ prizes: [prizeRow({ description: tooLong })] })).toEqual({
      message: "Hadiah terlalu panjang. Maksimal 300 karakter.",
      fields: ["categories.0.prizes.0.description"],
    });
    expect(refusalOf({ prizes: [prizeRow({ title: "  " })] })).toEqual({
      message: "Isi nama hadiah.",
      fields: ["categories.0.prizes.0.title"],
    });
    expect(refusalOf({ prizes: [prizeRow({ description: "  " })] })).toEqual({
      message: "Isi keterangan hadiah.",
      fields: ["categories.0.prizes.0.description"],
    });
  });

  it("a prize row holds no link and no phone number", () => {
    const contacts = [
      "https://a.co/x",
      "www.lomba.id",
      "daftar di lomba.com",
      "info@kampus.example",
      "081234567890",
      "+62 812-3456-7890",
      "0812.3456.7890",
    ];
    const plainTexts = [
      "Rp 1.000.000",
      "Rp 62.800.000.000",
      "Rp10.800.000.000",
      "e-sertifikat",
      "08.00-12.00 WIB",
      "Beasiswa S.Kom. di Univ.",
    ];
    const message = "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.";

    for (const contact of contacts) {
      expect(refusalOf({ prizes: [prizeRow({ title: contact })] }), contact).toEqual({
        message,
        fields: ["categories.0.prizes.0.title"],
      });
      expect(refusalOf({ prizes: [prizeRow({ description: contact })] }), contact).toEqual({
        message,
        fields: ["categories.0.prizes.0.description"],
      });
    }
    for (const text of plainTexts) {
      expect(refusalOf({ prizes: [{ title: text, description: text }] }), text).toBeNull();
    }
  });

  it("a repost cabang description holds 2000 characters", () => {
    const longest = "a".repeat(2000);

    expect(cabangOf({ description: longest }).description).toBe(longest);
    expect(refusalOf({ description: `${longest}a` })?.fields).toEqual(["categories.0.description"]);
    expect(() => readCategory({ description: "a".repeat(501) }, 0)).toThrow(RepostError);
  });

  it("the dates of one cabang are in order", () => {
    const backwards = { eventStartDate: "2027-03-10", eventEndDate: "2027-03-09" };
    const closeAfterStart = {
      registrationEnd: { date: "2027-03-20", time: null },
      eventStartDate: "2027-03-10",
    };

    expect(refusalOf(backwards)?.fields).toEqual(["categories.0.eventEndDate"]);
    expect(refusalOf(closeAfterStart)).toBeNull();
  });

  it("a cabang may announce its results on the last day of its event", () => {
    const eventDates = { eventStartDate: "2027-03-08", eventEndDate: "2027-03-10" };

    expect(refusalOf({ ...eventDates, resultAnnouncementDate: "2027-03-10" })).toBeNull();
    expect(refusalOf({ ...eventDates, resultAnnouncementDate: "2027-03-09" })?.fields).toEqual([
      "categories.0.resultAnnouncementDate",
    ]);
  });

  it("the view gives every cabang the values of the repost row", () => {
    const repost = repostRow({
      registrationUrl: "https://lomba.example/daftar",
      guidebookUrl: "https://lomba.example/panduan",
      registrationStartAt: new Date("2027-01-05T00:00:00+07:00"),
      eventStartAt: new Date("2027-02-01T00:00:00+07:00"),
      eventEndAt: new Date("2027-02-02T23:59:00+07:00"),
      awardingAt: new Date("2027-02-10T00:00:00+07:00"),
      location: "offline",
      locationCity: "Bandung",
      description: "Deskripsi umum lomba",
    });
    const described = {
      ...cabangOf({ title: "Fisika", description: "Deskripsi Fisika" }),
      prizeFirstAmount: 1_000_000,
      prizeTotalAmount: 3_000_000,
    };
    const undescribed = cabangOf({ title: "Kimia" });

    const viewed = viewRepostCabang(repost, [described, undescribed]);

    const rowValues = {
      registrationUrl: "https://lomba.example/daftar",
      guidebookUrl: "https://lomba.example/panduan",
      guidebookFileId: null,
      registrationStartDate: "2027-01-05",
      eventStartDate: "2027-02-01",
      eventEndDate: "2027-02-02",
      resultAnnouncementDate: "2027-02-10",
      location: "offline",
      locationCity: "Bandung",
    };
    expect(viewed[0]).toMatchObject(rowValues);
    expect(viewed[1]).toMatchObject(rowValues);
    expect(viewed[0]?.prizes).toEqual([
      { title: "Juara 1", description: formatRupiah(1_000_000, "IDR") },
      { title: "Total hadiah", description: formatRupiah(3_000_000, "IDR") },
    ]);
    expect(viewed[1]?.prizes).toEqual([]);
    expect(viewed.map((cabang) => cabang.description)).toEqual([
      "Deskripsi Fisika",
      "Deskripsi umum lomba",
    ]);
  });

  it("the view drops a city that has no offline or hybrid place", () => {
    const unmoved = repostRow({ location: "online", locationCity: "Bandung" });
    const moved = repostRow({ cabangFieldsMovedAt: new Date() });
    const withStrayCity: RepostCabangInput = {
      ...cabangOf({ title: "Fisika" }),
      location: "online",
      locationCity: "Bandung",
    };

    const [fromRow] = viewRepostCabang(unmoved, [cabangOf({ title: "Fisika" })]);
    const [fromCabang] = viewRepostCabang(moved, [withStrayCity]);

    expect(fromRow).toMatchObject({ location: "online", locationCity: null });
    expect(fromCabang).toMatchObject({ location: "online", locationCity: null });
  });

  it("the view gives a draft with no cabang one cabang when the repost holds a value", () => {
    const guidebookUrl = "https://lomba.example/panduan";
    const draftWithValue = repostRow({ status: "draft", guidebookUrl });
    const emptyDraft = repostRow({ status: "draft" });
    const published = repostRow({ status: "published", guidebookUrl });

    expect(viewRepostCabang(draftWithValue, [])).toMatchObject([
      { title: "", guidebookUrl, audienceNotStated: false, topicsNotStated: false },
    ]);
    expect(viewRepostCabang(emptyDraft, [])).toEqual([]);
    expect(viewRepostCabang(published, [])).toEqual([]);
  });
});
