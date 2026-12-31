import { describe, expect, it } from "vitest";
import {
  buildContentDisposition,
  extensionMatchesMimeType,
  formatVerificationDownloadName,
  getFileExtension,
  isAllowedDocumentMimeType,
  mimeTypeForExtension,
  preValidateVerificationDocument,
  sanitizeFileName,
  VERIFICATION_DOCUMENT_MAX_BYTES,
} from "./verification-document";

describe("getFileExtension", () => {
  it("returns the lowercased extension without the dot", () => {
    expect(getFileExtension("Letter.PDF")).toBe("pdf");
  });
  it("ignores path components", () => {
    expect(getFileExtension("../../etc/passwd.png")).toBe("png");
  });
  it("returns empty for a dotfile or no extension", () => {
    expect(getFileExtension(".gitignore")).toBe("");
    expect(getFileExtension("noext")).toBe("");
  });
});

describe("mimeTypeForExtension / isAllowedDocumentMimeType", () => {
  it("maps allowed extensions to their canonical MIME type", () => {
    expect(mimeTypeForExtension("pdf")).toBe("application/pdf");
    expect(mimeTypeForExtension("jpg")).toBe("image/jpeg");
    expect(mimeTypeForExtension("jpeg")).toBe("image/jpeg");
    expect(mimeTypeForExtension("png")).toBe("image/png");
    expect(mimeTypeForExtension("webp")).toBe("image/webp");
  });
  it("rejects a dangerous or unknown extension", () => {
    expect(mimeTypeForExtension("svg")).toBeNull();
    expect(mimeTypeForExtension("html")).toBeNull();
    expect(mimeTypeForExtension("exe")).toBeNull();
  });
  it("accepts only allowlisted MIME types", () => {
    expect(isAllowedDocumentMimeType("application/pdf")).toBe(true);
    expect(isAllowedDocumentMimeType("image/svg+xml")).toBe(false);
    expect(isAllowedDocumentMimeType("text/html")).toBe(false);
  });
});

describe("extensionMatchesMimeType", () => {
  it("passes when extension and detected type agree", () => {
    expect(extensionMatchesMimeType("proof.pdf", "application/pdf")).toBe(true);
    expect(extensionMatchesMimeType("id.jpeg", "image/jpeg")).toBe(true);
  });
  it("fails when a PDF extension carries image bytes (or vice versa)", () => {
    expect(extensionMatchesMimeType("proof.pdf", "image/png")).toBe(false);
    expect(extensionMatchesMimeType("proof.png", "application/pdf")).toBe(false);
  });
});

describe("sanitizeFileName", () => {
  it("strips path separators and header-unsafe characters", () => {
    expect(sanitizeFileName("../../foo/bar.pdf")).toBe("bar.pdf");
    expect(sanitizeFileName('bad"name\r\n.pdf')).toBe("bad_name_.pdf");
  });
  it("never returns an empty string", () => {
    expect(sanitizeFileName("///")).toBe("dokumen");
  });
  it("drops a character the cut at 200 would split", () => {
    const name = `${"a".repeat(199)}😀`;
    expect(() => buildContentDisposition("attachment", name)).not.toThrow();
    expect(sanitizeFileName(name)).toBe("a".repeat(199));
  });
  it("replaces half a character the name already holds", () => {
    expect(() => buildContentDisposition("inline", "lapo\ud83dran.pdf")).not.toThrow();
    expect(sanitizeFileName("lapo\ud83dran.pdf")).toBe("lapo_ran.pdf");
    expect(sanitizeFileName("lapo\ude00ran.pdf")).toBe("lapo_ran.pdf");
  });
  it("keeps a whole character and an ordinary name", () => {
    expect(sanitizeFileName("juara 😀.pdf")).toBe("juara_😀.pdf");
    expect(buildContentDisposition("attachment", "laporan akhir.pdf")).toBe(
      "attachment; filename=\"laporan_akhir.pdf\"; filename*=UTF-8''laporan_akhir.pdf",
    );
  });
});

describe("formatVerificationDownloadName", () => {
  it("builds <username>_verification_<name>", () => {
    expect(formatVerificationDownloadName("rendra", "Surat Tugas.pdf")).toBe(
      "rendra_verification_Surat_Tugas.pdf",
    );
  });
  it("falls back to 'rekruter' when the username is null", () => {
    expect(formatVerificationDownloadName(null, "id.png")).toBe("rekruter_verification_id.png");
  });
  it("neutralizes header-injection attempts in the original name", () => {
    const result = formatVerificationDownloadName("rendra", 'x"\r\nSet-Cookie: y.pdf');
    expect(result).not.toContain("\r");
    expect(result).not.toContain("\n");
    expect(result).not.toContain('"');
  });
});

describe("buildContentDisposition", () => {
  it("emits an ASCII fallback plus an RFC 5987 UTF-8 form", () => {
    const value = buildContentDisposition("attachment", "résumé.pdf");
    expect(value.startsWith("attachment; filename=")).toBe(true);
    expect(value).toContain("filename*=UTF-8''");
    expect(value).not.toContain("\r");
    expect(value).not.toContain("\n");
  });
});

describe("preValidateVerificationDocument", () => {
  it("accepts an allowed file within the size cap", () => {
    expect(
      preValidateVerificationDocument(
        { name: "proof.pdf", type: "application/pdf", size: 1000 },
        "id",
      ),
    ).toBeNull();
  });
  it("rejects a disallowed extension", () => {
    expect(
      preValidateVerificationDocument({ name: "x.svg", type: "image/svg+xml", size: 10 }, "id"),
    ).toMatch(/Format tidak didukung/);
  });
  it("rejects a declared type that disagrees with the extension", () => {
    expect(
      preValidateVerificationDocument({ name: "x.pdf", type: "image/png", size: 10 }, "id"),
    ).toMatch(/tidak cocok/);
  });
  it("rejects an oversize file", () => {
    expect(
      preValidateVerificationDocument(
        {
          name: "x.pdf",
          type: "application/pdf",
          size: VERIFICATION_DOCUMENT_MAX_BYTES + 1,
        },
        "id",
      ),
    ).toMatch(/10 MB/);
  });
  it("rejects an empty file", () => {
    expect(
      preValidateVerificationDocument({ name: "x.pdf", type: "application/pdf", size: 0 }, "id"),
    ).toMatch(/kosong/);
  });
});

describe("preValidateVerificationDocument in English", () => {
  it.each([
    [
      "an extension that is not allowed",
      { name: "x.svg", type: "image/svg+xml", size: 10 },
      "This format is not supported. Upload a PDF, JPG, PNG or WebP.",
    ],
    [
      "a declared type that disagrees with the extension",
      { name: "x.pdf", type: "image/png", size: 10 },
      "The type of the file does not match its extension.",
    ],
    ["an empty file", { name: "x.pdf", type: "application/pdf", size: 0 }, "The file is empty."],
    [
      "an oversize file",
      { name: "x.pdf", type: "application/pdf", size: VERIFICATION_DOCUMENT_MAX_BYTES + 1 },
      "The file is larger than the limit of 10 MB.",
    ],
  ])("says why %s is refused", (_case, file, sentence) => {
    expect(preValidateVerificationDocument(file, "en")).toBe(sentence);
  });
});
