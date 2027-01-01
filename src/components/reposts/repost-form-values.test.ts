import { describe, expect, it } from "vitest";
import { emptyRepostCabang, toRepostCabangRequest } from "@/components/reposts/repost-form-values";

const placeSentFor = (location: string) =>
  toRepostCabangRequest({ ...emptyRepostCabang("Cabang"), location, locationCity: "Bandung" })
    .locationCity;

describe("the place the repost form sends", () => {
  it("is sent as typed for an online lomba, so the save says why it refuses it", () => {
    expect(placeSentFor("online")).toBe("Bandung");
  });

  it("is sent for an offline or hybrid lomba", () => {
    expect(placeSentFor("offline")).toBe("Bandung");
    expect(placeSentFor("hybrid")).toBe("Bandung");
  });
});
