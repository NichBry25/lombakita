import { describe, expect, it } from "vitest";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { resolveDocumentRequestErrorMessage } from "./document-request-error-copy";

describe("resolveDocumentRequestErrorMessage", () => {
  it("returns the copy for a code that has one", () => {
    const message = resolveDocumentRequestErrorMessage(
      "document_request_not_found",
      "Fallback.",
      "id",
    );

    expect(message).toBe("Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.");
  });

  it("returns the organizer's frozen sentence for competition_frozen", () => {
    const message = resolveDocumentRequestErrorMessage("competition_frozen", "Fallback.", "id");

    expect(message).toBe(ORGANIZER_COMPETITION_FROZEN_MESSAGE);
  });

  it("returns the fallback for a code without copy", () => {
    const message = resolveDocumentRequestErrorMessage(
      "document_request_file_too_large",
      "Fallback.",
      "id",
    );

    expect(message).toBe("Fallback.");
  });

  it("returns the fallback when there is no code", () => {
    const message = resolveDocumentRequestErrorMessage(undefined, "Fallback.", "id");

    expect(message).toBe("Fallback.");
  });
});
