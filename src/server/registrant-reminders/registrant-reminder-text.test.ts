// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatWib } from "@/lib/dates/date-format";
import {
  registrantReminderBody,
  registrantReminderSubject,
  registrantReminderTitle,
} from "./registrant-reminder-text";

describe("registrantReminderTitle", () => {
  it("titles each kind", () => {
    expect(registrantReminderTitle("submission_three_days", "id")).toBe(
      "Batas pengumpulan karya 3 hari lagi",
    );
    expect(registrantReminderTitle("submission_one_day", "id")).toBe(
      "Batas pengumpulan karya besok",
    );
    expect(registrantReminderTitle("event_start_one_day", "id")).toBe("Lomba dimulai besok");
  });
});

describe("registrantReminderSubject", () => {
  it("puts the competition after the title in the subject", () => {
    expect(registrantReminderSubject("submission_one_day", "Olimpiade Sains Nasional", "id")).toBe(
      "Batas pengumpulan karya besok · Olimpiade Sains Nasional",
    );
  });
});

describe("registrantReminderBody", () => {
  const dueFor = new Date("2090-12-10T10:00:00.000Z");

  it("names the cabang and the date and time", () => {
    const body = registrantReminderBody({
      competitionTitle: "Olimpiade Sains Nasional",
      cabangTitle: "Biologi",
      dueFor,
      hasTime: true,
      language: "id",
    });

    expect(body).toBe(`Olimpiade Sains Nasional · Biologi: ${formatWib(dueFor, "longDateTime")}.`);
    expect(body).toContain("10 Desember 2090");
  });

  it("names no cabang when it is given none", () => {
    const body = registrantReminderBody({
      competitionTitle: "Olimpiade Sains Nasional",
      cabangTitle: null,
      dueFor,
      hasTime: true,
      language: "id",
    });

    expect(body).toBe(`Olimpiade Sains Nasional: ${formatWib(dueFor, "longDateTime")}.`);
  });

  it("shows the date alone for a date-only deadline", () => {
    const body = registrantReminderBody({
      competitionTitle: "Olimpiade Sains Nasional",
      cabangTitle: null,
      dueFor: new Date("2090-12-10T16:59:00.000Z"),
      hasTime: false,
      language: "id",
    });

    expect(body).toBe("Olimpiade Sains Nasional: 10 Desember 2090.");
  });
});
