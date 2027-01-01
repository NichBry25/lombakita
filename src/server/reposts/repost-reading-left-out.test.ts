// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { withCabangDescriptionsCut } from "@/server/instagram-worker/instagram-cabang-description";
import type * as CategoryFields from "@/server/reposts/repost-category-fields";
import {
  notFilledInOf,
  readingLeftOutOf,
  type LeftOutEntry,
} from "@/server/reposts/repost-reading-left-out";

const REFUSED_TITLE = "Ditolak";

// No answer of the model's shape is known to be refused as a whole, so one title is refused here
// by a refusal that names no field of the cabang.
vi.mock("@/server/reposts/repost-category-fields", async (importOriginal) => {
  const actual = await importOriginal<typeof CategoryFields>();
  const { invalidRepostValue } = await import("@/server/reposts/repost-error");
  const readCategories = (raw: unknown) => {
    const [first] = raw as Array<{ title?: string }>;
    if (first?.title === REFUSED_TITLE) throw invalidRepostValue("categories", "Ditolak.");
    return actual.readCategories(raw);
  };
  return { ...actual, readCategories };
});

// 2026-12 in WIB.
const TODAY = { year: 2026, month: 12 };

const parts = (day: number, month: number, year: number) => ({ day, month, year });

const NO_DATE = parts(0, 0, 0);

type Overrides = Record<string, unknown>;

const cabang = (overrides: Overrides = {}) => ({
  competition_title: "Poster",
  registration_link: "",
  registration_ways: "",
  registration_instructions: "",
  contacts: [],
  location_type: "",
  city: "",
  registration_open: NO_DATE,
  registration_close: NO_DATE,
  registration_close_time: "",
  event_start: NO_DATE,
  event_end: NO_DATE,
  submission_deadline: NO_DATE,
  result_date: NO_DATE,
  audience: [],
  mode: "",
  team_min: 0,
  team_max: 0,
  fee_state: "not_stated",
  fee_waves: [],
  fee_basis: "",
  prizes: [],
  topics: [],
  description: "",
  ...overrides,
});

const answerOf = (cabangList: Overrides[], overrides: Overrides = {}) => ({
  competition_name: "Olimpiade Sains Contoh",
  organizer_name: "Himpunan Uji",
  source_account: "",
  organizer_instagram_handle: "",
  organizer_website: "",
  cabang: cabangList,
  awarding_date: NO_DATE,
  guidebooks: [],
  reading_checks: [],
  ...overrides,
});

const leftOutOf = (cabangList: Overrides[], overrides: Overrides = {}): LeftOutEntry[] => {
  const answer = withCabangDescriptionsCut(answerOf(cabangList, overrides));
  return readingLeftOutOf(answer, TODAY);
};

const textsOfKind = (entries: LeftOutEntry[], kind: LeftOutEntry["kind"]): string[] =>
  entries.filter((entry) => entry.kind === kind).map((entry) => entry.text);

const feeOf = (...amounts: number[]) => ({
  fee_state: "stated",
  fee_basis: "per_person",
  fee_waves: amounts.map((amount) => ({ amount_idr: amount, until: NO_DATE })),
});

it("an event day refuses no result date, so nothing is named", () => {
  const dates = { event_end: parts(20, 1, 2027), result_date: parts(10, 1, 2027) };

  const entries = leftOutOf([cabang(dates)]);

  expect(entries).toEqual([]);
});

it("two prices without dates are named", () => {
  const entries = leftOutOf([cabang(feeOf(69_000, 79_000))]);

  const priced = entries.find((entry) => entry.text.includes("Rp 69.000"));
  expect(priced?.text).toContain("Rp 79.000");
});

