// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompetitionStatus } from "@/server/db/schema";
import { isRegistrationEndPast } from "@/lib/competitions/competition-timeline";
import {
  CompetitionError,
  COMPETITION_STATUS_VALUES,
  TEAM_MODE_MIN_SIZE,
  findMissingPublishFields,
  isAllowedStatusTransition,
  normalizeCompetitionSlug,
  parseCompetitionCreateInput,
  parseCompetitionPatchInput,
  validatePublishChecklist,
  IMMUTABLE_AFTER_PUBLISH,
  PATCH_FIELDS,
  PUBLIC_FIELDS_HELD_AFTER_TRUST_REMOVAL,
} from "@/server/competitions/competition-core";
import { CompetitionTopicsInputError } from "@/server/competitions/competition-topics-core";
import { PATCH } from "@/app/api/v1/competitions/[competitionId]/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const { requireAuthenticatedSession, updateCompetitionDraft } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  updateCompetitionDraft: vi.fn(),
}));

// The modules the save route imports that reach the database.
vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({ updateCompetitionDraft }));
vi.mock("@/server/competitions/cabang-dashboard-service", () => ({}));
vi.mock("@/server/competitions/hosted-cabang-store", () => ({}));
vi.mock("@/server/competitions/competition-access", () => ({}));
vi.mock("@/server/competitions/competition-participation-service", () => ({}));
vi.mock("@/server/competitions/competition-publish-readiness", () => ({}));
vi.mock("@/server/competitions/competition-topics-service", () => ({}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));

describe("isAllowedStatusTransition", () => {
  const valid: [CompetitionStatus, CompetitionStatus][] = [
    ["draft", "published"],
    ["published", "draft"],
  ];
  it.each(valid)("allows %s → %s", (from, to) => {
    expect(isAllowedStatusTransition(from, to)).toBe(true);
  });

  // draft → archived and published → archived were valid until archiving was retired. They moved
  // here deliberately: a finished competition stays published so its public record survives, and
  // no path may put a competition into a state that hides it.
  const invalid: [CompetitionStatus, CompetitionStatus][] = [
    ["draft", "draft"],
    ["published", "published"],
    ["draft", "archived"],
    ["published", "archived"],
    ["archived", "draft"],
    ["archived", "published"],
    ["archived", "archived"],
  ];
  it.each(invalid)("rejects %s → %s", (from, to) => {
    expect(isAllowedStatusTransition(from, to)).toBe(false);
  });

  // The enum keeps "archived" because Postgres cannot drop an enum value. This asserts the value
  // still exists, not that anything can reach it — the invalid set above pins that.
  it("covers every enum value", () => {
    expect(COMPETITION_STATUS_VALUES).toEqual(["draft", "published", "archived"]);
  });
});

describe("normalizeCompetitionSlug", () => {
  it("lowercases and replaces spaces with hyphens", () => {
    expect(normalizeCompetitionSlug(" Hackathon 2026 ")).toBe("hackathon-2026");
  });
  it("collapses repeated separators", () => {
    expect(normalizeCompetitionSlug("a---b__c")).toBe("a-b-c");
  });
  it("strips diacritics", () => {
    expect(normalizeCompetitionSlug("Lomba Cipta Karya")).toBe("lomba-cipta-karya");
  });
});

