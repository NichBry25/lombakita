// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readRequestLanguage } from "@/server/language/request-language";
import SuspendedPage from "./page";

// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

const headingOf = (html: string): string | undefined => html.match(/<h1>(.*?)<\/h1>/)?.[1];

const appealStepsOf = (html: string): string[] =>
  [...html.matchAll(/<li>(.*?)<\/li>/g)].map(([, step]) => step ?? "");

describe("the page of a suspended account", () => {
  it("reads in Indonesian", async () => {
    const html = renderToStaticMarkup(await SuspendedPage());

    expect(headingOf(html)).toBe("Akun Anda ditangguhkan");
    expect(appealStepsOf(html)).toEqual([
      "1. Kirim email ke alamat dukungan di atas dari alamat email akun Anda.",
      "2. Tuliskan nama akun dan jelaskan secara singkat keberatan Anda.",
      "3. Tim Lombakita akan meninjau permintaan banding Anda dan membalas melalui email.",
    ]);
  });

  it("reads in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = renderToStaticMarkup(await SuspendedPage());

    expect(headingOf(html)).toBe("Your account is suspended");
    expect(appealStepsOf(html)).toEqual([
      "1. Send an email to the support address above from the email address of your account.",
      "2. Write your account name and briefly explain your objection.",
      "3. The Lombakita team will review your appeal and reply by email.",
    ]);
  });
});