it("a full answer that passes leaves nothing out", () => {
  const full = cabang({
    registration_link: "https://lomba.example/daftar",
    registration_ways: "printed_link",
    registration_instructions: "Isi formulir pendaftaran.",
    contacts: [{ name: "Panitia Uji", phone: "0812-3456-7890", role: "Ketua" }],
    location_type: "hybrid",
    city: "Bandung",
    registration_open: parts(1, 12, 2026),
    registration_close: parts(20, 12, 2026),
    registration_close_time: "23:00",
    submission_deadline: parts(22, 12, 2026),
    event_start: parts(5, 1, 2027),
    event_end: parts(10, 1, 2027),
    result_date: parts(12, 1, 2027),
    audience: ["mahasiswa"],
    mode: "team",
    team_min: 2,
    team_max: 3,
    fee_state: "stated",
    fee_basis: "per_team",
    fee_waves: [
      { amount_idr: 50_000, until: parts(10, 12, 2026) },
      { amount_idr: 75_000, until: NO_DATE },
    ],
    prizes: [{ title: "Juara 1", text: "Rp 1.000.000 dan sertifikat" }],
    topics: ["poster"],
    description: "Lomba poster untuk mahasiswa.",
  });

  const entries = leftOutOf([full], {
    source_account: "@himpunanuji",
    guidebooks: ["Panduan | https://lomba.example/panduan"],
  });

  expect(entries).toEqual([]);
});

describe("what the site has a rule for is not named", () => {
  it.each([
    [
      "the end date of the last price row when it is the close",
      {
        registration_close: parts(5, 12, 2026),
        fee_state: "stated",
        fee_waves: [{ amount_idr: 50_000, until: parts(5, 12, 2026) }],
      },
    ],
    [
      "a first event day equal to the opening day",
      { registration_open: parts(1, 12, 2026), event_start: parts(1, 12, 2026) },
    ],
    [
      "an opening date moved one year back",
      { registration_open: parts(5, 1, 0), registration_close: parts(20, 12, 0) },
    ],
    [
      "a first event day equal to the opening day before that move",
      {
        registration_open: parts(5, 1, 0),
        registration_close: parts(20, 12, 0),
        event_start: parts(5, 1, 0),
      },
    ],
    ["price rows whose amounts are all 0", feeOf(0, 0)],
    ["the smallest team size of Individu/Tim", { mode: "both", team_min: 3, team_max: 5 }],
    ["team sizes of Individu", { mode: "individual", team_min: 1, team_max: 1 }],
  ])("%s", (_, overrides) => {
    expect(leftOutOf([cabang(overrides)])).toEqual([]);
  });
});

it("a cut description keeps its rest", () => {
  const sentences = Array.from(
    { length: 60 },
    (_, index) => `Kalimat nomor ${String(index).padStart(2, "0")} tentang lomba poster ini.`,
  );
  const description = sentences.join(" ").padEnd(2400, " x");
  const answer = withCabangDescriptionsCut(answerOf([cabang({ description })])) as {
    cabang: Array<{ description: string }>;
  };

  const [rest = ""] = textsOfKind(readingLeftOutOf(answer, TODAY), "text_rest");

  const kept = answer.cabang[0]?.description ?? "";
  const together = `${kept} ${rest}`;
  expect(rest.startsWith("Deskripsi cabang: ")).toBe(true);
  for (const sentence of sentences) expect(together.split(sentence)).toHaveLength(2);
});

it("a prize text the cleaning changed is named whole", () => {
  const changed = "Voucher belajar di ruangguru.com senilai 500.000";
  const prizeOf = (text: string) => leftOutOf([cabang({ prizes: [{ title: "Juara 1", text }] })]);

  const entries = prizeOf(changed);

  expect(entries).toEqual([
    { kind: "prize_changed", text: `Juara 1: ${changed}`, cabangPosition: 0 },
  ]);
  expect(prizeOf("Uang tunai Rp 5.000.000 dan sertifikat")).toEqual([]);
});

it("a merged cabang names what differed", () => {
  const entries = leftOutOf([
    cabang({ result_date: parts(10, 1, 2027) }),
    cabang({ result_date: parts(12, 1, 2027) }),
  ]);

  const [merged = "", ...others] = textsOfKind(entries, "merged_cabang");
  expect(others).toEqual([]);
  expect(merged).toContain("Poster");
  expect(merged).toContain("12 Januari 2027");
});

