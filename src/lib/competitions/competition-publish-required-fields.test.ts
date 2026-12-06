import { describe, expect, it } from "vitest";
import { getMissingCompetitionPublishFields } from "./competition-publish-required-fields";

const completeForm = () => ({
  title: "Lomba Inovasi",
  description: "Deskripsi kompetisi",
  location: "online",
  registrationStartAt: "2026-08-01T09:00",
  eventStartAt: "2026-08-15T09:00",
  eventEndAt: "2026-08-16T17:00",
});

describe("getMissingCompetitionPublishFields", () => {
  it("allows posting when every required editor field is available", () => {
    expect(getMissingCompetitionPublishFields(completeForm())).toEqual([]);
  });

  it("reports every requested schedule field", () => {
    const missing = getMissingCompetitionPublishFields({
      ...completeForm(),
      registrationStartAt: "",
      eventStartAt: "",
      eventEndAt: "",
    });

    expect(missing).toEqual(["Pendaftaran mulai", "Acara mulai", "Acara berakhir"]);
  });

  it("names Lokasi when no location is chosen", () => {
    const missing = getMissingCompetitionPublishFields({ ...completeForm(), location: "" });

    expect(missing).toEqual(["Lokasi"]);
  });

  it("treats whitespace-only title and description as missing", () => {
    const missing = getMissingCompetitionPublishFields({
      ...completeForm(),
      title: " ",
      description: "\n",
    });

    expect(missing).toEqual(["Judul", "Deskripsi"]);
  });
});
