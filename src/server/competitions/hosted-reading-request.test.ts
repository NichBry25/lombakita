// @vitest-environment node

import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import {
  buildHostedReadingParams,
  HOSTED_READING_INSTRUCTION,
  HOSTED_READING_SCHEMA,
} from "@/server/competitions/hosted-reading-request";

const HOSTED_REQUEST_SHA256 = "d0e5876fe1c438c4ef3344934ec0ed53f6f1aec386860705294cd9fe1d262d30";

const IMAGE_BLOCK: Anthropic.ImageBlockParam = {
  type: "image",
  source: { type: "base64", media_type: "image/png", data: "AAAA" },
};

const sentParams = (): Anthropic.MessageCreateParamsNonStreaming =>
  buildHostedReadingParams({
    caption: "",
    documents: [{ text: "Isi dokumen", guidebookName: null }],
    websiteText: "Isi situs",
    imageBlocks: [IMAGE_BLOCK],
  });

const contentOf = (
  params: Anthropic.MessageCreateParamsNonStreaming,
): Anthropic.ContentBlockParam[] => params.messages[0]?.content as Anthropic.ContentBlockParam[];

describe("the request of a hosted reading", () => {
  it("keeps its instruction and its schema character for character", () => {
    const text = JSON.stringify({
      instruction: HOSTED_READING_INSTRUCTION,
      schema: HOSTED_READING_SCHEMA,
    });

    expect(createHash("sha256").update(text).digest("hex")).toBe(HOSTED_REQUEST_SHA256);
  });

  it("keeps the hosted instruction and the hosted answer schema, each by its own hash", () => {
    const schemaText = JSON.stringify(HOSTED_READING_SCHEMA);
    const instructionHash = createHash("sha256").update(HOSTED_READING_INSTRUCTION).digest("hex");
    const schemaHash = createHash("sha256").update(schemaText).digest("hex");

    expect(instructionHash).toBe(
      "16e3f60b28951cae67b65056fb649755f2a730c236e0bcb29cabc525754b7f88",
    );
    expect(schemaHash).toBe("1a7063f43a2e85e1ff677f6d9cbde4e91ef76a1a999981a64143ab9e1aa4ee9d");
  });

  it("sends the image, then the text that ends with the hosted instruction", () => {
    const params = sentParams();

    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.max_tokens).toBe(16000);
    expect(params).not.toHaveProperty("thinking");
    expect(params.output_config).toEqual({
      format: { type: "json_schema", schema: HOSTED_READING_SCHEMA },
    });
    const content = contentOf(params);
    expect(content.map((block) => block.type)).toEqual(["image", "text"]);
    const { text } = content[1] as Anthropic.TextBlockParam;
    expect(text.endsWith(`\n\n${HOSTED_READING_INSTRUCTION}`)).toBe(true);
  });

  it("still asks for the two prize amounts and never for prize rows", () => {
    const format = sentParams().output_config?.format as unknown as {
      schema: typeof HOSTED_READING_SCHEMA;
    };
    const cabangProperties = format.schema.properties.cabang.items.properties;

    expect(cabangProperties).toHaveProperty("prize_total_idr");
    expect(cabangProperties).toHaveProperty("prize_first_idr");
    expect(cabangProperties).not.toHaveProperty("prizes");
    expect(format.schema.properties.reading_checks.description).toContain("in one of four forms");
  });
});
