// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import {
  CompetitionError,
  type PublishValidationCandidate,
} from "@/server/competitions/competition-core";
import {
  findMissingHostedCabangFields,
  readHostedCategories,
  validateHostedPublishChecklist,
} from "@/server/competitions/hosted-cabang-fields";
import { wibClockTimeOf } from "@/server/reposts/repost-wib";

const CATEGORY_NOT_FOUND = "Cabang tidak ditemukan di lomba ini.";
const FEE_STATE_REQUIRED =
  "Cabang berbayar harus menyebut harganya. Pilih Gratis atau isi gelombang biaya.";

const rawCabang = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: "Biologi",
  registrationEnd: { date: "2027-02-15", time: null },
  submissionDeadline: { date: "2027-03-01", time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  resultAnnouncement: { date: "2027-03-10", time: null },
  ...overrides,
});

const paidCabang = (feeWaves: unknown[], overrides: Record<string, unknown> = {}) =>
  rawCabang({ feeState: "stated", feeWaves, ...overrides });

const refusalOf = (raw: unknown) => {
  try {
    readHostedCategories(raw);
  } catch (error) {
    if (!(error instanceof CompetitionError)) throw error;
    return {
      code: error.code,
      status: error.httpStatus,
      message: error.message,
      fields: error.details?.fields,
    };
  }
  throw new Error("Expected the reader to refuse");
};

const invalidValue = (message: string, fields: string[]) => ({
  code: "competition_invalid_value",
  status: 400,
  message,
  fields,
});

