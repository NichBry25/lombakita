// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { assertInstitutionNotSuspended } = vi.hoisted(() => ({
  assertInstitutionNotSuspended: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
// The actor of these tests holds no entry. The mocked database answers no read of one.
vi.mock("@/server/participants/competition-entry-reads", () => ({
  assertHostHoldsNoEntry: vi.fn(async () => undefined),
}));
vi.mock("@/server/competitions/competition-access", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/competition-access")>(
    "@/server/competitions/competition-access",
  );
  return { ...actual, assertInstitutionNotSuspended };
});

import { CompetitionError } from "@/server/competitions/competition-core";
import {
  CSV_BOM,
  ExportOwnershipError,
  escapeCell,
  exportRegistrantsAsCsv,
  exportSubmissionsAsCsv,
  exportResultsAsCsv,
} from "./export-service";

// ─── DB mock helpers ──────────────────────────────────────────────────────────

function createDbMock(opts: { selects?: unknown[][] }) {
  const selects = [...(opts.selects ?? [])];

  const selectChain = (result: unknown[]) => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.innerJoin = () => c;
    c.leftJoin = () => c;
    c.where = () => c;
    c.orderBy = () => c;
    c.limit = () => Promise.resolve(result);
    c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject);
    return c;
  };

  return {
    select: () => selectChain(selects.shift() ?? []),
    selectDistinctOn: () => selectChain(selects.shift() ?? []),
  } as never;
}

beforeEach(() => {
  assertInstitutionNotSuspended.mockReset();
  assertInstitutionNotSuspended.mockResolvedValue(undefined);
});

// ─── escapeCell ───────────────────────────────────────────────────────────────

describe("escapeCell", () => {
  it("returns plain string unchanged when no special chars", () => {
    expect(escapeCell("hello")).toBe("hello");
    expect(escapeCell("Juara 1")).toBe("Juara 1");
  });

  it("wraps in double-quotes when cell contains a comma", () => {
    expect(escapeCell("a,b")).toBe('"a,b"');
  });

  it("wraps in double-quotes and doubles internal double-quotes", () => {
    expect(escapeCell('say "hi"')).toBe('"say ""hi"""');
  });

  it("wraps in double-quotes when cell contains a newline", () => {
    expect(escapeCell("line1\nline2")).toBe('"line1\nline2"');
  });

  it("wraps in double-quotes when cell contains a carriage return", () => {
    expect(escapeCell("line1\rline2")).toBe('"line1\rline2"');
  });

  it("returns empty string for null", () => {
    expect(escapeCell(null)).toBe("");
  });

  it("returns empty string for undefined", () => {
    expect(escapeCell(undefined)).toBe("");
  });

  it("converts numbers to string", () => {
    expect(escapeCell(42)).toBe("42");
  });

  it("converts boolean to string", () => {
    expect(escapeCell(true)).toBe("true");
  });
});

