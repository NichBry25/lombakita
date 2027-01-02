// @vitest-environment node

import { expect, it } from "vitest";
import { captionPartsNotInDraft } from "@/server/instagram-worker/instagram-caption-comparison";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";

const cabang = (overrides: Partial<RepostCabangInput> = {}): RepostCabangInput => ({
  title: "Cabang Uji",
  registrationEnd: { date: "2026-12-20", time: null },
  submissionDeadline: null,
  audience: ["umum"],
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
  audienceNotStated: false,
  topicsNotStated: false,
  ...overrides,
});

const inputOf = (overrides: Partial<RepostCabangInput> = {}): RepostInput => ({
  title: "Olimpiade Sains Contoh",
  categories: [cabang(overrides)],
});

const priced = (amount: number): RepostInput =>
  inputOf({ feeState: "stated", feeWaves: [{ amount, endsOn: null }] });

it("a number the draft does not hold is named", () => {
  const caption = "🔗 Daftar & unduh panduan: lombaesaieropa.com📲 Tanya-tanya: WA 0851 8551 4933";
  const input = inputOf({ registrationUrl: "https://lombaesaieropa.com" });

  expect(captionPartsNotInDraft(caption, input, [])).toEqual(["0851 8551 4933"]);
});

it("a link the draft does not hold is named", () => {
  const caption = "Twibbon: bit.ly/TWIBBONYAPRESINDO";
  const guidebook = { name: "Twibbon", url: "https://bit.ly/TWIBBONYAPRESINDO", fileId: null };

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["bit.ly/TWIBBONYAPRESINDO"]);
  expect(captionPartsNotInDraft(caption, { ...inputOf(), guidebooks: [guidebook] }, [])).toEqual(
    [],
  );
});

it("a caption link with a star for a dot of its host is the link of the draft", () => {
  const caption = "🔗 Daftar: https://forms*gle/Abc1";
  const input = inputOf({ registrationUrl: "https://forms.gle/Abc1" });

  expect(captionPartsNotInDraft(caption, input, [])).toEqual([]);
});

it("prices the draft does not hold are named", () => {
  const caption = "1 Karya : 69.000, 2 Karya : 79.000";

  expect(captionPartsNotInDraft(caption, priced(69_000), [])).toEqual(["79.000"]);
});

it("an amount in short form is read", () => {
  expect(captionPartsNotInDraft("HTM 25K", priced(25_000), [])).toEqual([]);
  expect(captionPartsNotInDraft("HTM 25K", inputOf(), [])).toEqual(["25K"]);
});

it("a value a note holds is not named again", () => {
  const notes = ["Tidak masuk ke draf: Gelombang biaya: Rp 69.000"];

  expect(captionPartsNotInDraft("HTM Rp69.000,-", inputOf(), notes)).toEqual([]);
});

it("the promo account is never named", () => {
  const caption = "Info dari @infolomba: linktr.ee/infolomba, WA 0812-3456-7890 Rp 25.000";

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([]);
});

it("a number written with 62 matches one written with 0", () => {
  const contact = { name: "Panitia Uji", phone: "6281234567890", roleLabel: null };
  const input = { ...inputOf(), contacts: [contact] };

  expect(captionPartsNotInDraft("+62 812-3456-7890", input, [])).toEqual([]);
});

it("ends a number before the digits that follow it", () => {
  const contact = { name: "Panitia Uji", phone: "6281234567890", roleLabel: null };
  const input = { ...inputOf(), contacts: [contact] };

  expect(captionPartsNotInDraft("081234567890 - 25.000", input, [])).toEqual(["25.000"]);
  expect(captionPartsNotInDraft("CP: 081234567890 (24 jam)", input, [])).toEqual([]);
});

it("takes no groups of a phone number for a date", () => {
  expect(captionPartsNotInDraft("WA 0812-34-56-7890", inputOf(), [])).toEqual(["0812-34-56-7890"]);
});

it("reads each value of a list that has commas and no spaces", () => {
  const read = (caption: string): string[] => captionPartsNotInDraft(caption, inputOf(), []);

  expect(read("CP 081234567890,081298765432")).toEqual(["081234567890", "081298765432"]);
  expect(read("CP 0812-3456-7890,0813-9876-5432")).toEqual(["0812-3456-7890", "0813-9876-5432"]);
  expect(read("HTM 69.000,79.000")).toEqual(["69.000", "79.000"]);
  expect(read("HTM 25.000,150.000")).toEqual(["25.000", "150.000"]);
  expect(read("HTM Rp 69.000,00")).toEqual(["Rp 69.000"]);
  expect(read("HTM 1,500,000")).toEqual([]);
});