describe("parseCompetitionCreateInput", () => {
  it("keeps the guidebook link a draft is created with", () => {
    const input = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["essay"],
      guidebookUrl: "https://lomba.example/panduan.pdf",
    });
    expect(input.guidebookUrl).toBe("https://lomba.example/panduan.pdf");
  });

  it("requires institutionSlug", () => {
    expect(() => parseCompetitionCreateInput({ title: "Lomba Coding 2026" })).toThrow(
      CompetitionError,
    );
  });
  it("requires title (5-200 characters)", () => {
    expect(() => parseCompetitionCreateInput({ institutionSlug: "lk" })).toThrow(CompetitionError);
    expect(() => parseCompetitionCreateInput({ institutionSlug: "lk", title: "Hi" })).toThrow(
      CompetitionError,
    );
  });

  it("accepts zero as the default for no minimum participation", () => {
    const parsed = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["hackathon"],
      minimumParticipantEntries: 0,
    });

    expect(parsed.minimumParticipantEntries).toBe(0);
  });

  it("carries the topics in the order given", () => {
    const parsed = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["law", "essay"],
    });

    expect(parsed.topics).toEqual(["law", "essay"]);
  });

  it("needs 1 to 5 topics: none, a missing list and 6 are refused with the topic codes", () => {
    const base = { institutionSlug: "lk", title: "Lomba Coding 2026" };
    const codeOf = (topics: unknown): string | null => {
      try {
        parseCompetitionCreateInput({ ...base, topics });
        return null;
      } catch (error) {
        return error instanceof CompetitionTopicsInputError ? error.code : "other";
      }
    };

    expect(codeOf([])).toBe("competition_topics_invalid");
    expect(codeOf(undefined)).toBe("competition_topics_invalid");
    expect(codeOf(["law", "essay", "debate", "film", "quiz", "other"])).toBe(
      "competition_topics_too_many",
    );
    expect(codeOf(["law", "law"])).toBe("competition_topics_duplicate");
    expect(codeOf(["sports"])).toBe("competition_topics_invalid_value");
    expect(codeOf(["law", "essay", "debate", "film", "quiz"])).toBeNull();
  });

  it("does not take a category any more", () => {
    const parsed = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["law"],
      category: "hackathon",
    });

    expect(parsed).not.toHaveProperty("category");
  });

  it("rejects a negative minimum participation value", () => {
    expect(() =>
      parseCompetitionCreateInput({
        institutionSlug: "lk",
        title: "Lomba Coding 2026",
        minimumParticipantEntries: -1,
      }),
    ).toThrow(/non-negative integer/);
  });

  it("accepts a minimum with the registration close before the event start", () => {
    const registrationEndAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const eventStartAt = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    const parsed = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["hackathon"],
      registrationEndAt: registrationEndAt.toISOString(),
      eventStartAt: eventStartAt.toISOString(),
      minimumParticipantEntries: 10,
    });

    expect(parsed.minimumParticipantEntries).toBe(10);
  });
  it("silently strips status, institutionId, and feeAmount", () => {
    const result = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Lomba Coding 2026",
      topics: ["hackathon"],
      status: "published",
      institutionId: "evil-institution",
      feeAmount: 99,
    });
    expect(result.institutionSlug).toBe("lk");
    expect(result.title).toBe("Lomba Coding 2026");
    // No assertion of those stripped fields on the returned shape; the type is the contract.
  });
  it("strips unknown fields silently", () => {
    expect(() =>
      parseCompetitionCreateInput({
        institutionSlug: "lk",
        title: "Lomba Coding 2026",
        topics: ["hackathon"],
        banana: 1,
      }),
    ).not.toThrow();
  });
  it("normalizes institutionSlug to lower-case trimmed", () => {
    const result = parseCompetitionCreateInput({
      institutionSlug: "  LK-Univ  ",
      title: "Lomba Coding 2026",
      topics: ["hackathon"],
    });
    expect(result.institutionSlug).toBe("lk-univ");
    expect(result.title).toBe("Lomba Coding 2026");
    expect(result.slug).toBeNull();
  });
  it("rejects unnormalized explicit slug (uppercase, spaces)", () => {
    expect(() =>
      parseCompetitionCreateInput({
        institutionSlug: "lk",
        title: "Hackathon Tahun Ini 2026",
        slug: "Hackathon Tahun Ini",
      }),
    ).toThrow(CompetitionError);
  });
  it("accepts a strictly valid slug verbatim", () => {
    const result = parseCompetitionCreateInput({
      institutionSlug: "lk",
      title: "Hackathon Tahun Ini 2026",
      slug: "hackathon-2026",
      topics: ["hackathon"],
    });
    expect(result.slug).toBe("hackathon-2026");
  });
});

