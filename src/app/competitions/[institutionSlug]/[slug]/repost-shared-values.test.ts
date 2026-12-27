import { describe, expect, it } from "vitest";
import {
  cityNamesOf,
  isGuidebookShared,
  isRegistrationOpenIn,
  placeNamesOf,
  sharedCityOf,
  sharedLocationOf,
  sharedRegistrationUrlOf,
} from "./repost-shared-values";

const LINK = "https://lomba.example/daftar/satu";
const OTHER_LINK = "https://lomba.example/daftar/dua";
const GUIDEBOOK_LINK = "https://panduan.example/buku.pdf";

const fileOf = (id: string) => ({ id, uploadedAt: new Date("2099-01-01T00:00:00.000Z") });

describe("what the cabang of a repost share", () => {
  it("names a sign-up link only when every cabang has that one", () => {
    const linked = { registrationUrl: LINK };

    expect(sharedRegistrationUrlOf([])).toBeNull();
    expect(sharedRegistrationUrlOf([linked, { registrationUrl: null }])).toBeNull();
    expect(sharedRegistrationUrlOf([linked, { registrationUrl: OTHER_LINK }])).toBeNull();
    expect(sharedRegistrationUrlOf([linked, { ...linked }])).toBe(LINK);
    expect(sharedRegistrationUrlOf([linked])).toBe(LINK);
  });

  it("counts a guidebook as shared only with the same link and the same file", () => {
    const withFile = { guidebookUrl: GUIDEBOOK_LINK, guidebookFile: fileOf("file-1") };
    const none = { guidebookUrl: null, guidebookFile: null };

    expect(isGuidebookShared([withFile, { ...withFile }])).toBe(true);
    expect(isGuidebookShared([none, { ...none }])).toBe(true);
    expect(isGuidebookShared([withFile, { ...withFile, guidebookFile: fileOf("file-2") }])).toBe(
      false,
    );
    expect(isGuidebookShared([withFile, none])).toBe(false);
  });

  it("tells a shared place from none stated and from places that differ", () => {
    const online = { location: "online" } as const;

    expect(sharedLocationOf([online, online])).toEqual({ kind: "same", value: "online" });
    expect(sharedLocationOf([{ location: null }, { location: null }])).toEqual({
      kind: "same",
      value: null,
    });
    expect(sharedLocationOf([online, { location: null }])).toEqual({ kind: "different" });
  });

  it("tells a shared city from none stated and from cities that differ", () => {
    const bandung = { locationCity: "Bandung" };

    expect(sharedCityOf([bandung, bandung])).toEqual({ kind: "same", value: "Bandung" });
    expect(sharedCityOf([{ locationCity: null }])).toEqual({ kind: "same", value: null });
    expect(sharedCityOf([bandung, { locationCity: "Medan" }])).toEqual({ kind: "different" });
  });

  it("names each place by its city or its label, once, in the order of the cabang", () => {
    const cabang = [
      { location: "offline", locationCity: "Bandung" },
      { location: "online", locationCity: null },
      { location: "offline", locationCity: null },
      { location: "hybrid", locationCity: "Medan" },
      { location: "hybrid", locationCity: null },
      { location: null, locationCity: null },
      { location: "offline", locationCity: "Bandung" },
    ] as const;

    expect(placeNamesOf(cabang, "id")).toEqual([
      "Bandung",
      "Online",
      "Offline",
      "Medan (Hybrid)",
      "Hybrid",
    ]);
  });

  it("names each stated city once, in the order of the cabang", () => {
    const cabang = ["Medan", null, "Bandung", "Medan"].map((locationCity) => ({ locationCity }));

    expect(cityNamesOf(cabang)).toEqual(["Medan", "Bandung"]);
  });

  it("names a place written with other capitals or spaces once, as the first cabang writes it", () => {
    const cabang = ["Banda Aceh", "banda  aceh", " BANDA ACEH "].map((locationCity) => ({
      location: "offline" as const,
      locationCity,
    }));

    expect(placeNamesOf(cabang, "id")).toEqual(["Banda Aceh"]);
    expect(cityNamesOf(cabang)).toEqual(["Banda Aceh"]);
  });

  it("keeps a cabang open with no close and until its close has passed", () => {
    const now = new Date("2099-06-01T00:00:00.000Z");
    const passed = new Date("2099-05-31T00:00:00.000Z");
    const ahead = new Date("2099-06-02T00:00:00.000Z");

    expect(isRegistrationOpenIn({ registrationEndAt: null }, now)).toBe(true);
    expect(isRegistrationOpenIn({ registrationEndAt: passed }, now)).toBe(false);
    expect(isRegistrationOpenIn({ registrationEndAt: ahead }, now)).toBe(true);
  });
});
