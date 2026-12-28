// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { lockPageScroll } from "./page-scroll-lock";

const overflowOfBody = () => document.body.style.overflow;

afterEach(() => {
  document.body.style.overflow = "";
});

describe("the lock on the scroll of the page", () => {
  it("stays until the second holder lets go when the first one lets go first", () => {
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();

    releaseFirst();
    expect(overflowOfBody()).toBe("hidden");

    releaseSecond();
    expect(overflowOfBody()).toBe("");
  });

  it("stays until the first holder lets go when the second one lets go first", () => {
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();

    releaseSecond();
    expect(overflowOfBody()).toBe("hidden");

    releaseFirst();
    expect(overflowOfBody()).toBe("");
  });

  it("counts a holder that lets go twice once", () => {
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();

    releaseFirst();
    releaseFirst();
    expect(overflowOfBody()).toBe("hidden");

    releaseSecond();
    expect(overflowOfBody()).toBe("");
  });

  it("puts the overflow the body had back after the last holder", () => {
    document.body.style.overflow = "scroll";
    const releaseFirst = lockPageScroll();
    const releaseSecond = lockPageScroll();

    releaseFirst();
    releaseSecond();

    expect(overflowOfBody()).toBe("scroll");
  });
});