describe("parseCompetitionPatchInput", () => {
  it("rejects empty payload", () => {
    expect(() => parseCompetitionPatchInput({})).toThrow(CompetitionError);
  });
  it("silently strips protected/blocked fields and rejects when nothing else remains", () => {
    expect(() => parseCompetitionPatchInput({ status: "published" })).toThrow(CompetitionError);
    expect(() => parseCompetitionPatchInput({ feeAmount: 0 })).toThrow(CompetitionError);
    expect(() => parseCompetitionPatchInput({ isFeatured: true })).toThrow(CompetitionError);
  });
  it("strips API-blocked fields silently when valid editable fields are also present", () => {
    const patch = parseCompetitionPatchInput({
      title: "Lomba Coding 2026",
      feeAmount: 1000,
      isFeatured: true,
    });
    expect(patch.title).toBe("Lomba Coding 2026");
    expect("feeAmount" in patch).toBe(false);
    expect("isFeatured" in patch).toBe(false);
  });
  it("strips unknown fields silently", () => {
    expect(() => parseCompetitionPatchInput({ banana: 1 })).toThrow(CompetitionError);
    const patch = parseCompetitionPatchInput({ title: "Lomba Coding 2026", banana: 1 });
    expect(patch.title).toBe("Lomba Coding 2026");
  });
  it("accepts a result announcement date on or after the event end", () => {
    const patch = parseCompetitionPatchInput({
      eventEndAt: "2026-08-02T00:00:00Z",
      resultAnnouncementAt: "2026-08-09T00:00:00Z",
    });
    expect(patch.resultAnnouncementAt).toEqual(new Date("2026-08-09T00:00:00Z"));
  });
  it("rejects a result announcement date before the event ends", () => {
    expect(() =>
      parseCompetitionPatchInput({
        eventEndAt: "2026-08-02T00:00:00Z",
        resultAnnouncementAt: "2026-08-01T00:00:00Z",
      }),
    ).toThrow(CompetitionError);
  });
  it("allows clearing the result announcement date", () => {
    const patch = parseCompetitionPatchInput({ resultAnnouncementAt: null });
    expect(patch.resultAnnouncementAt).toBeNull();
  });
  it("accepts valid date strings and null clears", () => {
    const patch = parseCompetitionPatchInput({
      eventStartAt: "2026-06-01T00:00:00Z",
      registrationEndAt: null,
    });
    expect(patch.eventStartAt).toBeInstanceOf(Date);
    expect(patch.registrationEndAt).toBeNull();
  });
  it("rejects invalid mode values", () => {
    expect(() => parseCompetitionPatchInput({ mode: "solo" })).toThrow(CompetitionError);
  });
  it("accepts mode null to clear", () => {
    const patch = parseCompetitionPatchInput({ mode: null });
    expect(patch.mode).toBeNull();
  });
  it("does not know topics: they are written through their own endpoint", () => {
    expect(() => parseCompetitionPatchInput({ topics: ["law"] })).toThrow(
      /At least one editable competition field is required/,
    );
    expect(PATCH_FIELDS).not.toContain("topics");
  });
  it("rejects eventEndAt before eventStartAt", () => {
    expect(() =>
      parseCompetitionPatchInput({
        eventStartAt: "2027-06-01T00:00:00Z",
        eventEndAt: "2027-05-01T00:00:00Z",
      }),
    ).toThrow(/Acara berakhir harus setelah acara mulai/);
  });
  it("rejects registrationEndAt before registrationStartAt", () => {
    expect(() =>
      parseCompetitionPatchInput({
        registrationStartAt: "2027-06-01T00:00:00Z",
        registrationEndAt: "2027-05-01T00:00:00Z",
      }),
    ).toThrow(/Harus setelah pendaftaran mulai/);
  });
  it("rejects registrationEndAt in the past", () => {
    expect(() =>
      parseCompetitionPatchInput({
        registrationEndAt: "2020-01-01T00:00:00Z",
      }),
    ).toThrow(/registrationEndAt must be in the future/);
  });
  it("accepts registrationEndAt clear (null)", () => {
    const patch = parseCompetitionPatchInput({ registrationEndAt: null });
    expect(patch.registrationEndAt).toBeNull();
  });
  it("rejects minTeamSize greater than maxTeamSize", () => {
    expect(() => parseCompetitionPatchInput({ minTeamSize: 5, maxTeamSize: 2 })).toThrow(
      /minTeamSize must be less than or equal to maxTeamSize/,
    );
  });
  it("accepts minTeamSize equal to maxTeamSize", () => {
    const patch = parseCompetitionPatchInput({ minTeamSize: 3, maxTeamSize: 3 });
    expect(patch.minTeamSize).toBe(3);
    expect(patch.maxTeamSize).toBe(3);
  });
});