describe("readHostedCategories", () => {
  it("stores fee basis and prize amounts NULL on a hosted cabang", () => {
    const [category] = readHostedCategories([
      paidCabang([{ amount: 50_000, endsOn: null }], {
        feeBasis: "per_team",
        prizeTotalAmount: 1_000_000,
        prizeFirstAmount: 500_000,
      }),
    ]);

    expect({
      id: category!.id,
      feeBasis: category!.feeBasis,
      prizeTotalAmount: category!.prizeTotalAmount,
      prizeFirstAmount: category!.prizeFirstAmount,
      feeWaves: category!.feeWaves,
    }).toEqual({
      id: null,
      feeBasis: null,
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      feeWaves: [{ amount: 50_000, endsOn: null }],
    });
  });

  it("refuses fee state not_stated on a hosted cabang", () => {
    expect(refusalOf([rawCabang({ feeState: "not_stated" })])).toEqual(
      invalidValue(FEE_STATE_REQUIRED, ["categories.0.feeState"]),
    );
  });

  it("refuses a wave of Rp0", () => {
    const refusal = refusalOf([
      paidCabang([
        { amount: 0, endsOn: "2027-02-01" },
        { amount: 75_000, endsOn: null },
      ]),
    ]);

    expect(refusal).toEqual(
      invalidValue("Harga setiap gelombang harus lebih dari Rp0.", [
        "categories.0.feeWaves.0.amount",
      ]),
    );
  });

  it("refuses a last wave with an end date", () => {
    const refusal = refusalOf([paidCabang([{ amount: 50_000, endsOn: "2027-02-01" }])]);

    expect(refusal).toEqual(
      invalidValue(
        "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
        ["categories.0.feeWaves.0.endsOn"],
      ),
    );
  });

  it("refuses an earlier wave without an end date", () => {
    const refusal = refusalOf([
      paidCabang([
        { amount: 50_000, endsOn: null },
        { amount: 75_000, endsOn: null },
      ]),
    ]);

    expect(refusal).toEqual(
      invalidValue("Hanya gelombang terakhir yang boleh tanpa tanggal akhir.", [
        "categories.0.feeWaves.0.endsOn",
      ]),
    );
  });

  it("refuses an earlier wave ending on the cabang close date and keeps one ending the day before", () => {
    const wavesEndingOn = (endsOn: string) => [
      { amount: 50_000, endsOn },
      { amount: 75_000, endsOn: null },
    ];

    const refusal = refusalOf([paidCabang(wavesEndingOn("2027-02-15"))]);
    const [kept] = readHostedCategories([paidCabang(wavesEndingOn("2027-02-14"))]);

    expect(refusal).toEqual(
      invalidValue("Tanggal akhir gelombang harus sebelum tanggal penutupan pendaftaran cabang.", [
        "categories.0.feeWaves.0.endsOn",
      ]),
    );
    expect(kept!.feeWaves).toEqual(wavesEndingOn("2027-02-14"));
  });

  it("refuses an empty list and a list of 21", () => {
    expect(refusalOf([])).toEqual(
      invalidValue("Lomba harus punya minimal satu cabang.", ["categories"]),
    );
    expect(refusalOf(Array.from({ length: 21 }, () => rawCabang()))).toEqual(
      invalidValue("Maksimal 20 cabang lomba.", ["categories"]),
    );
  });

  it("keeps the entry's limits per cabang", () => {
    const sixTopics = ["essay", "debate", "olympiad", "business", "law", "finance"];
    const sixWaves = Array.from({ length: 6 }, (_, index) => ({
      amount: 10_000 + index,
      endsOn: index === 5 ? null : `2027-01-0${index + 1}`,
    }));

    expect(refusalOf([rawCabang({ topics: sixTopics })])).toEqual(
      invalidValue("Topik maksimal 5.", ["categories.0.topics"]),
    );
    expect(refusalOf([rawCabang({ description: "x".repeat(501) })])).toEqual(
      invalidValue("Deskripsi cabang maksimal 500 karakter.", ["categories.0.description"]),
    );
    expect(refusalOf([paidCabang(sixWaves)])).toEqual(
      invalidValue("Gelombang biaya maksimal 5.", ["categories.0.feeWaves"]),
    );
  });

  it("reads team sizes by mode", () => {
    const sizesOf = (overrides: Record<string, unknown>) => {
      const [category] = readHostedCategories([rawCabang(overrides)]);
      return { minTeamSize: category!.minTeamSize, maxTeamSize: category!.maxTeamSize };
    };

    expect(sizesOf({ mode: "individual", minTeamSize: 2, maxTeamSize: 3 })).toEqual({
      minTeamSize: null,
      maxTeamSize: null,
    });
    expect(sizesOf({ mode: "both", minTeamSize: 3, maxTeamSize: 4 })).toEqual({
      minTeamSize: 1,
      maxTeamSize: 4,
    });
    expect(refusalOf([rawCabang({ mode: "team", minTeamSize: 1, maxTeamSize: 3 })])).toEqual(
      invalidValue("team mode requires minTeamSize >= 2", ["categories.0.minTeamSize"]),
    );
    expect(refusalOf([rawCabang({ mode: "team", minTeamSize: 4, maxTeamSize: 3 })])).toEqual(
      invalidValue("Anggota tim minimum tidak boleh melebihi anggota tim maksimum.", [
        "categories.0.minTeamSize",
      ]),
    );
  });

  it("reads the minimum and the result date", () => {
    const minimumOf = (value: unknown) => {
      const overrides = value === undefined ? {} : { minimumParticipantEntries: value };
      return readHostedCategories([rawCabang(overrides)])[0]!.minimumParticipantEntries;
    };

    expect({ five: minimumOf(5), zero: minimumOf(0), absent: minimumOf(undefined) }).toEqual({
      five: 5,
      zero: 0,
      absent: null,
    });
    expect(refusalOf([rawCabang({ minimumParticipantEntries: -1 })])).toEqual(
      invalidValue("Minimum peserta harus berupa bilangan bulat yang valid.", [
        "categories.0.minimumParticipantEntries",
      ]),
    );
    const [category] = readHostedCategories([
      rawCabang({ resultAnnouncement: { date: "2027-03-01", time: null } }),
    ]);
    expect(category!.resultAnnouncement).toEqual({ date: "2027-03-01", time: null });
  });

  it("refuses an id that is not a string", () => {
    expect(refusalOf([rawCabang({ id: 42 })])).toEqual(
      invalidValue(CATEGORY_NOT_FOUND, ["categories.0.id"]),
    );
  });

  it("keeps a string id and reads an absent id as null", () => {
    const categories = readHostedCategories([rawCabang({ id: "cabang_1" }), rawCabang()]);

    expect(categories.map((category) => category.id)).toEqual(["cabang_1", null]);
  });

  it("reads the group link trimmed", () => {
    const [category] = readHostedCategories([rawCabang({ groupLink: "  https://t.me/abc  " })]);

    expect(category!.groupLink).toBe("https://t.me/abc");
  });

  it("reads an absent, null, empty or blank group link as null", () => {
    const linkOf = (overrides: Record<string, unknown>) =>
      readHostedCategories([rawCabang(overrides)])[0]!.groupLink;

    expect({
      absent: linkOf({}),
      nulled: linkOf({ groupLink: null }),
      empty: linkOf({ groupLink: "" }),
      blank: linkOf({ groupLink: "   " }),
    }).toEqual({ absent: null, nulled: null, empty: null, blank: null });
  });

  it("reads a link of 2048 characters and refuses 2049 with the 2048 message", () => {
    const linkOfLength = (length: number) => `https://${"a".repeat(length - "https://".length)}`;

    const [category] = readHostedCategories([rawCabang({ groupLink: linkOfLength(2048) })]);

    expect(category!.groupLink).toBe(linkOfLength(2048));
    expect(refusalOf([rawCabang({ groupLink: linkOfLength(2049) })])).toEqual(
      invalidValue("Tautan grup terlalu panjang. Maksimal 2048 karakter.", [
        "categories.0.groupLink",
      ]),
    );
  });

  it("refuses a link that is not http or https and a link with a user name or a password, under the key categories.0.groupLink", () => {
    const refusedLinks = [
      "javascript:alert(1)",
      "ftp://chat.example/g",
      "chat.whatsapp.com/ABC123",
      "https://user:pass@chat.whatsapp.com/ABC123",
    ];

    const refusals = refusedLinks.map((groupLink) => refusalOf([rawCabang({ groupLink })]));

    expect(refusals).toEqual(
      refusedLinks.map(() =>
        invalidValue("Tautan grup harus diawali http:// atau https://.", [
          "categories.0.groupLink",
        ]),
      ),
    );
  });

  it("refuses a group link that is not text with the text message", () => {
    expect(refusalOf([rawCabang({ groupLink: 5 })])).toEqual(
      invalidValue("Tautan grup harus berupa teks.", ["categories.0.groupLink"]),
    );
  });
});

