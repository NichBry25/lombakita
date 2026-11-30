import { describe, expect, it } from "vitest";
import { teamNamePhrase } from "./team-name-phrase";

describe("teamNamePhrase", () => {
  it("keeps a name that starts with Tim and adds tim to any other", () => {
    expect(teamNamePhrase("Uji Lokal")).toBe("tim Uji Lokal");
    expect(teamNamePhrase("Tim Uji Lokal")).toBe("Tim Uji Lokal");
    expect(teamNamePhrase("tim kecil")).toBe("tim kecil");
    expect(teamNamePhrase("Timur Jaya")).toBe("tim Timur Jaya");
  });
});
