import { describe, expect, it } from "vitest";
import {
  cityNamesOf,
  isRegistrationOpenIn,
  placeNamesOf,
  sharedCityOf,
  sharedLocationOf,
  sharedRegistrationWayOf,
} from "./repost-shared-values";

const LINK = "https://lomba.example/daftar/satu";
const OTHER_LINK = "https://lomba.example/daftar/dua";

describe("what the cabang of a repost share", () => {
  it("names one way to register only when every cabang has the same link and text", () => {
    const linked = { registrationUrl: LINK, registrationInstructions: null };
    const worded = { registrationUrl: null, registrationInstructions: "Kirim email." };
    const none = { registrationUrl: null, registrationInstructions: null };

    expect(sharedRegistrationWayOf([])).toEqual({ kind: "none" });
    expect(sharedRegistrationWayOf([none, { ...none }])).toEqual({ kind: "none" });
    expect(sharedRegistrationWayOf([linked, none])).toEqual({ kind: "different" });
    expect(sharedRegistrationWayOf([linked, { ...linked, registrationUrl: OTHER_LINK }])).toEqual({
      kind: "different",
    });
    expect(
      sharedRegistrationWayOf([linked, { ...linked, registrationInstructions: "Ikuti akun." }]),
    ).toEqual({ kind: "different" });
    expect(sharedRegistrationWayOf([linked, { ...linked }])).toEqual({ kind: "same", ...linked });
    expect(sharedRegistrationWayOf([worded])).toEqual({ kind: "same", ...worded });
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