it("a date that is no calendar date is named", () => {
  const entries = leftOutOf([cabang({ registration_close: parts(31, 11, 0) })]);

  const [text = ""] = textsOfKind(entries, "no_real_date");
  expect(text).toContain("31/11");
});

it("a refused cabang and a twenty-first prize are named", () => {
  const prizes = Array.from({ length: 21 }, (_, index) => ({
    title: `Juara ${index + 1}`,
    text: "Sertifikat",
  }));
  const refused = cabang({ competition_title: REFUSED_TITLE });

  const entries = leftOutOf([cabang({ prizes }), refused]);

  expect(textsOfKind(entries, "prize_left_out")).toEqual(["Juara 21: Sertifikat"]);
  expect(textsOfKind(entries, "refused_cabang")).toEqual([REFUSED_TITLE]);
});

it("a refused city is named Tempat, as the form names the field", () => {
  const refusedCity = cabang({ location_type: "offline", city: "Aula, 0812 3456 7890" });

  const entries = leftOutOf([refusedCity]);

  const [text] = textsOfKind(entries, "refused_field");
  expect(text).toMatch(/^Tempat: /);
});

describe("what the form is told it could not fill in", () => {
  const toldOf = (cabangList: Overrides[]) => {
    const titles = cabangList.map(({ competition_title }) => ({ title: competition_title }));
    return notFilledInOf(leftOutOf(cabangList), titles as never);
  };
  const onlinePlace = (title: string) =>
    cabang({ competition_title: title, location_type: "online", city: "Jakarta" });

  it("names no cabang for the place of the only cabang", () => {
    expect(toldOf([onlinePlace("Poster")])).toEqual([
      { field: "locationCity", value: "Jakarta", cabangTitle: null },
    ]);
  });

  it("names the cabang when the proposal has more than one", () => {
    const esai = cabang({ competition_title: "Esai" });

    expect(toldOf([onlinePlace("Poster"), esai])).toEqual([
      { field: "locationCity", value: "Jakarta", cabangTitle: "Poster" },
    ]);
  });

  it("holds no entry of another kind", () => {
    const manyTeams = cabang({ mode: "individual", team_min: 3, team_max: 5 });

    expect(toldOf([manyTeams])).toEqual([]);
  });
});

it("a cabang beyond the limit is named", () => {
  const many = Array.from({ length: 21 }, (_, index) =>
    cabang({ competition_title: `Cabang lomba ${index + 1}` }),
  );

  expect(textsOfKind(leftOutOf(many), "cabang_over_limit")).toEqual(["Cabang lomba 21"]);
});

it("a website the save refuses is named, and one that is only not proposed is not", () => {
  const refused = leftOutOf([cabang()], { organizer_website: "bukan tautan" });
  const notProposed = leftOutOf([cabang()], { organizer_website: "linktr.ee/himadkv" });

  expect(textsOfKind(refused, "refused_lomba_field")).toEqual([
    "Situs penyelenggara: bukan tautan",
  ]);
  expect(textsOfKind(notProposed, "refused_lomba_field")).toEqual([
    "Situs penyelenggara: linktr.ee/himadkv",
  ]);
});

it("a website that is no web address is told", () => {
  const leftOut = leftOutOf([cabang()], { organizer_website: "TBA" });

  expect(textsOfKind(leftOut, "refused_lomba_field")).toEqual(["Situs penyelenggara: TBA"]);
});

it("a refused name, a lost contact and a refused guidebook are named", () => {
  const organiser = "H".repeat(201);
  const contacts = [
    { name: "Panitia Uji", phone: "12345", role: "" },
    { name: "infolomba", phone: "12345", role: "" },
  ];

  const entries = leftOutOf([cabang({ contacts })], {
    organizer_name: organiser,
    guidebooks: ["Panduan | file 1", "Promo | linktr.ee/infolomba"],
  });

  expect(entries).toEqual([
    {
      kind: "refused_lomba_field",
      text: `Nama penyelenggara: ${organiser}`,
      cabangPosition: null,
    },
    { kind: "contact_left_out", text: "Panitia Uji 12345", cabangPosition: null },
    { kind: "guidebook_left_out", text: "Panduan | file 1", cabangPosition: null },
  ]);
});

