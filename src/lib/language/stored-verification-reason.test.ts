import { describe, expect, it } from "vitest";
import { storedVerificationReasonIn } from "./stored-verification-reason";

const STORED =
  "Ditutup karena staf meminta bukti nama. Bukti nama hanya dapat dikirim lewat dokumen.";

describe("a reason of a verification", () => {
  it("that the server stored is shown in the language of the reader", () => {
    expect(storedVerificationReasonIn(STORED, "id")).toBe(STORED);
    expect(storedVerificationReasonIn(STORED, "en")).toBe(
      "Closed because staff asked for a name proof. A name proof can only be sent through documents.",
    );
  });

  it("that a person typed stays as it is", () => {
    expect(storedVerificationReasonIn("Dokumen buram", "id")).toBe("Dokumen buram");
    expect(storedVerificationReasonIn("Dokumen buram", "en")).toBe("Dokumen buram");
  });
});
