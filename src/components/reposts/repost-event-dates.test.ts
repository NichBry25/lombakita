import { describe, expect, it } from "vitest";
import { withEventDatesAsStage } from "@/components/reposts/repost-event-dates";
import { emptyRepostCabang } from "@/components/reposts/repost-form-values";
import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";

const cabangOn = (eventStartDate: string, eventEndDate: string) => ({
  ...emptyRepostCabang("Cabang"),
  eventStartDate,
  eventEndDate,
});

const datesOf = (cabang: { eventStartDate: string; eventEndDate: string }) => [
  cabang.eventStartDate,
  cabang.eventEndDate,
];

const stageRow = (title: string, startDate: string, endDate: string) => ({
  key: `row-${title}-${startDate}`,
  title,
  startDate,
  endDate,
});

describe("the event dates as a stage row", () => {
  it("moves the dates every cabang holds into one row named Pelaksanaan", () => {
    const shared = cabangOn("2027-12-10", "2027-12-12");

    const { categories, stages } = withEventDatesAsStage([shared, shared], []);

    expect(stages).toMatchObject([
      { title: "Pelaksanaan", startDate: "2027-12-10", endDate: "2027-12-12" },
    ]);
    expect(categories.map(datesOf)).toEqual([
      ["", ""],
      ["", ""],
    ]);
  });

  it("leaves each cabang its own dates when they differ", () => {
    const categories = [cabangOn("2027-12-10", ""), cabangOn("2027-12-11", "")];

    expect(withEventDatesAsStage(categories, [])).toEqual({ categories, stages: [] });
  });

  it("does not add a row of the same name and days twice", () => {
    const held = stageRow("Pelaksanaan", "2027-12-10", "");

    const { categories, stages } = withEventDatesAsStage([cabangOn("2027-12-10", "")], [held]);

    expect(stages).toEqual([held]);
    expect(categories.map(datesOf)).toEqual([["", ""]]);
  });

  it("adds the row beside one of the same name on other days", () => {
    const held = stageRow("Pelaksanaan", "2027-11-01", "");

    const { stages } = withEventDatesAsStage([cabangOn("2027-12-10", "")], [held]);

    expect(stages.map((stage) => stage.startDate)).toEqual(["2027-11-01", "2027-12-10"]);
  });

  it("keeps the dates in the cabang when the list has no room", () => {
    const full = Array.from({ length: MAX_REPOST_STAGES }, (_, at) =>
      stageRow(`Jadwal ${at}`, "2027-11-01", ""),
    );
    const categories = [cabangOn("2027-12-10", "")];

    expect(withEventDatesAsStage(categories, full)).toEqual({ categories, stages: full });
  });
});
