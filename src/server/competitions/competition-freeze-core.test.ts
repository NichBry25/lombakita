// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  CompetitionFreezeError,
  liftNeedsDateCheck,
  parseFreezeInput,
  parseLiftInput,
  toCompetitionFreezeErrorResponse,
} from "@/server/competitions/competition-freeze-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";

const NOTE = "Diminta transfer di luar rekening yang tertulis.";

const refusalOf = (action: () => unknown): unknown => {
  try {
    action();
  } catch (error) {
    return error;
  }
  return null;
};

const expectFreezeRefusal = (action: () => unknown, code: string, status: number) => {
  const error = refusalOf(action);
  expect(error).toBeInstanceOf(CompetitionFreezeError);
  expect(error).toMatchObject({ code, status });
};

const expectReportRefusal = (action: () => unknown, code: string, status: number) => {
  const error = refusalOf(action);
  expect(error).toBeInstanceOf(CompetitionReportError);
  expect(error).toMatchObject({ code, status });
};

describe("parseFreezeInput", () => {
  it("parses a freeze decision, the guideline first", () => {
    expect(
      parseFreezeInput({
        reportIds: ["r1"],
        guidelineItem: "tanpa-kata-sandi",
        note: ` ${NOTE} `,
      }),
    ).toEqual({ reportIds: ["r1"], guidelineItem: "tanpa-kata-sandi", note: NOTE });

    expectFreezeRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: undefined, note: NOTE }),
      "report_guideline_required",
      400,
    );
    expectFreezeRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: "", note: NOTE }),
      "report_guideline_required",
      400,
    );
    expectFreezeRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: "lain", note: NOTE }),
      "report_guideline_unknown",
      400,
    );
    expectFreezeRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: " tanpa-kata-sandi", note: NOTE }),
      "report_guideline_unknown",
      400,
    );
    expectFreezeRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: "lain", note: "" }),
      "report_guideline_unknown",
      400,
    );
    expectReportRefusal(
      () => parseFreezeInput({ reportIds: ["r1"], guidelineItem: "tanpa-kata-sandi", note: "" }),
      "report_decision_note_required",
      400,
    );
  });

  it("refuses report ids that are present and are not a list of ids", () => {
    for (const reportIds of ["r1", 5, null, ["r1", 5]]) {
      expectFreezeRefusal(
        () => parseFreezeInput({ reportIds, guidelineItem: "tanpa-kata-sandi", note: NOTE }),
        "report_ids_invalid",
        400,
      );
    }
  });

  it("reads a missing list as no report and keeps an empty list", () => {
    for (const reportIds of [undefined, []]) {
      expect(
        parseFreezeInput({ reportIds, guidelineItem: "tanpa-kata-sandi", note: NOTE }),
      ).toMatchObject({ reportIds: [] });
    }
  });
});

describe("parseLiftInput", () => {
  it("parses a lift note", () => {
    expect(parseLiftInput({ note: " Tidak terbukti. " })).toEqual({ note: "Tidak terbukti." });

    expectReportRefusal(() => parseLiftInput({ note: "" }), "report_decision_note_required", 400);
    expectReportRefusal(
      () => parseLiftInput({ note: undefined }),
      "report_decision_note_required",
      400,
    );
  });
});

describe("liftNeedsDateCheck", () => {
  const at = (iso: string) => new Date(iso);
  const frozenAt = at("2027-01-05T03:00:00Z");
  const registrationEndAt = at("2027-01-10T03:00:00Z");
  const eventStartAt = at("2027-01-20T03:00:00Z");
  const base = { frozenAt, registrationEndAt, cabangRegistrationEndAts: [], eventStartAt };

  it("a lift needs the date check only when the close fell inside the freeze and the event is still ahead", () => {
    expect(liftNeedsDateCheck(base, at("2027-01-12T03:00:00Z"))).toBe(true);
    expect(liftNeedsDateCheck(base, at("2027-01-09T03:00:00Z"))).toBe(false);
    expect(
      liftNeedsDateCheck(
        { ...base, frozenAt: at("2027-01-11T03:00:00Z") },
        at("2027-01-12T03:00:00Z"),
      ),
    ).toBe(false);
    expect(
      liftNeedsDateCheck({ ...base, frozenAt: registrationEndAt }, at("2027-01-12T03:00:00Z")),
    ).toBe(true);
    expect(liftNeedsDateCheck(base, registrationEndAt)).toBe(true);
    expect(liftNeedsDateCheck(base, at("2027-01-21T03:00:00Z"))).toBe(false);
    expect(liftNeedsDateCheck(base, eventStartAt)).toBe(false);
    expect(liftNeedsDateCheck(base, at("2027-01-16T03:00:00Z"))).toBe(true);
    expect(liftNeedsDateCheck({ ...base, eventStartAt: null }, at("2027-01-12T03:00:00Z"))).toBe(
      true,
    );
    expect(
      liftNeedsDateCheck({ ...base, registrationEndAt: null }, at("2027-01-12T03:00:00Z")),
    ).toBe(false);
  });

  it("a cabang close inside the freeze needs the date check although the competition close is later", () => {
    const insideFreeze = at("2027-01-08T03:00:00Z");
    const afterNow = at("2027-02-01T03:00:00Z");
    const twoCabang = {
      ...base,
      registrationEndAt: afterNow,
      cabangRegistrationEndAts: [insideFreeze, afterNow],
    };

    expect(liftNeedsDateCheck(twoCabang, at("2027-01-12T03:00:00Z"))).toBe(true);
    expect(
      liftNeedsDateCheck(
        { ...twoCabang, cabangRegistrationEndAts: [afterNow] },
        at("2027-01-12T03:00:00Z"),
      ),
    ).toBe(false);
  });
});

describe("toCompetitionFreezeErrorResponse", () => {
  it("answers a freeze refusal with its status and code", async () => {
    const response = toCompetitionFreezeErrorResponse(
      new CompetitionFreezeError(
        "competition_already_frozen",
        409,
        "This competition is already frozen",
      ),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: "competition_already_frozen",
        message: "This competition is already frozen",
      },
    });
  });
});
