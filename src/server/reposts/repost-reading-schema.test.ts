// @vitest-environment node

import { describe, expect, it } from "vitest";
import { READING_CHECKS_DESCRIPTION, READING_SCHEMA } from "@/server/reposts/repost-reading-schema";

// The structured outputs page of the Claude platform documentation, section Schema complexity limits.
const STRUCTURED_OUTPUT_MAX_UNION_FIELDS = 16;
const STRUCTURED_OUTPUT_MAX_OPTIONAL_FIELDS = 24;

type SchemaNode = {
  type?: unknown;
  anyOf?: SchemaNode[];
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
};

const isUnion = (field: SchemaNode): boolean =>
  field.anyOf !== undefined || Array.isArray(field.type);

const childFields = (schema: SchemaNode): SchemaNode[] => [
  ...Object.values(schema.properties ?? {}),
  ...(schema.items ? [schema.items] : []),
  ...(schema.anyOf ?? []),
];

const countUnionFields = (schema: SchemaNode): number => {
  const ownCount = Object.values(schema.properties ?? {}).filter(isUnion).length;
  return ownCount + childFields(schema).reduce((sum, child) => sum + countUnionFields(child), 0);
};

const countOptionalFields = (schema: SchemaNode): number => {
  const names = Object.keys(schema.properties ?? {});
  const required = schema.required ?? [];
  const ownCount = names.filter((name) => !required.includes(name)).length;
  return ownCount + childFields(schema).reduce((sum, child) => sum + countOptionalFields(child), 0);
};

describe("the reading schema against the structured output limits", () => {
  it("the reading schema has at most 16 union fields, the structured output limit", () => {
    expect(countUnionFields(READING_SCHEMA)).toBeLessThanOrEqual(
      STRUCTURED_OUTPUT_MAX_UNION_FIELDS,
    );
  });

  it("the reading schema has at most 24 optional fields, the structured output limit", () => {
    expect(countOptionalFields(READING_SCHEMA)).toBeLessThanOrEqual(
      STRUCTURED_OUTPUT_MAX_OPTIONAL_FIELDS,
    );
  });

  it("the reading schema has no union fields, the two team sizes of a cabang are plain integers and its prizes are rows of text", () => {
    const cabang = READING_SCHEMA.properties.cabang.items.properties;

    expect(countUnionFields(READING_SCHEMA)).toBe(0);
    expect(cabang.team_min).toEqual({ type: "integer" });
    expect(cabang.team_max).toEqual({ type: "integer" });
    expect(cabang).not.toHaveProperty("prize_total_idr");
    expect(cabang).not.toHaveProperty("prize_first_idr");
    expect(cabang.prizes).toEqual({
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { title: { type: "string" }, text: { type: "string" } },
        required: ["title", "text"],
      },
    });
  });

  it("the reading schema has no optional fields today", () => {
    expect(countOptionalFields(READING_SCHEMA)).toBe(0);
  });

  it("the reading schema ends with one more required property, reading_checks, an array of text lines", () => {
    const names = [
      "competition_name",
      "organizer_name",
      "source_account",
      "organizer_instagram_handle",
      "organizer_website",
      "cabang",
      "awarding_date",
      "reading_checks",
    ];

    expect(Object.keys(READING_SCHEMA.properties)).toEqual(names);
    expect(READING_SCHEMA.required).toEqual(names);
    expect(READING_SCHEMA.properties.reading_checks).toEqual({
      type: "array",
      description: READING_CHECKS_DESCRIPTION,
      items: { type: "string" },
    });
  });

  it("the reading schema asks for the organiser's Instagram handle as text, after source_account", () => {
    expect(READING_SCHEMA.properties.organizer_instagram_handle).toEqual({ type: "string" });
  });
});
