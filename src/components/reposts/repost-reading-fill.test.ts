import { describe, expect, it } from "vitest";
import { proposalToFormValues } from "@/components/reposts/repost-reading-fill";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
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
      locationCity: null,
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
      registrationUrl: "https://daftar.example/esai",
      guidebookUrl: "https://daftar.example/panduan.pdf",
      registrationStartDate: "2026-12-05",
      eventStartDate: "2027-02-01",
      eventEndDate: "2027-02-03",
      resultAnnouncementDate: "2027-02-10",
      location: "hybrid",
      locationCity: "Bandung",
      description: "Esai untuk mahasiswa.",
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
      key: expect.stringMatching(/^cabang-\d+$/),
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
        { amount: "150000", endsOn: "2027-01-05", untilClose: false },
        { amount: "200000", endsOn: "", untilClose: true },
      ],
      prizeTotalAmount: "",
      prizeFirstAmount: "",
      topics: ["essay"],
      description: "",
      audienceNotStated: false,
      registrationUrl: "",
      guidebookUrl: "",
      registrationStartDate: "",
      eventStartDate: "",
      eventEndDate: "",
      resultAnnouncementDate: "",
      location: "",
      locationCity: "",
      prizes: [],
      guidebookFile: null,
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
    expect(proposalToFormValues({ awardingDate: "2027-02-27" })).toEqual({});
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
