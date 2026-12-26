// Every page loads the words of the shared controls, the header and the footer, so what one of
// these files imports is loaded by every page too.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { preProcessFile } from "typescript";
import { describe, expect, it } from "vitest";

const WORDS_FOLDER = join(process.cwd(), "src/lib/language/words");

describe("the words of every page", () => {
  it.each(["ui-words.ts", "header-words.ts", "footer-words.ts"])(
    "%s imports nothing but the type from the words module",
    (fileName) => {
      const source = readFileSync(join(WORDS_FOLDER, fileName), "utf8");

      const imported = preProcessFile(source, true, true).importedFiles.map(
        (file) => file.fileName,
      );

      expect(imported).toEqual(["../words"]);
      expect(source).toContain('import type { WordsByLanguage } from "../words";');
    },
  );
});