describe("a website the reader leaves out", () => {
  const websiteNotesOf = (organizerWebsite: string, overrides: Overrides = {}): string[] => {
    const entries = leftOutOf([cabang(overrides)], { organizer_website: organizerWebsite });
    return textsOfKind(entries, "refused_lomba_field");
  };

  it.each(["himadkv.blogspot.com", "linktr.ee/himadkv", "https://wa.me/6281234567890"])(
    "is told: %s",
    (website) => {
      expect(websiteNotesOf(website)).toEqual([`Situs penyelenggara: ${website}`]);
    },
  );

  it("is not told when the registration link holds the same address", () => {
    const registered = { registration_link: "https://linktr.ee/himadkv/" };

    expect(websiteNotesOf("linktr.ee/himadkv", registered)).toEqual([]);
  });

  it("is not told when a contact holds the number of its chat address", () => {
    const contacts = [{ name: "Panitia Uji", phone: "081234567890", role: "" }];

    expect(websiteNotesOf("https://wa.me/6281234567890", { contacts })).toEqual([]);
  });

  it.each(["infolomba", "linktr.ee/infolomba", "https://daftar.infolomba.com"])(
    "is not told for a promo account: %s",
    (website) => {
      expect(websiteNotesOf(website)).toEqual([]);
    },
  );
});

it("a merged cabang names its opening date, moved before its close", () => {
  const close = parts(2, 1, 0);

  const entries = leftOutOf([
    cabang({ registration_open: parts(1, 12, 0), registration_close: close }),
    cabang({ registration_open: parts(2, 11, 0), registration_close: close }),
  ]);

  expect(textsOfKind(entries, "merged_cabang")).toEqual([
    "Poster (Pendaftaran dibuka: 2 November 2026)",
  ]);
});

it("a merged cabang names its text, its ways and its smallest team size", () => {
  // Individu/Tim holds 1 as its smallest size, so two printed sizes give one key.
  const either = { mode: "both", team_max: 5 };

  const entries = leftOutOf([
    cabang({
      ...either,
      team_min: 2,
      registration_instructions: "Isi formulir.",
      registration_ways: "printed_link",
    }),
    cabang({
      ...either,
      team_min: 3,
      registration_instructions: "Kirim pesan.",
      registration_ways: "whatsapp 081234567890",
    }),
  ]);

  expect(textsOfKind(entries, "merged_cabang")).toEqual([
    "Poster (Cara/ketentuan mendaftar: Kirim pesan.; Cara/ketentuan mendaftar: WhatsApp 081234567890; Anggota tim minimum: 3)",
  ]);
});

describe("a merged cabang names a value the save refuses", () => {
  const mergedOf = (kept: Overrides, merged: Overrides): string[] =>
    textsOfKind(leftOutOf([cabang(kept), cabang(merged)]), "merged_cabang");

  it("the price rows with their dates and the fee basis", () => {
    const merged = {
      fee_state: "stated",
      fee_basis: "per_team",
      fee_waves: [
        { amount_idr: 89_000, until: NO_DATE },
        { amount_idr: 99_000, until: parts(20, 12, 2026) },
        { amount_idr: 109_000, until: NO_DATE },
      ],
    };

    expect(mergedOf(feeOf(69_000, 79_000), merged)).toEqual([
      "Poster (Gelombang biaya: Rp 89.000, Rp 99.000 sampai 20 Desember 2026, Rp 109.000; Biaya dihitung: per tim)",
    ]);
  });

  it("the largest team size", () => {
    const kept = { mode: "individual", team_max: 3 };
    const merged = { mode: "individual", team_max: 5 };

    expect(mergedOf(kept, merged)).toEqual(["Poster (Anggota tim maksimum: 5)"]);
  });

  it("the registration link", () => {
    const kept = { registration_link: "bukan tautan satu" };
    const merged = { registration_link: "bukan tautan dua" };

    expect(mergedOf(kept, merged)).toEqual(["Poster (Tautan pendaftaran: bukan tautan dua)"]);
  });

  it("each way to register, in words", () => {
    const ways =
      "printed_link; qr_code; this_post; organiser_post; organiser_profile; whatsapp 081234567890; guidebook; email; other; not_stated";

    expect(mergedOf({}, { registration_ways: ways })).toEqual([
      "Poster (Cara/ketentuan mendaftar: tautan yang tercetak, kode QR, lewat postingan ini, lewat postingan lain penyelenggara, tautan di bio atau pesan ke penyelenggara, WhatsApp 081234567890, dijelaskan di dokumen lomba, email, cara lain)",
    ]);
  });
});

