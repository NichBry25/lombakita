import { describe, expect, it } from "vitest";
import { workerMissingFieldLabelOf, workerMissingFieldsText } from "./repost-field-labels";

describe("the words for a worker draft's missing fields", () => {
  it("names each missing key with the form's words", () => {
    expect(workerMissingFieldLabelOf("title")).toBe("Judul");
    expect(workerMissingFieldLabelOf("registrationUrl")).toBe("Tautan pendaftaran");
    expect(workerMissingFieldLabelOf("categories")).toBe("Cabang lomba");
    expect(workerMissingFieldLabelOf("images")).toBe("Poster");
    expect(workerMissingFieldLabelOf("categories.0.registrationEndPast")).toBe(
      "Cabang 1: Pendaftaran sudah ditutup",
    );
    expect(workerMissingFieldLabelOf("categories.0.audience")).toBe("Cabang 1: Audiens");
    expect(workerMissingFieldLabelOf("categories.2.title")).toBe("Cabang 3: Nama cabang");
    expect(workerMissingFieldLabelOf("categories.0.nothingLikeThis")).toBe("Kolom lain");
    expect(workerMissingFieldLabelOf("toString")).toBe("Kolom lain");
    expect(workerMissingFieldLabelOf("somethingElse")).toBe("Kolom lain");
    expect(workerMissingFieldsText(["categories.0.audience", "images"])).toBe(
      "Cabang 1: Audiens, Poster",
    );
    expect(workerMissingFieldsText(["images", "images"])).toBe("Poster");
  });
});
