// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  DEIDENTIFIED_DISPLAY_NAME,
  DEIDENTIFIED_INSTITUTION_NAME,
  DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON,
  DEIDENTIFIED_SUSPENSION_REASON,
  DEIDENTIFIED_TEXT,
} from "@/server/accounts/deidentified-identity";
import { shownStoredText } from "./shown-stored-text";

const STORED_TEXTS = [
  [DEIDENTIFIED_DISPLAY_NAME, "Akun dihapus", "Deleted account"],
  [DEIDENTIFIED_INSTITUTION_NAME, "Institusi dihapus", "Deleted institution"],
  [DEIDENTIFIED_TEXT, "[dihapus]", "[deleted]"],
  [
    DEIDENTIFIED_SUSPENSION_REASON,
    "Akun dihapus atas permintaan pemilik",
    "Account deleted at the request of its owner",
  ],
  [
    DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON,
    "Pemilik akun meminta penghapusan data",
    "The account owner asked for the data to be deleted",
  ],
] as const;

describe("the shown form of a stored text", () => {
  it.each(STORED_TEXTS)("words %s in both languages", (stored, indonesian, english) => {
    expect(stored).toBe(indonesian);
    expect(shownStoredText(stored, "id")).toBe(indonesian);
    expect(shownStoredText(stored, "en")).toBe(english);
  });

  it.each(["id", "en"] as const)("keeps any other value as it is in %s", (language) => {
    expect(shownStoredText("Rina Wulandari", language)).toBe("Rina Wulandari");
    expect(shownStoredText("Akun dihapus kemarin", language)).toBe("Akun dihapus kemarin");
    expect(shownStoredText("", language)).toBe("");
  });
});
