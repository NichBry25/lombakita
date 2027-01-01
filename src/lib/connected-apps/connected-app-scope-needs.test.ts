// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import {
  addNeededScopes,
  dropScopesLeftWithoutNeed,
  isOrganizerScope,
} from "./connected-app-scope-needs";

const ALL: ConnectedAppScope[] = ["repost_details", "competitions_view", "competitions_draft"];

describe("adding the permissions that are needed", () => {
  it.each<[string, ConnectedAppScope[], ConnectedAppScope[]]>([
    ["none", [], []],
    ["the reposts alone", ["repost_details"], ["repost_details"]],
    ["the view alone", ["competitions_view"], ["competitions_view"]],
    ["the draft alone", ["competitions_draft"], ["competitions_view", "competitions_draft"]],
    ["all three", ALL, ALL],
    [
      "the given order",
      ["competitions_draft", "repost_details"],
      ["competitions_view", "competitions_draft", "repost_details"],
    ],
    ["the candidate view alone", ["candidate_view"], ["candidate_view"]],
    ["the save permission alone", ["candidate_saves"], ["candidate_saves"]],
    [
      "the candidate view with the draft alone",
      ["competitions_draft", "candidate_view"],
      ["competitions_view", "competitions_draft", "candidate_view"],
    ],
    ["the candidate view with all three", [...ALL, "candidate_view"], [...ALL, "candidate_view"]],
  ])("answers for %s", (_case, scopes, needed) => {
    expect(addNeededScopes(scopes)).toEqual(needed);
  });
});

describe("dropping the permissions left without what they need", () => {
  it.each<[string, ConnectedAppScope[], ConnectedAppScope[]]>([
    ["none", [], []],
    ["the reposts alone", ["repost_details"], ["repost_details"]],
    ["the view alone", ["competitions_view"], ["competitions_view"]],
    ["the draft alone", ["competitions_draft"], []],
    ["all three", ALL, ALL],
    [
      "the given order",
      ["competitions_draft", "repost_details", "competitions_view"],
      ["competitions_draft", "repost_details", "competitions_view"],
    ],
    ["the candidate view alone", ["candidate_view"], ["candidate_view"]],
    ["the save permission alone", ["candidate_saves"], ["candidate_saves"]],
    [
      "the candidate view with the draft alone",
      ["competitions_draft", "candidate_view"],
      ["candidate_view"],
    ],
    ["the candidate view with all three", [...ALL, "candidate_view"], [...ALL, "candidate_view"]],
  ])("answers for %s", (_case, scopes, kept) => {
    expect(dropScopesLeftWithoutNeed(scopes)).toEqual(kept);
  });
});

describe("the permissions of an organizer", () => {
  it.each<[ConnectedAppScope, boolean]>([
    ["repost_details", false],
    ["competitions_view", true],
    ["competitions_draft", true],
    ["candidate_view", false],
    ["candidate_saves", false],
  ])("answers for %s: %s", (scope, isOrganizers) => {
    expect(isOrganizerScope(scope)).toBe(isOrganizers);
  });
});