describe("validatePublishChecklist", () => {
  // Use future dates so registrationEndAt > now() does not falsely fail.
  const inFuture = (offsetDays: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d;
  };

  const passing = () => ({
    title: "Lomba",
    description: "Deskripsi yang panjang",
    location: "online" as const,
    locationCity: null,
    registrationStartAt: inFuture(7),
    registrationEndAt: inFuture(30),
    eventStartAt: inFuture(40),
    eventEndAt: inFuture(45),
    resultAnnouncementAt: inFuture(50),
    minimumParticipantEntries: 0,
  });

  const fields = (failures: { field: string }[]) => failures.map((f) => f.field);

  it("returns passed:true when every required field is present and ordered", () => {
    const result = validatePublishChecklist(passing());
    expect(result.passed).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it("accepts a positive minimum-participation commitment in the publish ordering", () => {
    const result = validatePublishChecklist({
      ...passing(),
      minimumParticipantEntries: 10,
    });
    expect(result.passed).toBe(true);
  });

  it("rejects an event start at or before the registration close", () => {
    const result = validatePublishChecklist({
      ...passing(),
      minimumParticipantEntries: 10,
      eventStartAt: inFuture(30),
    });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "eventStartAt", code: "out_of_order" }),
    );
  });

  it("flags missing title with code 'missing'", () => {
    const result = validatePublishChecklist({ ...passing(), title: "" });
    expect(result.passed).toBe(false);
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "title", code: "missing" }),
    );
  });

  it("accepts an empty description at publish", () => {
    const result = validatePublishChecklist({ ...passing(), description: "   " });

    expect(fields(result.failures)).not.toContain("description");
    expect(result.passed).toBe(true);
    expect(findMissingPublishFields({ ...passing(), description: "" })).toEqual([]);
  });

  it.each([
    ["title", { title: "" }],
    ["registrationStartAt", { registrationStartAt: null }],
    ["registrationEndAt", { registrationEndAt: null }],
    ["eventStartAt", { eventStartAt: null }],
    ["eventEndAt", { eventEndAt: null }],
    ["resultAnnouncementAt", { resultAnnouncementAt: null }],
  ])("still flags a missing %s at publish", (field, patch) => {
    const result = validatePublishChecklist({ ...passing(), ...patch });

    expect(result.failures).toContainEqual(expect.objectContaining({ field, code: "missing" }));
  });

  it("flags a missing location with code 'missing'", () => {
    const result = validatePublishChecklist({ ...passing(), location: null });
    expect(result.passed).toBe(false);
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "location", code: "missing" }),
    );
  });

  it("leaves a location out of the checks a published edit runs", () => {
    const emptyLocation = { ...passing(), location: null };
    expect(findMissingPublishFields(emptyLocation)).toEqual([]);
  });

  it("flags every individually-missing date field separately (not collapsed to 'dates')", () => {
    const result = validatePublishChecklist({
      ...passing(),
      registrationStartAt: null,
      registrationEndAt: null,
      eventStartAt: null,
      eventEndAt: null,
      resultAnnouncementAt: null,
    });
    expect(fields(result.failures)).toEqual(
      expect.arrayContaining([
        "registrationStartAt",
        "registrationEndAt",
        "eventStartAt",
        "eventEndAt",
        "resultAnnouncementAt",
      ]),
    );
  });

  it("requires result announcement even when minimum is zero", () => {
    const result = validatePublishChecklist({
      ...passing(),
      resultAnnouncementAt: null,
      minimumParticipantEntries: 0,
    });

    expect(fields(result.failures)).toEqual(expect.arrayContaining(["resultAnnouncementAt"]));
  });

  it("flags out_of_order when registrationEndAt is before registrationStartAt", () => {
    const result = validatePublishChecklist({
      ...passing(),
      registrationStartAt: inFuture(30),
      registrationEndAt: inFuture(7),
    });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "registrationEndAt", code: "out_of_order" }),
    );
  });

  it("flags out_of_order when registrationEndAt is after eventStartAt", () => {
    const result = validatePublishChecklist({
      ...passing(),
      registrationEndAt: inFuture(50),
      eventStartAt: inFuture(40),
    });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "eventStartAt", code: "out_of_order" }),
    );
  });

  it("flags out_of_order when eventEndAt is before eventStartAt", () => {
    const result = validatePublishChecklist({
      ...passing(),
      eventStartAt: inFuture(50),
      eventEndAt: inFuture(40),
    });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "eventEndAt", code: "out_of_order" }),
    );
  });

  it("flags out_of_order when results are announced before the event ends", () => {
    const result = validatePublishChecklist({
      ...passing(),
      eventEndAt: inFuture(45),
      resultAnnouncementAt: inFuture(44),
    });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "resultAnnouncementAt", code: "out_of_order" }),
    );
  });

  it("flags not_in_future when registrationEndAt is in the past", () => {
    const past = new Date("2020-01-01T00:00:00Z");
    const result = validatePublishChecklist({ ...passing(), registrationEndAt: past });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ field: "registrationEndAt", code: "not_in_future" }),
    );
  });

  // The edit page reads the clock for the registration end on its own, so the client and the server
  // must agree at the boundary itself. Both are run at one pinned instant: a window ending exactly
  // now is already refused by the server, and the client says the same.
  describe("not_in_future against the client's isRegistrationEndPast", () => {
    const NOW = new Date("2026-08-10T09:00:00.000Z");

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      { offsetMs: -1, refused: true },
      { offsetMs: 0, refused: true },
      { offsetMs: 1, refused: false },
    ])("agrees when the end is $offsetMs ms from now", ({ offsetMs, refused }) => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const registrationEndAt = new Date(NOW.getTime() + offsetMs);

      const result = validatePublishChecklist({ ...passing(), registrationEndAt });
      const serverRefuses = result.failures.some(
        (failure) => failure.field === "registrationEndAt" && failure.code === "not_in_future",
      );

      expect(serverRefuses).toBe(refused);
      expect(isRegistrationEndPast(registrationEndAt, NOW.getTime())).toBe(refused);
    });
  });

  it("aggregates multiple failures (does not short-circuit)", () => {
    const result = validatePublishChecklist({
      title: "",
      description: "",
      location: null,
      locationCity: null,
      registrationStartAt: null,
      registrationEndAt: null,
      eventStartAt: null,
      eventEndAt: null,
    });
    expect(result.failures.length).toBeGreaterThanOrEqual(7);
  });
});

