// @vitest-environment node

import { describe, expect, it } from "vitest";
import { READING_SCHEMA } from "@/server/reposts/repost-reading-schema";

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

  it("the reading schema's union fields are the four nullable numbers of a cabang", () => {
    expect(countUnionFields(READING_SCHEMA)).toBe(4);
  });

  it("the reading schema has no optional fields today", () => {
    expect(countOptionalFields(READING_SCHEMA)).toBe(0);
  });
});
