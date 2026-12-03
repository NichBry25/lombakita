import type Anthropic from "@anthropic-ai/sdk";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import {
  READING_INSTRUCTION,
  READING_MAX_OUTPUT_TOKENS,
  READING_MODEL,
  READING_SCHEMA,
} from "@/server/reposts/repost-reading-schema";

export const MAX_READING_CAPTION_CHARACTERS = 5000;

export type ReadingBody = { caption: string; documentKey: string | null };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readCaption = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw invalidRepostValue("caption", "Teks postingan harus teks.");
  const caption = value.trim();
  if (caption.length > MAX_READING_CAPTION_CHARACTERS) {
    throw invalidRepostValue(
      "caption",
      `Teks postingan maksimal ${MAX_READING_CAPTION_CHARACTERS} karakter.`,
    );
  }
  return caption;
};

const readDocumentKey = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw invalidRepostValue("documentKey", "Dokumen tidak valid.");
  return value;
};

/** The body of a reading request. The caption is checked and never echoed back in a refusal. */
export const parseReadingBody = (raw: unknown): ReadingBody => {
  if (!isObject(raw)) throw invalidRepostValue("body", "Isi permintaan harus berupa objek JSON.");
  return { caption: readCaption(raw.caption), documentKey: readDocumentKey(raw.documentKey) };
};

export type ReadingInputs = {
  caption: string;
  documentText: string;
  imageBlocks: Anthropic.ImageBlockParam[];
};

const textBlockOf = ({ caption, documentText }: ReadingInputs): Anthropic.TextBlockParam => {
  const sections: string[] = [];
  if (caption !== "") sections.push(`Caption of the post:\n${caption}`);
  if (documentText !== "") sections.push(`Text of the attached document:\n${documentText}`);
  if (sections.length === 0) sections.push("The post has no caption. Read the images.");
  return { type: "text", text: `${sections.join("\n\n")}\n\n${READING_INSTRUCTION}` };
};

/** The one model request: the images first, then one text block with the caption, the document text and the instruction. */
export const buildReadingParams = (
  inputs: ReadingInputs,
): Anthropic.MessageCreateParamsNonStreaming => ({
  model: READING_MODEL,
  max_tokens: READING_MAX_OUTPUT_TOKENS,
  messages: [{ role: "user", content: [...inputs.imageBlocks, textBlockOf(inputs)] }],
  output_config: { format: { type: "json_schema", schema: READING_SCHEMA } },
});
