// @vitest-environment node

import { describe, expect, it } from "vitest";
import { organizerActivityBody, organizerActivityTitle } from "./organizer-activity-text";

describe("organizerActivityTitle", () => {
  it("names new registrations", () => {
    expect(organizerActivityTitle("Biologi", "registration", 3)).toBe("Biologi: 3 pendaftar baru");
  });

  it("names new documents", () => {
    expect(organizerActivityTitle("Biologi", "document", 1)).toBe("Biologi: 1 dokumen baru");
  });

  it("names new work submissions", () => {
    expect(organizerActivityTitle("Biologi", "submission", 12)).toBe("Biologi: 12 karya baru");
  });
});

describe("organizerActivityBody", () => {
  it("quotes the competition title and points to the participants page", () => {
    expect(organizerActivityBody("Olimpiade Sains")).toBe(
      '"Olimpiade Sains". Buka halaman peserta untuk melihatnya.',
    );
  });
});
