// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { winningDeclaration } from "@/test/stylesheet-cascade";

afterEach(() => {
  document.body.innerHTML = "";
});

const linkIn = (markup: string): Element => {
  document.body.innerHTML = markup;
  const link = document.querySelector("a");
  if (link === null) throw new Error("the markup has no link");
  return link;
};

const textDecorationOf = (link: Element): string | null =>
  winningDeclaration(link, "text-decoration")?.value ?? null;

describe("the underline of a link", () => {
  it("is drawn for a link inside a paragraph", () => {
    const link = linkIn('<p>Baca <a href="/aturan">aturannya</a>.</p>');

    expect(textDecorationOf(link)).toBe("underline");
  });

  it("is drawn for a link inside the body of a feedback message", () => {
    const link = linkIn('<div class="feedback-body">Lihat <a href="/aturan">aturannya</a>.</div>');

    expect(textDecorationOf(link)).toBe("underline");
  });

  it("is drawn for the link that ends a publish reason", () => {
    const link = linkIn(
      '<ul><li class="publish-reason">Isi detail lomba <a href="/edit">di sini</a></li></ul>',
    );

    expect(textDecorationOf(link)).toBe("underline");
  });

  it("is not drawn for a link that has a class", () => {
    const link = linkIn('<p><a class="ui-button" href="/daftar">Daftar</a></p>');

    expect(textDecorationOf(link)).not.toBe("underline");
  });

  it("is not drawn for a link in a menu or a fact list", () => {
    const link = linkIn('<ul><li><a href="/profil">Profil</a></li></ul>');

    expect(textDecorationOf(link)).not.toBe("underline");
  });
});
