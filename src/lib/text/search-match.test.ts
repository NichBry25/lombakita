import { describe, expect, it } from "vitest";
import { fieldsMatchQuery, normalizeSearchText } from "./search-match";

describe("search matching", () => {
  it("reads a slug and a name as the same words", () => {
    expect(normalizeSearchText("Universitas-Indonesia")).toBe("universitas indonesia");
    expect(fieldsMatchQuery(["universitas-indonesia"], "Universitas Indonesia")).toBe(true);
  });

  it("finds a partial word anywhere and needs every typed word in some field", () => {
    expect({
      partial: fieldsMatchQuery(["Universitas Indonesia"], "indo"),
      acrossFields: fieldsMatchQuery(
        ["Olimpiade Sains", "Universitas Indonesia"],
        "olimpiade indonesia",
      ),
      missingWord: fieldsMatchQuery(
        ["Olimpiade Sains", "Universitas Indonesia"],
        "olimpiade gadjah",
      ),
      empty: fieldsMatchQuery(["apa saja", null], "  "),
    }).toEqual({ partial: true, acrossFields: true, missingWord: false, empty: true });
  });
});