describe("escapeCell formula guard", () => {
  it("puts an apostrophe before a value that starts with =, @, a tab or a carriage return", () => {
    expect(escapeCell("=1+1")).toBe("'=1+1");
    expect(escapeCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCell("\t=1+1")).toBe(`"'\t'=1+1"`);
    expect(escapeCell("\r=1+1")).toBe(`"'\r'=1+1"`);
    expect(escapeCell("=a,b")).toBe('"\'=a,b"');
  });

  it("puts an apostrophe before a + or - value that holds more than a number or phone", () => {
    expect(escapeCell("+HYPERLINK(A1)")).toBe("'+HYPERLINK(A1)");
    expect(escapeCell("-1+A1")).toBe("'-1+A1");
    expect(escapeCell("+1\n2")).toBe('"\'+1\n2"');
  });

  it("leaves a + or - value of only digits, spaces, dots, brackets and signs as it is", () => {
    expect(escapeCell("+62 812 3456 7890")).toBe("+62 812 3456 7890");
    expect(escapeCell("+62 (812) 345.67-89")).toBe("+62 (812) 345.67-89");
    expect(escapeCell("-5")).toBe("-5");
  });

  it("leaves a number, a boolean, a date and an empty value as they are", () => {
    expect(escapeCell(-5)).toBe("-5");
    expect(escapeCell(false)).toBe("false");
    expect(escapeCell(new Date("2026-12-25T00:00:00.000Z"))).toBe("2026-12-25T00:00:00.000Z");
    expect(escapeCell(null)).toBe("");
    expect(escapeCell(undefined)).toBe("");
  });

  it("leaves a formula character that is not the first character as it is", () => {
    expect(escapeCell("a=b")).toBe("a=b");
    expect(escapeCell("Tim @ Uji")).toBe("Tim @ Uji");
  });

  it("puts an apostrophe before a formula that follows a semicolon, a tab or a line break", () => {
    expect(escapeCell("x;=1+1")).toBe(`"x;'=1+1"`);
    expect(escapeCell("x\t=1+1")).toBe(`"x\t'=1+1"`);
    expect(escapeCell("x\r=1+1")).toBe(`"x\r'=1+1"`);
    expect(escapeCell("x\n=1+1")).toBe(`"x\n'=1+1"`);
  });

  it("puts an apostrophe before a second line that starts with a minus and more than a number", () => {
    expect(escapeCell("Catatan\n-1+A1")).toBe(`"Catatan\n'-1+A1"`);
  });

  it("puts an apostrophe before a formula that follows leading spaces", () => {
    expect(escapeCell("  =1+1")).toBe("'  =1+1");
  });

  it("puts an apostrophe before a value that starts with a full-width =, +, - or @", () => {
    expect(escapeCell("\uFF1D1+1")).toBe("'\uFF1D1+1");
    expect(escapeCell("\uFF0BHYPERLINK(A1)")).toBe("'\uFF0BHYPERLINK(A1)");
    expect(escapeCell("\uFF0D1+A1")).toBe("'\uFF0D1+A1");
    expect(escapeCell("\uFF20SUM(A1)")).toBe("'\uFF20SUM(A1)");
  });

  it("leaves a signed number with a comma, a phone number and a plain note of two lines as typed", () => {
    expect(escapeCell("-5,5")).toBe('"-5,5"');
    expect(escapeCell("+62 812 3456 7890")).toBe("+62 812 3456 7890");
    expect(escapeCell("Datang tepat waktu\nBawa kartu")).toBe('"Datang tepat waktu\nBawa kartu"');
  });

  it("puts an apostrophe before a formula that follows a typed double quote after a break", () => {
    expect(escapeCell('x;"=1+1;y')).toBe(`"x;'""=1+1;y"`);
    expect(escapeCell('x\t"=1+1\ty')).toBe(`"x\t'""=1+1\ty"`);
    expect(escapeCell('x\n"=1+1;y')).toBe(`"x\n'""=1+1;y"`);
    expect(escapeCell('x;"-1+A1;y')).toBe(`"x;'""-1+A1;y"`);
    expect(escapeCell('x;"@SUM(A1);y')).toBe(`"x;'""@SUM(A1);y"`);
  });

  it("puts an apostrophe before a formula that follows double quotes and spaces at the start", () => {
    expect(escapeCell('"=1+1')).toBe(`"'""=1+1"`);
    expect(escapeCell(' " "" =1+1')).toBe(`"' "" """" =1+1"`);
  });

  it("puts an apostrophe before a formula that follows a no-break or an ideographic space", () => {
    expect(escapeCell("\u00A0=1+1")).toBe("'\u00A0=1+1");
    expect(escapeCell("\u3000=1+1")).toBe("'\u3000=1+1");
  });

  it("puts an apostrophe before a minus and text that follow a no-break space", () => {
    expect(escapeCell("\u00A0-1+A1")).toBe("'\u00A0-1+A1");
    expect(escapeCell("\u00A0+HYPERLINK(A1)")).toBe("'\u00A0+HYPERLINK(A1)");
  });

  it("adds no apostrophe to a quoted name or a note line that starts with a quoted word", () => {
    expect(escapeCell('"Budi"')).toBe('"""Budi"""');
    expect(escapeCell('Catatan\n"Juara" diumumkan besok')).toBe(
      '"Catatan\n""Juara"" diumumkan besok"',
    );
  });

  it("puts an apostrophe before a + or - piece after a break, even one that reads as a number", () => {
    expect(escapeCell("x;+")).toBe(`"x;'+"`);
    expect(escapeCell("x\n-")).toBe(`"x\n'-"`);
    expect(escapeCell("x\t-5")).toBe(`"x\t'-5"`);
    expect(escapeCell("12;+62 812")).toBe(`"12;'+62 812"`);
  });

  it("quotes a value that holds a semicolon or a tab and doubles a quote inside it", () => {
    expect(escapeCell("a;b")).toBe('"a;b"');
    expect(escapeCell("a\tb")).toBe('"a\tb"');
    expect(escapeCell('say "hi"; bye')).toBe('"say ""hi""; bye"');
    expect(escapeCell('say "hi"\tbye')).toBe('"say ""hi""\tbye"');
  });
});

