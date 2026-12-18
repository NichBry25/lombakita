// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui", () => ({ ButtonLink: () => null, Icon: () => null }));

import { metadata } from "./not-found";

describe("the not-found page", () => {
  it("gives the not-found page the same tab title as a missing profile", () => {
    expect(metadata.title).toBe("Halaman tidak ditemukan · Lombakita");
  });
});
