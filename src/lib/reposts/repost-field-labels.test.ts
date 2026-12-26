import { describe, expect, it } from "vitest";
import { workerMissingFieldLabelOf, workerMissingFieldsText } from "./repost-field-labels";

describe("the words for a worker draft's missing fields", () => {
  it("names each missing key with the form's words", () => {
    expect(workerMissingFieldLabelOf("title", "id")).toBe("Judul");
    expect(workerMissingFieldLabelOf("registrationUrl", "id")).toBe("Tautan pendaftaran");
    expect(workerMissingFieldLabelOf("categories", "id")).toBe("Cabang lomba");
    expect(workerMissingFieldLabelOf("images", "id")).toBe("Poster");
    expect(workerMissingFieldLabelOf("categories.0.registrationEndPast", "id")).toBe(
      "Cabang 1: Pendaftaran sudah ditutup",
    );
    expect(workerMissingFieldLabelOf("categories.0.audience", "id")).toBe("Cabang 1: Audiens");
    expect(workerMissingFieldLabelOf("categories.2.title", "id")).toBe("Cabang 3: Nama cabang");
    expect(workerMissingFieldLabelOf("categories.0.nothingLikeThis", "id")).toBe("Kolom lain");
    expect(workerMissingFieldLabelOf("toString", "id")).toBe("Kolom lain");
    expect(workerMissingFieldLabelOf("somethingElse", "id")).toBe("Kolom lain");
    expect(workerMissingFieldsText(["categories.0.audience", "images"], "id")).toBe(
      "Cabang 1: Audiens, Poster",
    );
    expect(workerMissingFieldsText(["images", "images"], "id")).toBe("Poster");
  });
});