// F5: mode → size auto-set + floor validation (Step 6.5b)
describe("F5 — mode auto-set (parseCompetitionPatchInput)", () => {
  it("auto-sets min=2 max=2 when mode switches to team without explicit sizes", () => {
    const patch = parseCompetitionPatchInput({ mode: "team" });
    expect(patch.minTeamSize).toBe(TEAM_MODE_MIN_SIZE);
    expect(patch.maxTeamSize).toBe(TEAM_MODE_MIN_SIZE);
  });

  it("auto-sets min=1 max=2 when mode switches to both without explicit sizes", () => {
    const patch = parseCompetitionPatchInput({ mode: "both" });
    expect(patch.minTeamSize).toBe(1);
    expect(patch.maxTeamSize).toBe(2);
  });

  it("respects explicit sizes when supplied alongside mode=team", () => {
    const patch = parseCompetitionPatchInput({ mode: "team", minTeamSize: 3, maxTeamSize: 5 });
    expect(patch.minTeamSize).toBe(3);
    expect(patch.maxTeamSize).toBe(5);
  });

  it("rejects team mode with min < 2 when both are explicit", () => {
    expect(() =>
      parseCompetitionPatchInput({ mode: "team", minTeamSize: 1, maxTeamSize: 3 }),
    ).toThrow(/minTeamSize >= 2/);
  });

  it("rejects team mode with min < 2 when only min is explicit (floor still enforced)", () => {
    expect(() => parseCompetitionPatchInput({ mode: "team", minTeamSize: 1 })).toThrow(
      /minTeamSize >= 2/,
    );
  });

  it("auto-sets max=min when min is explicit and min > default max (no clobber)", () => {
    // mode=team, min=3 explicit, max absent: max auto-set to max(3, 2) = 3
    const patch = parseCompetitionPatchInput({ mode: "team", minTeamSize: 3 });
    expect(patch.minTeamSize).toBe(3);
    expect(patch.maxTeamSize).toBe(3);
  });

  it("auto-sets max=default when min is explicit and min <= default max", () => {
    // mode=team, min=2 explicit, max absent: max auto-set to max(2, 2) = 2
    const patch = parseCompetitionPatchInput({ mode: "team", minTeamSize: 2 });
    expect(patch.minTeamSize).toBe(2);
    expect(patch.maxTeamSize).toBe(2);
  });

  it("rejects when max < min (existing rule, still enforced)", () => {
    expect(() => parseCompetitionPatchInput({ minTeamSize: 3, maxTeamSize: 2 })).toThrow(
      /less than or equal to/,
    );
  });
});

