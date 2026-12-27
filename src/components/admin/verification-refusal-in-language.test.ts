import { describe, expect, it } from "vitest";
import { verificationRefusalIn } from "./verification-refusal-in-language";

const STORED = "Alasan wajib diisi.";

describe("a refusal of a verification", () => {
  it("that the resolver answered is shown in the language of the reader", () => {
    expect(verificationRefusalIn(STORED, "id")).toBe(STORED);
    expect(verificationRefusalIn(STORED, "en")).toBe("A reason is required.");
  });

  it("that no list holds stays as it is", () => {
    expect(verificationRefusalIn("Teks yang diketik", "id")).toBe("Teks yang diketik");
    expect(verificationRefusalIn("Teks yang diketik", "en")).toBe("Teks yang diketik");
  });
});
