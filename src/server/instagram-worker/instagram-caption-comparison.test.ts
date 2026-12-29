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

it("does not name the organiser's Instagram name", () => {
  const input = { ...inputOf(), sourceAccount: "@quartal.id" };

  expect(captionPartsNotInDraft("Info dari quartal.id", input, [])).toEqual([]);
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