describe("a merged cabang names no value that means the same", () => {
  const priced = (until: ReturnType<typeof parts>) => ({
    fee_state: "stated",
    fee_waves: [{ amount_idr: 50_000, until }],
  });
  const zeroPerPerson = {
    fee_state: "stated",
    fee_basis: "per_person",
    fee_waves: [{ amount_idr: 0, until: NO_DATE }],
  };
  const sizedAlone = { mode: "individual", team_min: 1, team_max: 1 };

  it.each([
    [
      "a link with and without its scheme",
      { registration_link: "https://bit.ly/ABC" },
      { registration_link: "bit.ly/ABC" },
    ],
    ["free and Rp 0 per orang", { fee_state: "free" }, zeroPerPerson],
    ["a date on the last price row", priced(NO_DATE), priced(parts(2, 1, 0))],
    ["a team size of 1 on Individu", { mode: "individual" }, sizedAlone],
  ])("%s", (_title, kept, merged) => {
    const entries = leftOutOf([cabang(kept), cabang(merged)]);

    expect(textsOfKind(entries, "merged_cabang")).toEqual(["Poster"]);
  });
});

it("a merged cabang names no smallest size of 1 on Individu/Tim", () => {
  const either = { mode: "both", team_max: 5 };

  const entries = leftOutOf([cabang(either), cabang({ ...either, team_min: 1 })]);

  expect(textsOfKind(entries, "merged_cabang")).toEqual(["Poster"]);
});

it("a merged cabang names the basis of a stated fee that has no amount", () => {
  const stated = { fee_state: "stated" };

  const entries = leftOutOf([
    cabang({ ...stated, fee_basis: "per_person" }),
    cabang({ ...stated, fee_basis: "per_team" }),
  ]);

  expect(textsOfKind(entries, "merged_cabang")).toEqual(["Poster (Biaya dihitung: per tim)"]);
});

it("team sizes above 1 of an Individu cabang are told", () => {
  const sized = leftOutOf([cabang({ mode: "individual", team_min: 3, team_max: 5 })]);
  const alone = leftOutOf([cabang({ mode: "individual", team_min: 1, team_max: 1 })]);

  expect(textsOfKind(sized, "refused_field")).toEqual([
    "Anggota tim minimum: 3",
    "Anggota tim maksimum: 5",
  ]);
  expect(alone).toEqual([]);
});

it("an awarding date that is no calendar date is named", () => {
  const entries = leftOutOf([cabang()], { awarding_date: parts(31, 11, 0) });

  expect(entries).toEqual([
    { kind: "no_real_date", text: "Penganugerahan: 31/11", cabangPosition: null },
  ]);
});

it.each([
  ["per_person", "per orang"],
  ["per_team", "per tim"],
])("prices that are left out name the basis %s", (basis, words) => {
  const entries = leftOutOf([cabang({ ...feeOf(69_000, 79_000), fee_basis: basis })]);

  expect(textsOfKind(entries, "refused_field")).toContain(
    `Gelombang biaya: Rp 69.000, Rp 79.000 ${words}`,
  );
});

it("a cabang title the save refuses is named", () => {
  const title = "J".repeat(201);

  const entries = leftOutOf([cabang({ competition_title: title })]);

  expect(textsOfKind(entries, "refused_field")).toEqual([`Nama cabang: ${title}`]);
});
