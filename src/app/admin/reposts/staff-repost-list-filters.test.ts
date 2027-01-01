import { describe, expect, it } from "vitest";
import {
  readStaffRepostListFilters,
  staffRepostListHref,
  type StaffRepostListFilters,
} from "./staff-repost-list-filters";

const NO_FILTERS: StaffRepostListFilters = { q: "", status: "", origin: "", pageSize: 20 };

describe("the filters of the staff repost list, read from the address", () => {
  it("reads the text, the status, the origin and the rows", () => {
    const filters = readStaffRepostListFilters(
      { q: " biologi ", status: "tayang", asal: "staf", baris: "5" },
      "all",
    );

    expect(filters).toEqual({ q: "biologi", status: "live", origin: "staff", pageSize: 5 });
  });

  it.each([
    ["draf", "draft"],
    ["tayang", "live"],
    ["ditutup", "closed"],
    ["diturunkan", "takenDown"],
    ["diklaim", "claimed"],
  ])("reads status=%s as %s", (value, status) => {
    expect(readStaffRepostListFilters({ status: value }, "all").status).toBe(status);
  });

  it.each([
    ["instagram", "instagram"],
    ["staf", "staff"],
  ])("reads asal=%s as %s", (value, origin) => {
    expect(readStaffRepostListFilters({ asal: value }, "all").origin).toBe(origin);
  });

  it("counts an unknown status and asal as none", () => {
    const filters = readStaffRepostListFilters(
      { status: "live", asal: "staff", baris: "7" },
      "all",
    );

    expect(filters).toEqual(NO_FILTERS);
  });

  it("takes the first value of a repeated key", () => {
    const filters = readStaffRepostListFilters(
      { q: ["satu", "dua"], status: ["draf", "tayang"], asal: ["staf", "instagram"] },
      "all",
    );

    expect(filters).toMatchObject({ q: "satu", status: "draft", origin: "staff" });
  });

  it("cuts a text over 100 characters", () => {
    const filters = readStaffRepostListFilters({ q: "a".repeat(140) }, "all");

    expect(filters.q).toBe("a".repeat(100));
  });

  it.each(["awaiting_review", "incomplete"] as const)(
    "reads no status and no asal in the view %s",
    (view) => {
      const filters = readStaffRepostListFilters(
        { q: "biologi", status: "tayang", asal: "staf" },
        view,
      );

      expect(filters).toEqual({ ...NO_FILTERS, q: "biologi" });
    },
  );
});

describe("the address of a view of the staff repost list", () => {
  it("leaves out the defaults", () => {
    expect(staffRepostListHref("all", NO_FILTERS)).toBe("/admin/reposts");
    expect(staffRepostListHref("incomplete", NO_FILTERS)).toBe("/admin/reposts/kurang-lengkap");
  });

  it("names every filter that is set, and the chosen rows", () => {
    const href = staffRepostListHref("all", {
      q: "biologi",
      status: "takenDown",
      origin: "instagram",
      pageSize: 50,
    });

    expect(href).toBe("/admin/reposts?q=biologi&status=diturunkan&asal=instagram&baris=50");
  });

  it("opens the view it is asked for", () => {
    const href = staffRepostListHref("awaiting_review", { ...NO_FILTERS, q: "sains" });

    expect(href).toBe("/admin/reposts/perlu-ditinjau?q=sains");
  });
});
