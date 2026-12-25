import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// A test has no request whose cookie could name a language.
vi.mock("@/server/language/request-language", () => ({
  readRequestLanguage: vi.fn(async () => "id"),
}));

afterEach(() => {
  cleanup();
});
