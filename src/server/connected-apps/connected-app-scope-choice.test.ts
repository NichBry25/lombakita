// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { managesAnInstitution } = vi.hoisted(() => ({ managesAnInstitution: vi.fn() }));

vi.mock("@/server/institution-workspace/managed-institution-check", () => ({
  managesAnInstitution,
}));

import { listGrantedScopes, listShowableScopes } from "./connected-app-scope-choice";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the permissions an account can be offered", () => {
  it("asks about no institution when the organizer permission is not asked", async () => {
    expect(await listShowableScopes("user-1", ["repost_details"])).toEqual(["repost_details"]);
    expect(managesAnInstitution).not.toHaveBeenCalled();
  });

  it("shows an account without an institution the candidate view beside the reposts", async () => {
    managesAnInstitution.mockResolvedValue(false);

    const asked = ["repost_details", "competitions_view", "candidate_view"] as const;

    expect(await listShowableScopes("user-1", asked)).toEqual(["repost_details", "candidate_view"]);
    expect(managesAnInstitution).toHaveBeenCalledTimes(1);
  });

  it("shows and gives the save permission alone to an account without an institution", async () => {
    managesAnInstitution.mockResolvedValue(false);
    const asked = ["candidate_saves"] as const;

    expect(await listShowableScopes("user-1", asked)).toEqual(["candidate_saves"]);
    expect(await listGrantedScopes("user-1", asked, ["candidate_saves"])).toEqual([
      "candidate_saves",
    ]);
  });

  it.each([
    [true, ["repost_details", "competitions_view", "competitions_draft"]],
    [false, ["repost_details"]],
  ])("adds the view to an asked draft, with an institution: %s", async (manages, showable) => {
    managesAnInstitution.mockResolvedValue(manages);

    expect(await listShowableScopes("user-1", ["repost_details", "competitions_draft"])).toEqual(
      showable,
    );
  });

  it.each([
    [true, ["repost_details", "competitions_view"]],
    [false, ["repost_details"]],
  ])("answers for an account that manages an institution: %s", async (manages, showable) => {
    managesAnInstitution.mockResolvedValue(manages);

    expect(await listShowableScopes("user-1", ["repost_details", "competitions_view"])).toEqual(
      showable,
    );
  });
});

describe("the permissions a press gives", () => {
  it.each([
    ["both", ["competitions_view", "repost_details"], ["repost_details", "competitions_view"]],
    ["one of the two", ["competitions_view"], ["competitions_view"]],
    ["a repeated one", ["repost_details", "repost_details"], ["repost_details"]],
    ["an unknown one", ["everything"], []],
    ["none", [], []],
  ])("holds what was asked and ticked: %s", async (_case, ticked, granted) => {
    managesAnInstitution.mockResolvedValue(true);

    const asked = ["repost_details", "competitions_view"] as const;

    expect(await listGrantedScopes("user-1", asked, ticked)).toEqual(granted);
  });

  const ALL = ["repost_details", "competitions_view", "competitions_draft"] as const;

  it.each([
    ["the draft alone", ["competitions_draft"], []],
    ["all", [...ALL], [...ALL]],
  ])("gives a draft only with the view: %s", async (_case, ticked, granted) => {
    managesAnInstitution.mockResolvedValue(true);

    expect(await listGrantedScopes("user-1", ALL, ticked)).toEqual(granted);
  });
});
