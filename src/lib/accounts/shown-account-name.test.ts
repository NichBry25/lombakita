// @vitest-environment node

import { describe, expect, it } from "vitest";
import { DELETED_ACCOUNT_WORDS } from "@/lib/language/words/deleted-account-words";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { shownAccountName } from "./shown-account-name";

describe("the shown name of an account", () => {
  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("words the stored name of a deleted account in %s", (language, shown) => {
    expect(shownAccountName(DEIDENTIFIED_DISPLAY_NAME, language)).toBe(shown);
  });

  it.each(["id", "en"] as const)("keeps any other name as it is in %s", (language) => {
    expect(shownAccountName("Rina Wulandari", language)).toBe("Rina Wulandari");
  });

  it("is told apart by the name the server writes", () => {
    expect(DEIDENTIFIED_DISPLAY_NAME).toBe(DELETED_ACCOUNT_WORDS.id.name);
    expect(DEIDENTIFIED_DISPLAY_NAME).toBe("Akun dihapus");
  });
});
