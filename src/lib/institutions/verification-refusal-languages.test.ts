// @vitest-environment node

import { describe, expect, it } from "vitest";
import { VERIFICATION_REFUSAL_WORDS } from "@/lib/language/words/verification-refusal-words";
import { VERIFICATION_REFUSAL_COPY } from "./verification-refusal-copy";

const { id, en } = VERIFICATION_REFUSAL_WORDS;

describe("the refusals of the verification page next to the sentences staff read", () => {
  it.each([
    ["staff", "institution_tick_path_a_closed:staff"],
    ["automatic", "institution_tick_path_a_closed:automatic"],
  ] as const)("reads the closure by %s from the staff copy in Indonesian", (cause, key) => {
    expect(id.closures[cause]).toBe(VERIFICATION_REFUSAL_COPY[key]);
  });

  it.each([
    "institution_tick_live_paid_competition",
    "institution_name_proof_needs_documents",
  ] as const)("reads %s from the staff copy in Indonesian", (code) => {
    expect(id.refusals[code]).toBe(VERIFICATION_REFUSAL_COPY[code]);
  });

  // The closure sentences are changed for another workspace and for a personal one by replacing
  // these pieces, so a piece that no sentence holds would change nothing.
  it.each([
    ["id", id],
    ["en", en],
  ] as const)("holds both replaced pieces in each closure sentence of %s", (_language, words) => {
    for (const sentence of Object.values(words.closures)) {
      expect(sentence.startsWith(words.thisWorkspaceSubject)).toBe(true);
      expect(sentence.endsWith(words.closureRemedy)).toBe(true);
    }
  });

  it("answers the same codes and documents in both languages", () => {
    expect(Object.keys(en.refusals)).toEqual(Object.keys(id.refusals));
    expect(Object.keys(en.documentNames)).toEqual(Object.keys(id.documentNames));
    expect(en.documentNames.ktp).toBe("KTP (identity card)");
  });
});