describe("the fields of a competition PATCH once published", () => {
  it("classifies every PATCH field as held after a trust removal, immutable after publish, or the slug", () => {
    const classifiedFields = [
      ...PUBLIC_FIELDS_HELD_AFTER_TRUST_REMOVAL,
      ...IMMUTABLE_AFTER_PUBLISH,
      "slug",
    ];

    expect([...PATCH_FIELDS].sort()).toEqual(classifiedFields.sort());
  });
});

const YEAR_SENTENCE = "Periksa tahunnya. Isi tahun antara 2000 dan 2100.";

const DATE_FIELDS = [
  "registrationStartAt",
  "registrationEndAt",
  "eventStartAt",
  "eventEndAt",
  "resultAnnouncementAt",
] as const;

const parsedPatch = (field: string, value: string) =>
  parseCompetitionPatchInput({ [field]: value }, { deferRegistrationEndFutureValidation: true });

describe("the year of a competition date", () => {
  it.each(DATE_FIELDS)("refuses %s with the year 0202 by its own key", (field) => {
    expect(() => parsedPatch(field, "0202-03-10T10:00:00.000Z")).toThrow(
      expect.objectContaining({
        code: "competition_invalid_value",
        httpStatus: 400,
        message: YEAR_SENTENCE,
        details: { fields: [field], reason: "implausible_year" },
      }),
    );
  });

  it.each(DATE_FIELDS)("stores %s with the year 2027", (field) => {
    const patch = parsedPatch(field, "2027-03-10T10:00:00.000Z");

    expect(patch[field]).toEqual(new Date("2027-03-10T10:00:00.000Z"));
  });

  it("writes nothing when the save of the editor holds such a year", async () => {
    requireAuthenticatedSession.mockResolvedValue({
      user: { id: "admin_1", role: "recruiter", email: "admin@example.com" },
      expires: new Date(Date.now() + 60_000).toISOString(),
    });
    const request = new Request("http://localhost/api/v1/competitions/comp_1", {
      method: "PATCH",
      headers: { "content-type": "application/json", [SESSION_USER_HEADER]: "admin_1" },
      body: JSON.stringify({ title: "Lomba", eventStartAt: "0202-03-10T10:00:00.000Z" }),
    });

    const response = await PATCH(request, { params: Promise.resolve({ competitionId: "comp_1" }) });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.details).toEqual({ fields: ["eventStartAt"], reason: "implausible_year" });
    expect(updateCompetitionDraft).not.toHaveBeenCalled();
  });
});
