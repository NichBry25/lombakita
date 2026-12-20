import { describe, expect, it } from "vitest";
import { groupLinkLine, groupLinksInboxText, type GroupLink } from "@/lib/competitions/group-links";

const WHATSAPP: GroupLink = { url: "https://chat.whatsapp.com/A", description: "Grup WhatsApp" };
const TELEGRAM: GroupLink = { url: "https://t.me/B", description: null };

describe("the group link lines of a notice", () => {
  it("writes a link with its description first and a link alone as its address", () => {
    expect(groupLinkLine(WHATSAPP)).toBe("Grup WhatsApp: https://chat.whatsapp.com/A");
    expect(groupLinkLine(TELEGRAM)).toBe("https://t.me/B");
  });

  it("parts the links of an inbox line with a middle dot in their order", () => {
    expect(groupLinksInboxText([WHATSAPP, TELEGRAM])).toBe(
      "Grup WhatsApp: https://chat.whatsapp.com/A · https://t.me/B",
    );
    expect(groupLinksInboxText([])).toBe("");
  });
});
