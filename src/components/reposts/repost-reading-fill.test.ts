import { describe, expect, it } from "vitest";
import {
  emptyRepostCabang,
  type RepostCabangValues,
} from "@/components/reposts/repost-form-values";
import {
  newStagesOf,
  proposalToFormValues,
  withEventDatesKept,
  withProposedStages,
  withRegistrationInstructionsKept,
} from "@/components/reposts/repost-reading-fill";
import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostProposal } from "@/server/reposts/repost-reading-proposal";
import { requestCabangOf } from "@/server/testing/repost-cabang-seed";

const TEAM_CABANG: RepostCabangInput = {
  title: "Esai tim",
  registrationEnd: { date: "2027-01-10", time: "23:59" },
  submissionDeadline: { date: "2027-01-20", time: null },
  audience: ["mahasiswa", "umum"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_person",
  feeWaves: [
    { amount: 150000, endsOn: "2027-01-05" },
    { amount: 200000, endsOn: null },
  ],
  prizeTotalAmount: 5000000,
  prizeFirstAmount: null,
  topics: ["essay"],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
};

describe("proposalToFormValues", () => {
  it("gives an empty proposal no values", () => {
    expect(proposalToFormValues({})).toEqual({});
  });

  it("leaves out a field the proposal holds as null or as an empty list", () => {
    const proposal: RepostInput = {
      title: "Lomba Esai Nasional",
      organizerDisplayName: null,
      sourceAccount: null,
      contacts: [],
      categories: [],
    };

    expect(proposalToFormValues(proposal)).toEqual({ title: "Lomba Esai Nasional" });
  });

  it("leaves the five fields out of the proposal when locked", () => {
    const proposal: RepostInput = {
      title: "Lomba Esai Nasional",
      organizerWebsiteUrl: "https://himpunan.example/",
      originalPostUrl: "https://instagram.example/p/abc",
      sourcePlatform: "other",
      sourcePlatformOther: "Forum Kampus",
      sourceAccount: "@himpunan",
      sourceTakenOn: "2026-12-01",
    };

    expect(proposalToFormValues(proposal, { areSourceFieldsLocked: true })).toEqual({
      title: "Lomba Esai Nasional",
      sourceTakenOn: "2026-12-01",
    });
  });

  it("maps every Lomba field a reading can propose to the string the form holds", () => {
    const proposal: RepostInput = {
      title: "Lomba Esai Nasional",
      organizerDisplayName: "Himpunan Mahasiswa",
      organizerWebsiteUrl: "https://himpunan.example/",
      originalPostUrl: "https://instagram.example/p/abc",
      sourcePlatform: "instagram",
      sourcePlatformOther: null,
      sourceAccount: "@himpunan",
      sourceTakenOn: "2026-12-01",
    };

    expect(proposalToFormValues(proposal)).toEqual({
      title: "Lomba Esai Nasional",
      organizerDisplayName: "Himpunan Mahasiswa",
      organizerWebsiteUrl: "https://himpunan.example/",
      originalPostUrl: "https://instagram.example/p/abc",
      sourcePlatform: "instagram",
      sourceAccount: "@himpunan",
      sourceTakenOn: "2026-12-01",
    });
  });

  it("maps a cabang with its close time, fee waves and the last wave held until the close", () => {
    const [cabang] = proposalToFormValues({ categories: [TEAM_CABANG] }).categories ?? [];

    expect(cabang).toEqual({
      key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      title: "Esai tim",
      titleEdited: true,
      registrationEndDate: "2027-01-10",
      registrationEndTime: "23:59",
      submissionDate: "2027-01-20",
      submissionTime: "",
      audience: ["mahasiswa", "umum"],
      mode: "team",
      minTeamSize: "2",
      maxTeamSize: "4",
      feeState: "stated",
      feeBasis: "per_person",
      feeWaves: [
        { name: "", amount: "150000", endsOn: "2027-01-05", untilClose: false },
        { name: "", amount: "200000", endsOn: "", untilClose: true },
      ],
      prizeTotalAmount: "",
      prizeFirstAmount: "",
      topics: ["essay"],
      description: "",
      audienceNotStated: false,
      registrationUrl: "",
      registrationInstructions: "",
      registrationStartDate: "",
      eventStartDate: "",
      eventEndDate: "",
      resultAnnouncementDate: "",
      location: "",
      locationCity: "",
      prizes: [],
    });
  });

  it("proposes every cabang with a name of its own, so Pakai chooses whether it follows the Judul", () => {
    const cabangNamedAsJudul = { ...TEAM_CABANG, title: " lomba esai  nasional " };

    const [proposed] =
      proposalToFormValues({ title: "Lomba Esai Nasional", categories: [cabangNamedAsJudul] })
        .categories ?? [];

    expect(proposed?.titleEdited).toBe(true);
  });

  it("reads no awards date, which the form does not hold", () => {
    const proposal: RepostProposal = { awardingDate: "2027-02-27" };

    expect(proposalToFormValues(proposal)).toEqual({});
  });

  it("gives each cabang its own key, in the order the reading found them", () => {
    const second: RepostCabangInput = {
      ...TEAM_CABANG,
      title: "Esai individu",
      mode: "individual",
    };

    const categories = proposalToFormValues({ categories: [TEAM_CABANG, second] }).categories ?? [];

    expect(categories.map((cabang) => cabang.title)).toEqual(["Esai tim", "Esai individu"]);
    expect(new Set(categories.map((cabang) => cabang.key)).size).toBe(2);
  });

  it("maps contacts, writing an absent phone or role as empty text", () => {
    const proposal: RepostInput = {
      contacts: [
        { name: "Rani", phone: "6281234567890", roleLabel: "Panitia" },
        { name: "Dimas", phone: null, roleLabel: null },
      ],
    };

    expect(proposalToFormValues(proposal).contacts).toEqual([
      { name: "Rani", phone: "6281234567890", roleLabel: "Panitia" },
      { name: "Dimas", phone: "", roleLabel: "" },
    ]);
  });

  it("maps a proposal the save parse produced, so a value the parse accepts reaches the form", () => {
    const parsed = parseRepostInput({
      title: "Lomba Esai Nasional",
      categories: [
        {
          ...requestCabangOf(TEAM_CABANG),
          registrationUrl: "https://daftar.example/esai",
          eventStartDate: "2027-02-01",
        },
      ],
      contacts: [{ name: "Rani", phone: "0812 3456 7890", roleLabel: "Panitia" }],
    });

    const filled = proposalToFormValues(parsed);

    expect(filled.title).toBe("Lomba Esai Nasional");
    expect(filled.categories?.[0]?.registrationUrl).toBe(parsed.categories?.[0]?.registrationUrl);
    expect(filled.categories?.[0]?.eventStartDate).toBe("2027-02-01");
    expect(filled.contacts).toEqual([
      { name: "Rani", phone: parsed.contacts?.[0]?.phone ?? "", roleLabel: "Panitia" },
    ]);
  });
});

const cabangOf = (title: string, registrationInstructions = ""): RepostCabangValues => ({
  ...emptyRepostCabang(title),
  registrationInstructions,
});

const textsOf = (cabang: RepostCabangValues[]) =>
  cabang.map((entry) => [entry.title, entry.registrationInstructions]);

describe("withRegistrationInstructionsKept", () => {
  const form = [cabangOf("Debat", "Cara debat."), cabangOf("Esai", "Cara esai.")];

  it("Pakai keeps a text on the cabang of the same name only", () => {
    const proposed = [cabangOf(" esai "), cabangOf("Puisi"), cabangOf("")];
    const unnamedForm = [...form, cabangOf("", "Cara tanpa nama.")];

    expect(textsOf(withRegistrationInstructionsKept(proposed, unnamedForm))).toEqual([
      [" esai ", "Cara esai."],
      ["Puisi", ""],
      ["", ""],
    ]);
  });

  it("keeps the text when the form and the proposal hold one cabang each", () => {
    const proposed = [cabangOf("Puisi")];
    const oneCabangForm = [cabangOf("Debat", "Cara debat.")];

    expect(textsOf(withRegistrationInstructionsKept(proposed, oneCabangForm))).toEqual([
      ["Puisi", "Cara debat."],
    ]);
  });

  it("takes the proposed text where the proposed cabang has one", () => {
    const proposed = [cabangOf("Debat", "Cara baru.")];

    expect(textsOf(withRegistrationInstructionsKept(proposed, form))).toEqual([
      ["Debat", "Cara baru."],
    ]);
  });

  it("changes neither list it is given", () => {
    const proposed = [cabangOf("Puisi")];
    const before = structuredClone({ proposed, form });

    withRegistrationInstructionsKept(proposed, form);

    expect({ proposed, form }).toEqual(before);
  });
});

describe("withEventDatesKept", () => {
  const datedOf = (title: string, eventStartDate: string, eventEndDate: string) => ({
    ...emptyRepostCabang(title),
    eventStartDate,
    eventEndDate,
  });
  const daysOf = (cabang: RepostCabangValues[]) =>
    cabang.map(({ eventStartDate, eventEndDate }) => [eventStartDate, eventEndDate]);
  const form = [datedOf("Debat", "2027-01-05", "2027-01-06"), datedOf("Esai", "2027-02-01", "")];

  it("keeps the event dates of the form cabang with the same name, and none for another", () => {
    const proposed = [cabangOf(" esai "), cabangOf("Puisi")];

    expect(daysOf(withEventDatesKept(proposed, form))).toEqual([
      ["2027-02-01", ""],
      ["", ""],
    ]);
  });

  it("keeps the event dates of the only cabang of each, whatever their names", () => {
    const oneCabangForm = form.slice(0, 1);

    expect(daysOf(withEventDatesKept([cabangOf("Puisi")], oneCabangForm))).toEqual([
      ["2027-01-05", "2027-01-06"],
    ]);
  });

  it("gives two cabang of one title the dates of the first and the second of that title", () => {
    const namesakes = [...form, datedOf("Debat", "2027-03-01", "")];
    const proposed = [cabangOf("Debat"), cabangOf("Debat"), cabangOf("Debat")];

    expect(daysOf(withEventDatesKept(proposed, namesakes))).toEqual([
      ["2027-01-05", "2027-01-06"],
      ["2027-03-01", ""],
      ["", ""],
    ]);
  });

  it("gives two cabang of one title the texts on how to register in the same order", () => {
    const namesakes = [cabangOf("Debat", "Cara pagi."), cabangOf("Debat", "Cara sore.")];
    const proposed = [cabangOf("Debat"), cabangOf("Debat")];

    expect(textsOf(withRegistrationInstructionsKept(proposed, namesakes))).toEqual([
      ["Debat", "Cara pagi."],
      ["Debat", "Cara sore."],
    ]);
  });
});

describe("the new stages of a reading", () => {
  const stageOf = (title: string, startDate: string, endDate = "") => ({
    key: title,
    title,
    startDate,
    endDate,
  });
  const titlesOf = (stages: { title: string }[]) => stages.map(({ title }) => title);

  it("adds them behind the rows of the form in the order of their first day", () => {
    const current = [stageOf("Final", "2027-03-01")];
    const proposed = [stageOf("Seleksi", "2027-02-10"), stageOf("Pembekalan", "2027-02-01")];

    expect(titlesOf(withProposedStages(current, proposed))).toEqual([
      "Final",
      "Pembekalan",
      "Seleksi",
    ]);
  });

  it("takes a name with other capitals and dashes for the same name", () => {
    const current = [stageOf("Grand Final", "2027-03-01")];
    const proposed = [stageOf("GRAND-FINAL", "2027-03-01", "2027-03-01")];

    expect(newStagesOf(current, proposed)).toEqual([]);
  });

  it("keeps the earliest of the proposed stages that fit", () => {
    const current = Array.from({ length: MAX_REPOST_STAGES - 1 }, (_, index) =>
      stageOf(`Baris ${index}`, "2027-01-01"),
    );
    const proposed = [stageOf("Kedua", "2027-02-10"), stageOf("Pertama", "2027-02-01")];

    const added = withProposedStages(current, proposed).slice(current.length);

    expect(titlesOf(added)).toEqual(["Pertama"]);
  });
});
