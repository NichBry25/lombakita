import { describe, expect, it } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import { cabangSummaryRowsOf } from "./cabang-summary-rows";
import type { StoredCabang } from "./institution-competition-edit-shell";

const TEAM_CABANG: StoredCabang = {
  id: "cat_1",
  position: 0,
  title: "Biologi",
  registrationEnd: { date: "2027-03-10", time: "17:00" },
  submissionDeadline: { date: "2027-03-24", time: "18:30" },
  audience: ["mahasiswa", "sma_smk"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 5,
  feeState: "stated",
  feeWaves: [{ position: 0, amount: 50000, endDate: null }],
  topics: ["hackathon", "data_science"],
  description: "Uraian cabang",
  minimumParticipantEntries: 12,
  groupLinks: [
    { url: "https://chat.whatsapp.com/A", description: "Grup WhatsApp" },
    { url: "https://t.me/B", description: null },
  ],
  resultAnnouncement: { date: "2027-03-27", time: "09:15" },
};

const rowsOf = (changes: Partial<StoredCabang>, language: AppLanguage = "id") =>
  cabangSummaryRowsOf({ ...TEAM_CABANG, ...changes }, language);

const shownOf = (changes: Partial<StoredCabang>, language: AppLanguage = "id") =>
  rowsOf(changes, language).map((row) => [row.term, row.value.replace(/\u00a0/g, " ")]);

const valueOf = (term: string, changes: Partial<StoredCabang>) =>
  shownOf(changes).find(([shown]) => shown === term)?.[1];

describe("the rows of a cabang on the last step", () => {
  it("shows every value of a team cabang in Indonesian", () => {
    expect(shownOf({})).toEqual([
      ["Deskripsi", "Uraian cabang"],
      ["Pendaftaran ditutup", "10 Mar 2027, 17.00 WIB"],
      ["Batas pengumpulan karya", "24 Mar 2027, 18.30 WIB"],
      ["Pengumuman hasil", "27 Mar 2027, 09.15 WIB"],
      ["Individu atau tim", "Tim"],
      ["Anggota tim minimum", "2"],
      ["Anggota tim maksimum", "5"],
      ["Audiens", "Mahasiswa, SMA/SMK"],
      ["Topik", "Hackathon, Data science & AI"],
      ["Minimum peserta", "12"],
      ["Biaya pendaftaran", "Rp 50.000 sampai pendaftaran ditutup"],
      ["Tautan grup", "Grup WhatsApp: https://chat.whatsapp.com/A\nhttps://t.me/B"],
    ]);
  });

  it("shows every value of a team cabang in English", () => {
    expect(shownOf({}, "en")).toEqual([
      ["Description", "Uraian cabang"],
      ["Registration closes", "10 Mar 2027, 17:00 WIB"],
      ["Submission deadline", "24 Mar 2027, 18:30 WIB"],
      ["Results announcement", "27 Mar 2027, 09:15 WIB"],
      ["Individual or team", "Team"],
      ["Minimum team members", "2"],
      ["Maximum team members", "5"],
      ["Audience", "University students, Senior high and vocational school"],
      ["Topics", "Hackathon, Data science & AI"],
      ["Minimum participants", "12"],
      ["Registration fee", "Rp 50,000 until registration closes"],
      ["Group links", "Grup WhatsApp: https://chat.whatsapp.com/A\nhttps://t.me/B"],
    ]);
  });

  it("leaves out the team size of a cabang without teams", () => {
    const terms = rowsOf({ mode: "individual" }).map((row) => row.term);

    expect(terms).not.toContain("Anggota tim minimum");
    expect(terms).not.toContain("Anggota tim maksimum");
    expect(terms).toContain("Individu atau tim");
  });

  it("writes each wave of the fee on its own line with its end", () => {
    const feeWaves = [
      { position: 0, amount: 50000, endDate: "2027-02-01" },
      { position: 1, amount: 75000, endDate: null },
    ];

    expect(valueOf("Biaya pendaftaran", { feeWaves })).toBe(
      "Rp 50.000 sampai 1 Februari 2027\nRp 75.000 sampai pendaftaran ditutup",
    );
  });

  it("calls a free cabang free", () => {
    expect(valueOf("Biaya pendaftaran", { feeState: "free", feeWaves: [] })).toBe("Gratis");
  });

  it("says that a cabang has no minimum", () => {
    expect(valueOf("Minimum peserta", { minimumParticipantEntries: null })).toBe("Tanpa minimum");
  });

  it("writes a date without a time as the end of that day", () => {
    const registrationEnd = { date: "2027-03-10", time: null };

    expect(valueOf("Pendaftaran ditutup", { registrationEnd })).toBe("10 Mar 2027, 23.59 WIB");
  });

  it("a stored date with a three-digit year is printed as it stands", () => {
    const dateOnly = { date: "202-12-02", time: null };
    const withTime = { date: "202-12-02", time: "09:00" };

    expect(valueOf("Pengumuman hasil", { resultAnnouncement: dateOnly })).toBe("202-12-02");
    expect(valueOf("Pengumuman hasil", { resultAnnouncement: withTime })).toBe("202-12-02 09:00");
  });

  it("leaves every value that is not filled in empty and marks the ones a publish needs", () => {
    const rows = rowsOf({
      description: null,
      registrationEnd: null,
      submissionDeadline: null,
      resultAnnouncement: null,
      mode: null,
      audience: [],
      topics: [],
      feeState: null,
      feeWaves: [],
      groupLinks: [],
    });

    const emptyRows = rows.filter((row) => row.value === "");
    expect(emptyRows.map((row) => [row.term, row.isRequired === true])).toEqual([
      ["Deskripsi", false],
      ["Pendaftaran ditutup", true],
      ["Batas pengumpulan karya", false],
      ["Pengumuman hasil", true],
      ["Individu atau tim", true],
      ["Audiens", true],
      ["Topik", true],
      ["Biaya pendaftaran", true],
      ["Tautan grup", false],
    ]);
  });

  it("leaves a team size that is not filled in empty", () => {
    const changes = { minTeamSize: null, maxTeamSize: null };

    expect(valueOf("Anggota tim minimum", changes)).toBe("");
    expect(valueOf("Anggota tim maksimum", changes)).toBe("");
  });
});