it.each(["https://wa.me/6281234567890", "https://api.whatsapp.com/send?phone=6281234567890"])(
  "a WhatsApp address and the number in it are one value: %s",
  (chat) => {
    const contact = { name: "Panitia Uji", phone: "6281234567890", roleLabel: null };
    const holdsNumber = { ...inputOf(), contacts: [contact] };
    const holdsChat = inputOf({ registrationUrl: chat });

    expect(captionPartsNotInDraft(chat, holdsNumber, [])).toEqual([]);
    expect(captionPartsNotInDraft("WA 0812-3456-7890", holdsChat, [])).toEqual([]);
    expect(captionPartsNotInDraft(chat, inputOf(), [])).toEqual([chat]);
  },
);

it("a name alone that ends like an account name is not named", () => {
  const caption = "Instagram: quartal.id, situs: ou-festival.com";

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["ou-festival.com"]);
});

it.each(["Rp50-75k", "Rp 50 - 75 ribu"])(
  "the first half of a range is read with the scale behind the second: %s",
  (caption) => {
    const feeWaves = [
      { amount: 50_000, endsOn: null },
      { amount: 75_000, endsOn: null },
    ];
    const input = inputOf({ feeState: "stated", feeWaves });

    expect(captionPartsNotInDraft(caption, input, [])).toEqual([]);
  },
);

it("takes no rank or wave number before a prize for an amount", () => {
  const prizes = inputOf({ prizeFirstAmount: 500_000, prizeTotalAmount: 300_000 });

  expect(
    captionPartsNotInDraft("Juara 1 - Rp 500 ribu\nJuara 2 - Rp 300 ribu", prizes, []),
  ).toEqual([]);
  expect(captionPartsNotInDraft("Gelombang 1 - 50k", inputOf(), [])).toEqual(["50k"]);
});

it("a rank number in a text of the draft hides no amount of the caption", () => {
  const input = inputOf({ description: "Juara 1 - Rp 3 juta" });

  expect(captionPartsNotInDraft("Biaya Rp 1 juta", input, [])).toEqual(["Rp 1 juta"]);
});

it.each([
  ["Info lengkap di lombaesai.id", "lombaesai.id"],
  ["Daftar di lomba.himadkv.id", "lomba.himadkv.id"],
  ["Daftar di ou.events", "ou.events"],
  ["Follow IG lomba.himadkv.id", "lomba.himadkv.id"],
])("names a bare name that does not show itself as an account: %s", (caption, name) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([name]);
});

it.each([
  "Follow IG quartal.id",
  "IG: quartal.id",
  "Instagram quartal.id",
  "Ikuti quartal.id",
  "Akun @ quartal.id",
])("does not name a bare name that shows itself as an account: %s", (caption) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([]);
});

it("names the organiser's Instagram name where nothing shows it as an account", () => {
  const input = { ...inputOf(), sourceAccount: "@quartal.id" };

  expect(captionPartsNotInDraft("Info dari quartal.id", input, [])).toEqual(["quartal.id"]);
});

it.each([
  "Link pendaftaran: lombaesai.id",
  "Daftar sekarang di lombaesai.id",
  "Kunjungi lombaesai.id",
  "Daftar di:\nlombaesai.id",
])("names the site that has the organiser's account name: %s", (caption) => {
  const input = { ...inputOf(), sourceAccount: "@lombaesai.id" };

  expect(captionPartsNotInDraft(caption, input, [])).toEqual(["lombaesai.id"]);
});

it.each([
  "IG kami: quartal.id",
  "Follow juga quartal.id",
  "IG (quartal.id)",
  "Instagram - quartal.id",
])("reads past the words and marks behind an account word: %s", (caption) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([]);
});

it.each(["Kelas 12 - 50k", "Batch 10 - 50k"])(
  "starts no range at the number of a class or a batch: %s",
  (caption) => {
    expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["50k"]);
  },
);

it.each([
  ["Yuk ikuti lomba esai nasional! Daftar di lombaesai.id", "lombaesai.id"],
  ["Ikuti lombanya, daftar di himadkv.id", "himadkv.id"],
  ["Info: lombaesai.id | IG: @himadkv", "lombaesai.id"],
  ["Daftar: lombaesai.id, follow @himadkv", "lombaesai.id"],
  ["Info lengkap di lombaesai.id atau IG @himadkv.uns", "lombaesai.id"],
  ["Syarat: follow @himadkv.uns, lalu daftar di lombaesai.id", "lombaesai.id"],
])("names a site on a line that also speaks of an account: %s", (caption, name) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([name]);
});

it("names the organiser's account name where a site word stands in front of it", () => {
  const input = { ...inputOf(), sourceAccount: "@himadkv.id" };

  expect(captionPartsNotInDraft("Daftar di himadkv.id", input, [])).toEqual(["himadkv.id"]);
});