describe("escapeCell rows stay apart", () => {
  it("puts one space after a value that ends in a semicolon, with or without double quotes", () => {
    expect(escapeCell("Budi;")).toBe('"Budi; "');
    expect(escapeCell('x;"')).toBe('"x;"" "');
    expect(escapeCell('x;""')).toBe('"x;"""" "');
    expect(escapeCell("a,b;")).toBe('"a,b; "');
  });

  it("puts one space after a value that ends in a tab, a carriage return or a line feed", () => {
    expect(escapeCell("x\t")).toBe('"x\t "');
    expect(escapeCell("x\r")).toBe('"x\r "');
    expect(escapeCell("x\n")).toBe('"x\n "');
  });

  it("adds no space to a value that does not end that way", () => {
    expect(escapeCell("Budi")).toBe("Budi");
    expect(escapeCell('Budi"')).toBe('"Budi"""');
    expect(escapeCell('x;"y')).toBe('"x;""y"');
    expect(escapeCell("a;b ")).toBe('"a;b "');
    expect(escapeCell("a,b")).toBe('"a,b"');
  });
});

// ─── exportRegistrantsAsCsv ───────────────────────────────────────────────────

describe("exportRegistrantsAsCsv", () => {
  it("throws ExportOwnershipError for a cross-institution competition", async () => {
    const db = createDbMock({ selects: [[]] }); // ownership check returns nothing
    await expect(
      exportRegistrantsAsCsv("inst_1", "host_1", "comp_other", db),
    ).rejects.toBeInstanceOf(ExportOwnershipError);
  });

  it("returns CSV with header row only (BOM included) when no registrants", async () => {
    const db = createDbMock({ selects: [[{ id: "comp_1" }], []] }); // owned, no rows
    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("registration_id");
    expect(lines[0]).not.toContain("internal_notes"); // never exposed
  });

  it("returns one data row per registration with correct column count", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            registrationType: "individual",
            teamId: null,
            studentId: "user_1",
            registrationStatus: "confirmed",
            internalReviewStatus: "pending_review",
            registeredAt: new Date("2025-01-01"),
            teamName: null,
            captainId: null,
            participantName: "Budi",
            participantUsername: "budi123",
            participantEmail: "budi@example.com",
            submissionRegistrationId: null,
          },
        ],
      ],
    });
    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(2); // header + 1 row
    const headerCols = lines[0]!.split(",");
    const dataCols = lines[1]!.split(",");
    expect(headerCols).toHaveLength(13);
    expect(dataCols).toHaveLength(13);
    expect(headerCols).toEqual([
      "registration_id",
      "registration_type",
      "team_name",
      "is_captain",
      "participant_name",
      "participant_email",
      "registration_status",
      "internal_review_status",
      "has_submission",
      "registered_at",
      "category_title",
      "payment_status",
      "document_status",
    ]);
    // internal_notes must not appear in any column
    expect(lines[0]).not.toContain("internal_notes");
    expect(lines[1]).not.toContain("internal_notes");
  });
});

describe("exportRegistrantsAsCsv formula guard", () => {
  it("writes a planted formula name as text and keeps a +62 phone number as typed", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            registrationType: "team",
            teamId: "team_1",
            studentId: "user_1",
            registrationStatus: "confirmed",
            internalReviewStatus: "pending_review",
            registeredAt: new Date("2025-01-01"),
            teamName: "+62 812 3456 7890",
            captainId: "user_1",
            participantName: "=1+1,0",
            participantUsername: "budi123",
            participantEmail: "budi@example.com",
            submissionRegistrationId: null,
          },
        ],
      ],
    });

    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);

    const dataLine = csv.slice(CSV_BOM.length).split("\n")[1];
    expect(dataLine).toContain(`reg_1,team,+62 812 3456 7890,true,"'=1+1,0",budi@example.com,`);
  });

  it("writes a formula that follows a semicolon in a name as text", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            registrationType: "individual",
            teamId: null,
            studentId: "user_1",
            registrationStatus: "confirmed",
            internalReviewStatus: "pending_review",
            registeredAt: new Date("2025-01-01"),
            teamName: null,
            captainId: null,
            participantName: "Budi;=1+1",
            participantUsername: "budi123",
            participantEmail: "budi@example.com",
            submissionRegistrationId: null,
          },
        ],
      ],
    });

    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);

    const dataLine = csv.slice(CSV_BOM.length).split("\n")[1];
    expect(dataLine).toContain(`,"Budi;'=1+1",budi@example.com,`);
  });
});