describe("findMissingHostedCabangFields", () => {
  const missingOf = (overrides: Record<string, unknown>) =>
    findMissingHostedCabangFields(readHostedCategories([overrides])).map((item) => item.field);

  it("names every completeness field a cabang lacks", () => {
    const failures = findMissingHostedCabangFields(readHostedCategories([{}]));

    expect(failures).toEqual(
      [
        "title",
        "registrationEnd",
        "submissionDeadline",
        "audience",
        "mode",
        "feeState",
        "topics",
        "resultAnnouncement",
      ].map((key) => ({
        field: `categories.0.${key}`,
        code: "missing",
        message: `categories.0.${key} is required to publish`,
      })),
    );
  });

  it("asks a team cabang for both sizes and a mixed cabang for its maximum", () => {
    const withoutOwn = { title: "Biologi", topics: ["essay"] };

    expect(missingOf({ ...withoutOwn, mode: "team" })).toEqual(
      expect.arrayContaining(["categories.0.minTeamSize", "categories.0.maxTeamSize"]),
    );
    const mixed = missingOf({ ...withoutOwn, mode: "both" });
    expect(mixed).toContain("categories.0.maxTeamSize");
    expect(mixed).not.toContain("categories.0.minTeamSize");
  });

  it("asks a stated cabang for its waves", () => {
    // The reader refuses a stated cabang without waves, so only a stored one can lack them.
    const [complete] = readHostedCategories([rawCabang()]);
    const failures = findMissingHostedCabangFields([
      { ...complete!, feeState: "stated", feeWaves: [] },
    ]);

    expect(failures.map((item) => item.field)).toEqual(["categories.0.feeWaves"]);
  });

  it("reports a complete cabang as complete and an empty list as one failure on categories", () => {
    expect(findMissingHostedCabangFields(readHostedCategories([rawCabang()]))).toEqual([]);
    expect(findMissingHostedCabangFields([])).toEqual([
      {
        field: "categories",
        code: "missing",
        message: "at least one category is required to publish",
      },
    ]);
  });

  it("reports a list over 20 as one failure on categories", () => {
    const [complete] = readHostedCategories([rawCabang()]);

    expect(findMissingHostedCabangFields(Array.from({ length: 21 }, () => complete!))).toEqual([
      { field: "categories", code: "missing", message: "at most 20 categories are allowed" },
    ]);
  });
});