it.each(["IG quartal.id", "IG: quartal.id", "Follow IG quartal.id", "Ikuti quartal.id"])(
  "does not name a name with an account word in front of it: %s",
  (caption) => {
    expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([]);
  },
);

it("names a name that stands directly behind Akun", () => {
  expect(captionPartsNotInDraft("Akun quartal.id", inputOf(), [])).toEqual(["quartal.id"]);
});

it.each([
  "IG/TikTok: quartal.id",
  "Follow dan like quartal.id",
  "Akun resmi: quartal.id",
  "IG dan TikTok quartal.id",
  "Follow kami di IG quartal.id",
  "IG & TikTok quartal.id",
  "Follow twitter x youtube facebook quartal.id",
  "Akun panitia (quartal.id)",
  "Link: IG quartal.id",
])("does not name an account name behind the words of an account: %s", (caption) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([]);
});

it.each([
  ["Buat akun: simlomba.id", "simlomba.id"],
  ["Buat akun (simlomba.id)", "simlomba.id"],
  ["Daftar: link di bio IG (himadkv.id)", "himadkv.id"],
  ["Daftar via Instagram / himadkv.id", "himadkv.id"],
  ["Tautan di IG / himadkv.id", "himadkv.id"],
  ["Cek IG kami di quartal.id", "quartal.id"],
  ["Daftar di IG dan di simlomba.id", "simlomba.id"],
  ["Daftar via IG & simlomba.id", "simlomba.id"],
  ["Info lengkap di IG dan simlomba.id", "simlomba.id"],
  ["Pendaftaran: ikuti di simlomba.id", "simlomba.id"],
  ["Buat akun resmi di simlomba.id", "simlomba.id"],
  ["Info: IG kami / himadkv.id", "himadkv.id"],
  ["Registrasi via Instagram / himadkv.id", "himadkv.id"],
  ["Pendaftaran lewat Instagram / himadkv.id", "himadkv.id"],
  ["Informasi: IG kami / himadkv.id", "himadkv.id"],
  ["Cara mendaftar: IG kami / himadkv.id", "himadkv.id"],
  ["Daftarkan lewat IG kami / himadkv.id", "himadkv.id"],
  ["Pendaftarannya lewat Instagram / himadkv.id", "himadkv.id"],
])("names a name that may be a site: %s", (caption, name) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([name]);
});

it.each([
  ["Gelombang 35-50k", ["35", "50k"]],
  ["Harga per kelas 50-75k", ["50", "75k"]],
  ["Biaya pendaftaran gelombang 50-75rb", ["50", "75rb"]],
  ["Angkatan 20 - 50k", ["50k"]],
  ["Angkatan 19 - 50k", ["50k"]],
])("reads a range behind a numbering word from 20: %s", (caption, parts) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(parts);
});

it.each([
  "Batch ke-10 - 50k",
  "Batch: 10 - 50k",
  "Kelas: 12 - 50k",
  "Kelas 10-12 - 50k",
  "Angkatan 23 - 50k",
  "Angkatan 99 - 50k",
])("lists the price alone behind a number that is counted: %s", (caption) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["50k"]);
});

it.each([
  ["Angkatan 100 - 150k", ["100", "150k"]],
  ["Kelas 12-10 - 50k", ["10", "50k"]],
])("reads a range behind a number that is not counted: %s", (caption, parts) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(parts);
});

it.each([
  ["Gelombang 1 - 15-20k", ["15", "20k"]],
  ["Batch 2 - 15-25k", ["15", "25k"]],
  ["Gelombang: 15-20k", ["15", "20k"]],
  ["Biaya per kelas: 15-25k", ["15", "25k"]],
  ["Batch ke-15-20k", ["15", "20k"]],
  ["Harga angkatan 50-75k", ["50", "75k"]],
  ["Angkatan 1 - 50-75k", ["50", "75k"]],
])("reads both prices of a tight range behind a numbering word: %s", (caption, parts) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(parts);
});

it("counts the number of a tight range that stands directly behind kelas", () => {
  expect(captionPartsNotInDraft("Kelas 12-50k", inputOf(), [])).toEqual(["50k"]);
});

it.each([
  "Angkatan: 1-2 - 50k ",
  "1-2k ",
  "kelas 10-12 - 50k ",
  "ke-1-2k ",
  "angkatan 1 - 15-20k ",
])("reads 8,800 characters of counted numbers in under 100 ms: %s", (words) => {
  const caption = words.repeat(Math.ceil(8_800 / words.length));
  const startedAt = performance.now();

  captionPartsNotInDraft(caption, inputOf(), []);

  expect(performance.now() - startedAt).toBeLessThan(100);
});

