import { describe, expect, it } from "vitest";
import { PROOF_STATUS_TONES } from "./proof-display";

describe("the tone of a proof status", () => {
  it("gives a rejected proof a tone no waiting proof has", () => {
    expect(PROOF_STATUS_TONES.rejected).toBe("cancelled");
    expect(PROOF_STATUS_TONES.rejected).not.toBe(PROOF_STATUS_TONES.pending_review);
  });
});