describe("validateHostedPublishChecklist", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const runAt = Date.now();
  const wholeMinute = (offsetDays: number): Date =>
    new Date(Math.floor((runAt + offsetDays * DAY_MS) / 60_000) * 60_000);

  // Registration start, close, event start, event end and result date, in that order, each in the
  // future of the run.
  const candidateDates = () => ({
    registrationStartAt: wholeMinute(1),
    registrationEndAt: wholeMinute(20),
    eventStartAt: wholeMinute(30),
    eventEndAt: wholeMinute(40),
    resultAnnouncementAt: wholeMinute(45),
  });

  const candidateOf = (overrides: Record<string, unknown> = {}): PublishValidationCandidate => ({
    title: "Lomba Sains",
    description: "Deskripsi lomba",
    location: "online",
    locationCity: null,
    minimumParticipantEntries: null,
    ...candidateDates(),
    ...overrides,
  });

  const dateOf = (instant: Date) => ({
    date: formatWibDateStamp(instant),
    time: wibClockTimeOf(instant),
  });

  const cabangInside = (overrides: Record<string, unknown> = {}) =>
    rawCabang({
      registrationEnd: dateOf(wholeMinute(25)),
      submissionDeadline: dateOf(wholeMinute(35)),
      resultAnnouncement: dateOf(wholeMinute(45)),
      ...overrides,
    });

  const checklistOf = (
    candidate: PublishValidationCandidate,
    ...rawCategories: Record<string, unknown>[]
  ) =>
    validateHostedPublishChecklist(candidate, readHostedCategories(rawCategories), new Date(runAt));

  it("judges a cabang close against the now it is given and not against the clock", () => {
    const candidate = candidateOf();
    const categories = readHostedCategories([cabangInside()]);
    const closeFailure = {
      field: "categories.0.registrationEnd",
      code: "not_in_future",
      message: "registrationEndAt must be in the future at publish time",
    };

    const afterTheClose = validateHostedPublishChecklist(candidate, categories, wholeMinute(26));
    const beforeTheClose = validateHostedPublishChecklist(candidate, categories, wholeMinute(24));

    expect(afterTheClose.failures).toContainEqual(closeFailure);
    expect(beforeTheClose.failures).not.toContainEqual(closeFailure);
  });

  it("adds no failure for a complete cabang list", () => {
    const result = checklistOf(candidateOf(), cabangInside());

    expect(result).toEqual({ passed: true, failures: [] });
  });

  it("names the missing fields of every cabang after the competition's own", () => {
    const result = checklistOf(
      candidateOf({ location: null }),
      cabangInside(),
      cabangInside({ title: "Fisika", audience: [], topics: [] }),
    );

    expect(result.failures).toEqual([
      { field: "location", code: "missing", message: "location is required to publish" },
      {
        field: "categories.1.audience",
        code: "missing",
        message: "categories.1.audience is required to publish",
      },
      {
        field: "categories.1.topics",
        code: "missing",
        message: "categories.1.topics is required to publish",
      },
    ]);
  });

  it("checks each cabang close against the competition's dates", () => {
    const result = checklistOf(
      candidateOf(),
      cabangInside({ registrationEnd: { date: formatWibDateStamp(wholeMinute(31)), time: null } }),
    );

    expect(result.failures).toEqual([
      {
        field: "categories.0.eventStartAt",
        code: "out_of_order",
        message: "Acara harus dimulai setelah pendaftaran berakhir.",
      },
    ]);
  });

  it("refuses a cabang close that has passed", () => {
    const result = checklistOf(
      candidateOf({ registrationStartAt: wholeMinute(-10) }),
      cabangInside({ registrationEnd: { date: formatWibDateStamp(wholeMinute(-1)), time: null } }),
    );

    expect(result.failures).toContainEqual({
      field: "categories.0.registrationEnd",
      code: "not_in_future",
      message: "registrationEndAt must be in the future at publish time",
    });
  });

  it("refuses a submission deadline outside the event window", () => {
    const candidate = candidateOf();
    const outsideWindow = [
      {
        field: "categories.0.submissionDeadline",
        code: "out_of_order",
        message:
          "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.",
      },
    ];

    const atEventStart = checklistOf(
      candidate,
      cabangInside({ submissionDeadline: dateOf(candidate.eventStartAt!) }),
    );
    const dayAfterEventEnd = checklistOf(
      candidate,
      cabangInside({ submissionDeadline: dateOf(wholeMinute(41)) }),
    );
    const atEventEnd = checklistOf(
      candidate,
      cabangInside({ submissionDeadline: dateOf(candidate.eventEndAt!) }),
    );

    expect(atEventStart.failures).toEqual(outsideWindow);
    expect(dayAfterEventEnd.failures).toEqual(outsideWindow);
    expect(atEventEnd.passed).toBe(true);
  });
});

