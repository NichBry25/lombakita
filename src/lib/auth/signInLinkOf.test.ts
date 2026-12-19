import { describe, expect, it } from "vitest";
import { SIGN_IN_CHOSEN_PARAM, signInLinkOf } from "@/lib/auth/signInLinkOf";

describe("signInLinkOf", () => {
  it("builds the sign-in address with the encoded return path and the chosen marker", () => {
    expect(signInLinkOf("/competitions/a/b")).toBe(
      "/auth/login?callbackUrl=%2Fcompetitions%2Fa%2Fb&sendiri=1",
    );
  });

  it("names the chosen marker sendiri", () => {
    expect(SIGN_IN_CHOSEN_PARAM).toBe("sendiri");
  });
});
