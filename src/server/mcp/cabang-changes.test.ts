// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { StoredHostedCategory } from "@/server/competitions/hosted-cabang-store";
import {
  layChangesOverCabang,
  listChangedCabangFields,
  toSentFieldName,
} from "@/server/mcp/cabang-changes";

const storedCabang = (id: string, position: number): StoredHostedCategory => ({
  id,
  position,
  title: `Cabang ${id}`,
  registrationEnd: { date: "2027-03-01", time: "10:00" },
  submissionDeadline: { date: "2027-03-10", time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 3,
  feeState: "stated",
  feeBasis: null,
  feeWaves: [
    { amount: 50_000, endsOn: "2027-02-01" },
    { amount: 75_000, endsOn: null },
  ],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["essay"],
  description: "Deskripsi cabang.",
  minimumParticipantEntries: 5,
  resultAnnouncement: { date: "2027-03-20", time: "12:00" },
  groupLinks: [{ url: "https://chat.example/grup", description: "Grup peserta" }],
});

const FIRST = storedCabang("a", 0);
const SECOND = storedCabang("b", 1);
const STORED = [FIRST, SECOND];

describe("layChangesOverCabang", () => {
  it("keeps every field that was not sent and carries no groupLinks key", () => {
    const [changed, untouched] = layChangesOverCabang(STORED, [{ cabangId: "a", title: "Baru" }]);

    const kept: Record<string, unknown> = { ...FIRST };
    delete kept.groupLinks;
    expect(changed).toEqual({ ...kept, title: "Baru" });
    expect(changed).not.toHaveProperty("groupLinks");
    expect(untouched).not.toHaveProperty("groupLinks");
    expect(untouched).toMatchObject({ id: "b", feeWaves: SECOND.feeWaves });
  });

  it("puts a new cabang last, with no price", () => {
    const list = layChangesOverCabang(STORED, [{ title: "Baru" }]);

    expect(list.map((cabang) => cabang.id)).toEqual(["a", "b", null]);
    expect(list[2]).toEqual({ id: null, title: "Baru", feeState: null, feeWaves: [] });
  });

  it("applies two changes of one call", () => {
    const changes = [
      { cabangId: "b", description: null },
      { cabangId: "a", minimumParticipantEntries: null },
    ];

    const [first, second] = layChangesOverCabang(STORED, changes);

    expect(first).toMatchObject({
      minimumParticipantEntries: null,
      description: FIRST.description,
    });
    expect(second).toMatchObject({ description: null, minimumParticipantEntries: 5 });
  });
});

describe("listChangedCabangFields", () => {
  it("names what changed by the place in the sent list, and every field of a new cabang", () => {
    const changes = [
      { title: "Baru", mode: "individual" as const },
      { cabangId: "b", title: SECOND.title, description: "Lain." },
    ];
    const after = [FIRST, { ...SECOND, description: "Lain." }];

    const names = listChangedCabangFields(STORED, after, changes);

    expect(names).toEqual(["changes.0.title", "changes.0.mode", "changes.1.description"]);
  });
});

describe("toSentFieldName", () => {
  const changes = [{ title: "Baru" }, { cabangId: "b", title: "Lain" }];
  const nameOf = (field: string) => toSentFieldName(field, changes, STORED);

  it("names a changed cabang by its place in the sent list", () => {
    expect(nameOf("categories.1.feeWaves.0.endsOn")).toBe("changes.1.feeWaves.0.endsOn");
  });

  it("names a new cabang by its place in the sent list", () => {
    expect(nameOf("categories.2.registrationEnd")).toBe("changes.0.registrationEnd");
  });

  it("names an untouched cabang by its id", () => {
    expect(nameOf("categories.0.submissionDeadline")).toBe("cabang.a.submissionDeadline");
  });

  it("leaves a field of no cabang as it is", () => {
    expect(nameOf("categories")).toBe("categories");
  });
});
