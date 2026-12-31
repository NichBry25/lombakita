import { describe, expect, it } from "vitest";
import { organizationEmailMatch } from "@/server/reposts/repost-claim-proof";

describe("organizationEmailMatch", () => {
  it("matches a university email against a subdomain site", () => {
    expect(organizationEmailMatch("ui.ac.id", "https://himti.cs.ui.ac.id")).toBe("ui.ac.id");
  });
});