describe("exportRegistrantsAsCsv rows stay apart", () => {
  const participantNamed = (registrationId: string, name: string, registeredAt: Date) => ({
    registrationId,
    registrationType: "individual",
    teamId: null,
    studentId: `user_${registrationId}`,
    registrationStatus: "confirmed",
    cancellationReason: null,
    internalReviewStatus: "pending_review",
    registeredAt,
    teamName: null,
    captainId: null,
    participantName: name,
    participantUsername: "peserta",
    participantEmail: `${registrationId}@example.com`,
    submissionRegistrationId: null,
  });

  it("writes a name that ends in a semicolon with a space before the closing quote", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          participantNamed("reg_1", "Budi;", new Date("2025-01-01")),
          participantNamed("reg_2", "Siti", new Date("2025-01-02")),
        ],
      ],
    });

    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);

    const dataLines = csv.slice(CSV_BOM.length).split("\n").slice(1);
    expect(dataLines).toEqual([
      'reg_1,individual,,,"Budi; ",reg_1@example.com,confirmed,pending_review,false,2025-01-01T00:00:00.000Z,,not_required,none',
      "reg_2,individual,,,Siti,reg_2@example.com,confirmed,pending_review,false,2025-01-02T00:00:00.000Z,,not_required,none",
    ]);
  });
});

describe("exportRegistrantsAsCsv removed rows", () => {
  const rowOf = (registrationId: string, overrides: Record<string, unknown>) => ({
    registrationId,
    registrationType: "individual",
    teamId: null,
    studentId: `user_${registrationId}`,
    registrationStatus: "cancelled",
    cancellationReason: null,
    internalReviewStatus: "pending_review",
    registeredAt: new Date("2025-01-01"),
    teamName: null,
    captainId: null,
    participantName: "Budi",
    participantUsername: "budi123",
    participantEmail: "budi@example.com",
    submissionRegistrationId: null,
    ...overrides,
  });

  it("shows a row the host removed as Dihapus, apart from a cancelled and a confirmed one", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          rowOf("reg_removed", { cancellationReason: "removed_by_host" }),
          rowOf("reg_cancelled", { cancellationReason: "Saya berhalangan" }),
          rowOf("reg_confirmed", { registrationStatus: "confirmed" }),
        ],
      ],
    });

    const csv = await exportRegistrantsAsCsv("inst_1", "host_1", "comp_1", db);

    const statusOf = (line: string): string => line.split(",")[6] ?? "";
    const lines = csv.slice(CSV_BOM.length).split("\n").slice(1);
    expect(lines.map(statusOf)).toEqual(["Dihapus", "cancelled", "confirmed"]);
  });
});

// ─── exportSubmissionsAsCsv ───────────────────────────────────────────────────

describe("exportSubmissionsAsCsv", () => {
  it("throws ExportOwnershipError for a cross-institution competition", async () => {
    const db = createDbMock({ selects: [[]] });
    await expect(
      exportSubmissionsAsCsv("inst_1", "host_1", "comp_other", db),
    ).rejects.toBeInstanceOf(ExportOwnershipError);
  });

  it("returns CSV with header row only when no submissions", async () => {
    const db = createDbMock({ selects: [[{ id: "comp_1" }], []] });
    const csv = await exportSubmissionsAsCsv("inst_1", "host_1", "comp_1", db);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("registration_id");
  });

  it("returns one row per submission with correct column count", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            participantName: "Ani",
            participantUsername: "ani99",
            fileName: "submission.pdf",
            fileSizeBytes: 12345,
            version: 1,
            submittedAt: new Date("2025-05-30"),
          },
        ],
      ],
    });
    const csv = await exportSubmissionsAsCsv("inst_1", "host_1", "comp_1", db);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(2);
    const headerCols = lines[0]!.split(",");
    expect(headerCols).toHaveLength(7);
    expect(headerCols).not.toContain("finalized");
  });
});

// ─── exportResultsAsCsv ───────────────────────────────────────────────────────

