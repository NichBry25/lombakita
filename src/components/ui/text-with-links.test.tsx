// @vitest-environment jsdom

import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TextWithLinks } from "./text-with-links";

afterEach(cleanup);

it("a character in front of a link cannot turn its reading order around", () => {
  render(<TextWithLinks text={"\u202ehttps://evil.com/moc.elgoog.evird//:sptth"} />);

  expect(screen.getByRole("link").getAttribute("dir")).toBe("ltr");
});
