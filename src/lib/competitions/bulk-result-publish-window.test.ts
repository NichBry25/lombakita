import { describe, expect, it } from "vitest";
import { formatWib } from "@/lib/dates/date-format";
import { bulkPublishWaitMessageOf, hasEventEnded } from "./bulk-result-publish-window";

const END = new Date("2027-01-02T10:00:00.000Z");

describe("hasEventEnded", () => {
  it("has not ended with no end date", () => {
    expect(hasEventEnded(null, new Date("2030-01-01T00:00:00.000Z"))).toBe(false);
  });

  it("has not ended one millisecond before the end", () => {
    expect(hasEventEnded(END, new Date(END.getTime() - 1))).toBe(false);
  });

  it("has not ended at the very instant of the end", () => {
    expect(hasEventEnded(END, new Date(END.getTime()))).toBe(false);
  });

  it("has ended one millisecond after the end", () => {
    expect(hasEventEnded(END, new Date(END.getTime() + 1))).toBe(true);
    expect(hasEventEnded(END.toISOString(), new Date(END.getTime() + 1))).toBe(true);
  });
});

describe("bulkPublishWaitMessageOf", () => {
  it("writes the date of the end in WIB with the time", () => {
    expect(bulkPublishWaitMessageOf(END, "id")).toBe(
      `Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada ${formatWib(END, "longDateTime")}.`,
    );
  });

  it("writes a sentence for a lomba with no end date", () => {
    expect(bulkPublishWaitMessageOf(null, "id")).toBe(
      "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir.",
    );
  });

  it("writes the sentence and the date of the end in English", () => {
    expect(bulkPublishWaitMessageOf(END, "en")).toBe(
      `All results can be published at once after the event ends on ${formatWib(END, "longDateTime", "en")}.`,
    );
    expect(formatWib(END, "longDateTime", "en")).not.toBe(formatWib(END, "longDateTime", "id"));
  });
});
