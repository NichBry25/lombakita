// @vitest-environment node

import { describe, expect, it } from "vitest";
import { toEnglishAddress } from "@/lib/language/english-address";
import { faultOfPageAnswer, type PageAnswer } from "./lib-page-answer.mjs";

const answerOf = (seen: Partial<PageAnswer>): PageAnswer => ({
  openedPath: "/saved",
  finalPath: "/saved",
  status: 200,
  showsErrorOrNotFoundPage: false,
  ...seen,
});

const NOT_FOUND_ON_PURPOSE = { status: 404 };
const SENT_TO_SIGN_IN = { to: "/auth/login" };

describe("the answer to a page's address", () => {
  it("is the page when it answers, stays at its address and shows no error page", () => {
    expect(faultOfPageAnswer(answerOf({}))).toBeNull();
  });

  it("is not the page under an error status", () => {
    expect(faultOfPageAnswer(answerOf({ status: 500 }))).toBe("the page answered with status 500");
  });

  it("is not the page when an expected error status did not come", () => {
    const seen = answerOf({ status: 200, errorOnPurpose: NOT_FOUND_ON_PURPOSE });

    expect(faultOfPageAnswer(seen)).toBe("the page answered with status 200, expected 404");
  });

  it("is the page when the expected error status came with the not-found page", () => {
    const seen = answerOf({
      status: 404,
      showsErrorOrNotFoundPage: true,
      errorOnPurpose: NOT_FOUND_ON_PURPOSE,
    });

    expect(faultOfPageAnswer(seen)).toBeNull();
  });

  it("is not the page when the error page stands under status 200", () => {
    expect(faultOfPageAnswer(answerOf({ showsErrorOrNotFoundPage: true }))).toBe(
      "the page answered with status 200 and shows the error page or the not-found page",
    );
  });

  it("is not the page when the reader ended at another path", () => {
    expect(faultOfPageAnswer(answerOf({ finalPath: "/auth/login" }))).toBe(
      "the reader ended at /auth/login, expected /saved",
    );
  });

  it("is the page when a listed redirect ends where the list says", () => {
    const seen = answerOf({ finalPath: "/auth/login", redirectOnPurpose: SENT_TO_SIGN_IN });

    expect(faultOfPageAnswer(seen)).toBeNull();
  });

  it("is not the page when a listed redirect ends elsewhere", () => {
    const seen = answerOf({ finalPath: "/suspended", redirectOnPurpose: SENT_TO_SIGN_IN });

    expect(faultOfPageAnswer(seen)).toBe("the reader ended at /suspended, expected /auth/login");
  });

  it.each(["/", "/competitions"])("is the page when the site adds the language to %s", (path) => {
    const seen = answerOf({ openedPath: path, finalPath: toEnglishAddress(path) });

    expect(faultOfPageAnswer(seen)).toBeNull();
  });

  it("is the page when the site removes the language from an address", () => {
    const seen = answerOf({ openedPath: toEnglishAddress("/saved"), finalPath: "/saved" });

    expect(faultOfPageAnswer(seen)).toBeNull();
  });
});
