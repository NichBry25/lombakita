import { describe, expect, it } from "vitest";
import { shownTakedownReasonOf } from "./shown-takedown-reason";

describe("the reason a repost was taken down", () => {
  it.each([
    ["Diturunkan atas permintaan penyelenggara.", "Taken down at the request of the organizer."],
    [
      "Diturunkan oleh pengunggah.",
      "Taken down by the person who posted it or by a manager of the same institution.",
    ],
    ["Pemilik institusi menghapus akunnya.", "The account of the institution's owner was deleted."],
  ])("that the server stored as %s is shown in the language of the reader", (stored, english) => {
    expect(shownTakedownReasonOf(stored, "id")).toBe(stored);
    expect(shownTakedownReasonOf(stored, "en")).toBe(english);
  });

  it("that a person typed stays as it is", () => {
    expect(shownTakedownReasonOf("Poster salah", "id")).toBe("Poster salah");
    expect(shownTakedownReasonOf("Poster salah", "en")).toBe("Poster salah");
  });
});