describe("exportResultsAsCsv", () => {
  it("throws ExportOwnershipError for a cross-institution competition", async () => {
    const db = createDbMock({ selects: [[]] });
    await expect(exportResultsAsCsv("inst_1", "host_1", "comp_other", db)).rejects.toBeInstanceOf(
      ExportOwnershipError,
    );
  });

  it("returns CSV with header row only when no results", async () => {
    const db = createDbMock({ selects: [[{ id: "comp_1" }], []] });
    const csv = await exportResultsAsCsv("inst_1", "host_1", "comp_1", db);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("result_label");
  });

  it("returns one row per result with correct column count", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            participantName: "Citra",
            participantUsername: "citra_dev",
            teamName: null,
            resultLabel: "Juara 1",
            resultNotes: null,
            resultStatus: "published",
            publishedAt: new Date("2025-06-01"),
          },
        ],
      ],
    });
    const csv = await exportResultsAsCsv("inst_1", "host_1", "comp_1", db);
    const lines = csv.slice(CSV_BOM.length).split("\n");
    expect(lines).toHaveLength(2);
    const headerCols = lines[0]!.split(",");
    expect(headerCols).toHaveLength(8);
  });
});

describe("exportSubmissionsAsCsv formula guard", () => {
  it("writes a planted formula name as text", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            participantName: "=1+1,0",
            participantUsername: "ani99",
            fileName: "submission.pdf",
            fileSizeBytes: 12345,
            version: 1,
            submittedAt: new Date("2025-05-30"),
          },
        ],
      ],
    });

    const csv = await exportSubmissionsAsCsv("inst_1", "host_1", "comp_1", db);

    const dataLine = csv.slice(CSV_BOM.length).split("\n")[1];
    expect(dataLine).toContain(`reg_1,,"'=1+1,0",submission.pdf,`);
  });
});

describe("exportResultsAsCsv formula guard", () => {
  it("writes a planted formula name as text", async () => {
    const db = createDbMock({
      selects: [
        [{ id: "comp_1" }],
        [
          {
            registrationId: "reg_1",
            participantName: "=1+1,0",
            participantUsername: "citra_dev",
            teamName: null,
            resultLabel: "Juara 1",
            resultNotes: null,
            resultStatus: "published",
            publishedAt: new Date("2025-06-01"),
          },
        ],
      ],
    });

    const csv = await exportResultsAsCsv("inst_1", "host_1", "comp_1", db);

    const dataLine = csv.slice(CSV_BOM.length).split("\n")[1];
    expect(dataLine).toContain(`reg_1,,"'=1+1,0",,Juara 1,`);
  });
});

// ─── suspended workspace ──────────────────────────────────────────────────────

const exportsUnderTest = [
  { name: "registrants", run: exportRegistrantsAsCsv },
  { name: "submissions", run: exportSubmissionsAsCsv },
  { name: "results", run: exportResultsAsCsv },
] as const;

const suspendedWorkspaceRefusal = (): CompetitionError =>
  new CompetitionError(
    "institution_suspended",
    403,
    "This institution has been suspended by platform ops",
  );

describe("a suspended workspace's export", () => {
  it("a suspended workspace's export reads no participant row", async () => {
    for (const { run } of exportsUnderTest) {
      const base = createDbMock({
        selects: [[{ id: "comp_1" }], [{ registrationId: "reg_1" }]],
      }) as unknown as { select: () => unknown };
      const select = vi.fn(() => base.select());
      const db = { select } as never;
      assertInstitutionNotSuspended.mockRejectedValueOnce(suspendedWorkspaceRefusal());

      const outcome = await Promise.allSettled([run("inst_1", "host_1", "comp_1", db)]);

      expect(select).toHaveBeenCalledTimes(1);
      expect(outcome[0]?.status).toBe("rejected");
      const reason = (outcome[0] as PromiseRejectedResult).reason;
      expect(reason).toBeInstanceOf(CompetitionError);
      expect((reason as CompetitionError).code).toBe("institution_suspended");
    }
  });

  it("ownership answers before the suspension check", async () => {
    for (const { run } of exportsUnderTest) {
      assertInstitutionNotSuspended.mockClear();
      const db = createDbMock({ selects: [[]] });

      await expect(run("inst_1", "host_1", "comp_other", db)).rejects.toBeInstanceOf(
        ExportOwnershipError,
      );

      expect(assertInstitutionNotSuspended).not.toHaveBeenCalled();
    }
  });
});
