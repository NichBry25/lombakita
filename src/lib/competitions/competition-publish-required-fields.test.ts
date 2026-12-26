import { describe, expect, it } from "vitest";
import { getMissingCompetitionPublishFields } from "./competition-publish-required-fields";

const completeForm = () => ({
  title: "Lomba Inovasi",
  description: "Deskripsi lomba",
  location: "online",
  registrationStartAt: "2026-08-01T09:00",
  eventStartAt: "2026-08-15T09:00",
  eventEndAt: "2026-08-16T17:00",
});

describe("getMissingCompetitionPublishFields", () => {
  it("allows posting when every required editor field is available", () => {
    expect(getMissingCompetitionPublishFields(completeForm(), "id")).toEqual([]);
  });

  it("reports every requested schedule field", () => {
    const missing = getMissingCompetitionPublishFields(
      {
        ...completeForm(),
        registrationStartAt: "",
        eventStartAt: "",
        eventEndAt: "",
      },
      "id",
    );

    expect(missing).toEqual(["Pendaftaran mulai", "Acara mulai", "Acara berakhir"]);
  });

  it("names Lokasi when no location is chosen", () => {
    const missing = getMissingCompetitionPublishFields({ ...completeForm(), location: "" }, "id");

    expect(missing).toEqual(["Lokasi"]);
  });

  it("treats a whitespace-only title as missing and an empty description as allowed", () => {
    const values = { ...completeForm(), title: " ", description: "\n" };

    expect(getMissingCompetitionPublishFields(values, "id")).toEqual(["Judul"]);
  });
});