describe("the group links of a hosted cabang", () => {
  const LIST_KEY = ["categories.0.groupLinks"];
  const urlKeyOf = (link: number) => [`categories.0.groupLinks.${link}.url`];
  const descriptionKeyOf = (link: number) => [`categories.0.groupLinks.${link}.description`];

  const linksOf = (groupLinks: unknown) =>
    readHostedCategories([rawCabang({ groupLinks })])[0]!.groupLinks;
  const refusalOfLinks = (groupLinks: unknown) => refusalOf([rawCabang({ groupLinks })]);
  const oneLink = (link: Record<string, unknown>) => [link];
  const addressOfLength = (length: number): string => `https://${"a".repeat(length - 8)}`;

  it("reads no list as null and an empty list as an empty list", () => {
    expect(readHostedCategories([rawCabang()])[0]!.groupLinks).toBeNull();
    expect(linksOf([])).toEqual([]);
  });

  it("reads each link trimmed, a blank description as null, in the order sent", () => {
    const links = linksOf([
      { url: "  https://chat.whatsapp.com/A  ", description: "  Grup WhatsApp  " },
      { url: "https://t.me/B", description: "   " },
      { url: "https://t.me/C" },
    ]);

    expect(links).toEqual([
      { url: "https://chat.whatsapp.com/A", description: "Grup WhatsApp" },
      { url: "https://t.me/B", description: null },
      { url: "https://t.me/C", description: null },
    ]);
  });

  it("refuses a sixth link under categories.0.groupLinks", () => {
    const addresses = ["A", "B", "C", "D", "E", "F"].map((name) => ({
      url: `https://t.me/${name}`,
    }));

    expect(linksOf(addresses.slice(0, 5))).toHaveLength(5);
    expect(refusalOfLinks(addresses)).toEqual(
      invalidValue("Maksimal 5 tautan grup per cabang.", LIST_KEY),
    );
  });

  it("refuses a list that is not an array", () => {
    const message = "Tautan grup harus berupa daftar.";

    expect(refusalOfLinks("https://t.me/A")).toEqual(invalidValue(message, LIST_KEY));
    expect(refusalOfLinks(null)).toEqual(invalidValue(message, LIST_KEY));
  });

  it("refuses an item with no address under its url key", () => {
    const missing = "Isi alamat tautan grup.";

    expect(
      refusalOfLinks([{ url: "https://t.me/A" }, { description: "Grup tanpa alamat" }]),
    ).toEqual(invalidValue(missing, urlKeyOf(1)));
    expect(refusalOfLinks([{ url: "   ", description: null }])).toEqual(
      invalidValue(missing, urlKeyOf(0)),
    );
    expect(refusalOfLinks(["https://t.me/A"])).toEqual(
      invalidValue("Tautan grup tidak valid.", urlKeyOf(0)),
    );
  });

  it("refuses an address that is not http or https, holds a user name or a password, holds whitespace or a control character inside it, or is not text", () => {
    const refused = [
      "javascript:alert(1)",
      "ftp://chat.example/g",
      "chat.whatsapp.com/ABC123",
      "https://user:pass@chat.whatsapp.com/ABC123",
      "https://chat.whatsapp.com/AB C",
      "https://chat.whatsapp.com/AB\u0007C",
    ];

    for (const url of refused) {
      expect(refusalOfLinks(oneLink({ url }))).toEqual(
        invalidValue("Tautan grup harus diawali http:// atau https://.", urlKeyOf(0)),
      );
    }
    expect(refusalOfLinks(oneLink({ url: 5 }))).toEqual(
      invalidValue("Tautan grup harus berupa teks.", urlKeyOf(0)),
    );
  });

  it("refuses an http or https address written without its two slashes", () => {
    const refused = [
      "https:chat.whatsapp.com/x",
      "https:\\\\chat.whatsapp.com/x",
      "https:/chat.whatsapp.com/x",
    ];

    for (const url of refused) {
      expect(refusalOfLinks(oneLink({ url }))).toEqual(
        invalidValue("Tautan grup harus diawali http:// atau https://.", urlKeyOf(0)),
      );
    }
    expect(linksOf(oneLink({ url: "HTTP://t.me/Grup" }))).toEqual([
      { url: "HTTP://t.me/Grup", description: null },
    ]);
  });

  it("refuses a direction mark in an address or a description", () => {
    const directionMarks = [
      "\u200E",
      "\u200F",
      "\u202A",
      "\u202B",
      "\u202C",
      "\u202D",
      "\u202E",
      "\u2066",
      "\u2067",
      "\u2068",
      "\u2069",
    ];

    for (const mark of directionMarks) {
      expect(refusalOfLinks(oneLink({ url: `https://chat.whatsapp.com/A${mark}B` }))).toEqual(
        invalidValue(
          "Tautan grup memuat karakter tersembunyi. Ketik ulang tautannya.",
          urlKeyOf(0),
        ),
      );
      expect(
        refusalOfLinks(oneLink({ url: "https://t.me/A", description: `Grup${mark}WhatsApp` })),
      ).toEqual(
        invalidValue(
          "Keterangan tautan grup memuat karakter tersembunyi. Ketik ulang keterangannya.",
          descriptionKeyOf(0),
        ),
      );
    }

    const joinedEmoji = "Keluarga \u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(linksOf(oneLink({ url: "https://t.me/A", description: joinedEmoji }))).toEqual([
      { url: "https://t.me/A", description: joinedEmoji },
    ]);
  });

  it("keeps an address of 2048 characters and refuses one of 2049", () => {
    const longest = addressOfLength(2048);

    expect(linksOf(oneLink({ url: longest }))).toEqual([{ url: longest, description: null }]);
    expect(refusalOfLinks(oneLink({ url: addressOfLength(2049) }))).toEqual(
      invalidValue("Tautan grup terlalu panjang. Maksimal 2048 karakter.", urlKeyOf(0)),
    );
  });

  it("refuses a description over 80 characters, one with a line break or a control character, and one that is not text", () => {
    const url = "https://t.me/A";
    const eighty = "a".repeat(80);

    expect(linksOf(oneLink({ url, description: eighty }))).toEqual([{ url, description: eighty }]);
    expect(refusalOfLinks(oneLink({ url, description: "a".repeat(81) }))).toEqual(
      invalidValue(
        "Keterangan tautan grup terlalu panjang. Maksimal 80 karakter.",
        descriptionKeyOf(0),
      ),
    );
    for (const description of ["Grup\nWhatsApp", "Grup\tWhatsApp", "Grup\u2028WhatsApp"]) {
      expect(refusalOfLinks(oneLink({ url, description }))).toEqual(
        invalidValue("Keterangan tautan grup harus satu baris.", descriptionKeyOf(0)),
      );
    }
    expect(refusalOfLinks(oneLink({ url, description: 5 }))).toEqual(
      invalidValue("Keterangan tautan grup harus berupa teks.", descriptionKeyOf(0)),
    );
  });

  it("counts a description as the editor counter counts", () => {
    const url = "https://t.me/A";
    const eightyUnits = "😀".repeat(40);

    expect(linksOf(oneLink({ url, description: eightyUnits }))).toEqual([
      { url, description: eightyUnits },
    ]);
    expect(refusalOfLinks(oneLink({ url, description: "😀".repeat(41) }))).toEqual(
      invalidValue(
        "Keterangan tautan grup terlalu panjang. Maksimal 80 karakter.",
        descriptionKeyOf(0),
      ),
    );
  });

  it("refuses an address repeated within the cabang under the later item", () => {
    const refusal = refusalOfLinks([
      { url: "https://t.me/A" },
      { url: "https://t.me/B" },
      { url: " https://t.me/A ", description: "Lagi" },
    ]);
    const sameAddressInTwoCabang = readHostedCategories([
      rawCabang({ groupLinks: [{ url: "https://t.me/A" }] }),
      rawCabang({ groupLinks: [{ url: "https://t.me/A" }] }),
    ]);

    expect(refusal).toEqual(invalidValue("Tautan grup ini sudah ada di cabang ini.", urlKeyOf(2)));
    expect(sameAddressInTwoCabang.map((cabang) => cabang.groupLinks)).toEqual([
      [{ url: "https://t.me/A", description: null }],
      [{ url: "https://t.me/A", description: null }],
    ]);
  });
});
