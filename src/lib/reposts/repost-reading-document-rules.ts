const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The one document a reading may be handed. Client-safe, so the form can refuse a file before
// asking for an upload address, and the server grants only what the form checks.
export const READING_DOCUMENT_RULES = {
  maxBytes: 10 * 1024 * 1024,
  extensions: { "application/pdf": "pdf", [DOCX_MIME_TYPE]: "docx" } as Record<string, string>,
} as const;