it("reads an address without the characters nobody sees", () => {
  const caption = "Info: kampus\u200Bjaya.com";

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["kampusjaya.com"]);
});

it.each([
  "ig quartal.id ",
  "follow dan ",
  "akun kami ",
  "ig di ",
  "ig & ",
  "ig dan like ",
  "ig / quartal.id ",
  "informasi ig / ",
  "ke-",
])("reads a caption of 8,800 characters in under 100 ms: %s", (words) => {
  const caption = `${words.repeat(Math.ceil(8_800 / words.length))}quartal.id`;
  const startedAt = performance.now();

  captionPartsNotInDraft(caption, inputOf(), []);

  expect(performance.now() - startedAt).toBeLessThan(100);
});

it.each([
  "https://www.instagram.com/infolomba",
  "https://chat.whatsapp.com/infolomba",
  "https://t.me/infolomba",
  "https://www.facebook.com/infolomba",
  "https://www.tiktok.com/@infolomba",
  "https://www.youtube.com/@infolomba",
  "https://x.com/infolomba",
])("never names a link of a promo account on a shared host: %s", (link) => {
  expect(captionPartsNotInDraft(`Info di ${link}`, inputOf(), [])).toEqual([]);
});

it("names a page of another site whose path names a promo account", () => {
  const link = "https://himadkv.ac.id/infolomba";

  expect(captionPartsNotInDraft(`Info di ${link}`, inputOf(), [])).toEqual([link]);
});

it("reads the phone parameter of a WhatsApp address without its hyphens", () => {
  const contact = { name: "Panitia Uji", phone: "6281234567890", roleLabel: null };
  const input = { ...inputOf(), contacts: [contact] };
  const chat = "https://web.whatsapp.com/send/?phone=62812-3456-7890&text=a";

  expect(captionPartsNotInDraft(chat, input, [])).toEqual([]);
});

it("reads both halves of a price range without a currency", () => {
  expect(captionPartsNotInDraft("HTM 50-75k", inputOf(), [])).toEqual(["50", "75k"]);
});

it.each([
  ["Juara 1 - Rp 500 ribu", "Rp 500 ribu"],
  ["Gelombang 1 - 50k", "50k"],
])("reads no rank or wave number in front of an amount: %s", (caption, amount) => {
  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([amount]);
});

it("tells two WhatsApp numbers of other countries apart", () => {
  const input = inputOf({ registrationUrl: "https://wa.me/60123456789" });

  expect(captionPartsNotInDraft("https://wa.me/60123456789", input, [])).toEqual([]);
  expect(captionPartsNotInDraft("https://wa.me/60999999999", input, [])).toEqual([
    "https://wa.me/60999999999",
  ]);
});

it.each(["https://wa.me/62-812-3456-7890", "https://web.whatsapp.com/send?phone=6281234567890"])(
  "reads the number of a WhatsApp address: %s",
  (chat) => {
    const contact = { name: "Panitia Uji", phone: "6281234567890", roleLabel: null };
    const input = { ...inputOf(), contacts: [contact] };

    expect(captionPartsNotInDraft(chat, input, [])).toEqual([]);
  },
);

it("names an address with a user name part as it is printed", () => {
  const address = "https://instagram.com@evil.com/p/x";

  expect(captionPartsNotInDraft(`Buka ${address}`, inputOf(), [])).toEqual([address]);
});

it("a whole amount before a smaller number keeps its value", () => {
  const caption = "Rp 100.000 - 150 ribu";

  expect(captionPartsNotInDraft(caption, priced(100_000), [])).toEqual(["150 ribu"]);
});

it("names the parts in the order of the caption, each once", () => {
  const caption =
    "Rp 1,5 juta\nWA 081234567890 @panitia #lomba2026\nbit.ly/abc dan 081234567890, 20.12.2026";

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual([
    "Rp 1,5 juta",
    "081234567890",
    "bit.ly/abc",
  ]);
});

it.each(["@Rp2 Juta", "@Rp 2 juta", "@Rp. 2.000.000", "@IDR2jt"])(
  "sees an amount behind an @ sign in the draft: %s",
  (printed) => {
    const prizes = [{ title: "Juara 1", description: printed }];

    expect(captionPartsNotInDraft("Rp2 juta", inputOf({ prizes }), [])).toEqual([]);
  },
);

// The number in the name would be named as a price if the name were not read as an account.
it("still reads @rpl_contoh as an account name", () => {
  const caption = "Info: @rpl_contoh_25.000, HTM 30K";

  expect(captionPartsNotInDraft(caption, inputOf(), [])).toEqual(["30K"]);
});
