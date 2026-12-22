// @vitest-environment node

import { describe, expect, it } from "vitest";
import { organiserHandleOf } from "@/server/instagram-worker/instagram-promo-accounts";

const answerWithHandle = (handle: string) => ({ organizer_instagram_handle: handle });

describe("organiserHandleOf", () => {
  it("reads the organiser's handle without the @ and in lower case", () => {
    expect(organiserHandleOf(answerWithHandle(" @Olimnas.ID "))).toBe("olimnas.id");
  });

  it("treats a promo account, the house account and a malformed handle as no organiser", () => {
    const refused = [
      "infolomba",
      "@InfoLomba",
      "info.lomba.beasiswa",
      "lomba_mahasiswa",
      "info_beasiswa",
      "lombakita.app",
      "",
      "olim nas",
      "a".repeat(31),
    ];
    for (const handle of refused) {
      expect(organiserHandleOf(answerWithHandle(handle))).toBeNull();
    }
    expect(organiserHandleOf({})).toBeNull();
    expect(organiserHandleOf(null)).toBeNull();
  });
});
