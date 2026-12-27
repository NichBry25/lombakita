// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const route = vi.hoisted(() => ({ path: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => route.path,
  useRouter: () => router,
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

import { AppProviders } from "@/app/providers";
import type { AppLanguage } from "@/lib/language/app-languages";
import { useLanguageChangeQuestion, type LanguageChangeQuestion } from "./language-change-question";
import { LanguageSwitch } from "./language-switch";
import { PageLanguageFollower } from "./page-language-follower";

const QUESTION: LanguageChangeQuestion = {
  title: "A title",
  body: "A body.",
  allowsChange: true,
};

function PageThatAsks() {
  useLanguageChangeQuestion(QUESTION);
  return null;
}

const layout = (drawnLanguage: AppLanguage, page: ReactNode = null) => (
  <AppProviders language={drawnLanguage}>
    <PageLanguageFollower />
    <LanguageSwitch />
    {page}
  </AppProviders>
);

// The browser holds the address a person sees. The router can hold the path the proxy showed.
function setAddress(address: string, routerPath: string = address) {
  window.history.replaceState(null, "", address);
  route.path = routerPath;
}

function chooseInCookie(language: AppLanguage) {
  document.cookie = `lombakita-language=${language}; path=/`;
}

function removeLanguageCookie() {
  document.cookie = "lombakita-language=; path=/; max-age=0";
}

function openDocumentAt(address: string, drawnLanguage: AppLanguage) {
  setAddress(address);
  const view = render(layout(drawnLanguage));

  return {
    moveTo(
      nextAddress: string,
      next: { drawn?: AppLanguage; page?: ReactNode; routerPath?: string } = {},
    ) {
      setAddress(nextAddress, next.routerPath);
      view.rerender(layout(next.drawn ?? drawnLanguage, next.page));
    },
    drawAgain(language: AppLanguage) {
      view.rerender(layout(language));
    },
  };
}

beforeEach(removeLanguageCookie);

afterEach(() => {
  removeLanguageCookie();
  router.refresh.mockReset();
});

describe("the first page of a document", () => {
  it("is not rebuilt, also when the cookie names the other language", () => {
    chooseInCookie("en");

    const document = openDocumentAt("/inbox", "id");
    document.drawAgain("id");

    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("a move inside the site", () => {
  it("rebuilds a page whose language differs, once", () => {
    const document = openDocumentAt("/saved", "id");
    chooseInCookie("en");

    document.moveTo("/inbox");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not rebuild a page again that keeps its language after the rebuild", () => {
    const document = openDocumentAt("/saved", "id");
    chooseInCookie("en");
    document.moveTo("/inbox");

    document.drawAgain("id");
    document.drawAgain("id");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("compares again on a second move to the same address", () => {
    const document = openDocumentAt("/saved", "id");
    chooseInCookie("en");
    document.moveTo("/inbox");
    document.moveTo("/saved");
    router.refresh.mockClear();

    document.moveTo("/inbox");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it.each(["id", "en"] as const)("does not rebuild a page of the same language, %s", (language) => {
    chooseInCookie(language);
    const document = openDocumentAt("/saved", language);

    document.moveTo("/inbox");

    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("compares the first page of the document again on a move back to it", () => {
    const document = openDocumentAt("/saved", "id");
    document.moveTo("/inbox");
    chooseInCookie("en");

    document.moveTo("/saved");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not rebuild a page that holds a question", () => {
    const document = openDocumentAt("/saved", "id");
    chooseInCookie("en");

    document.moveTo("/inbox", { page: <PageThatAsks /> });

    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("a move to the two-step setup page", () => {
  const SETUP_PATH = "/auth/mfa/enroll";

  function moveToSetupWithTheOtherLanguageChosen() {
    const document = openDocumentAt("/saved", "id");
    chooseInCookie("en");
    document.moveTo(SETUP_PATH);
    return document;
  }

  it("does not rebuild it, also before its form is there", () => {
    moveToSetupWithTheOtherLanguageChosen();

    expect(router.refresh).not.toHaveBeenCalled();
  });

  it.each(["/inbox", "/saved"])("compares a later move to %s as always", (laterPath) => {
    const document = moveToSetupWithTheOtherLanguageChosen();

    document.moveTo(laterPath);

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("the language a page should have", () => {
  it("is the one of an English public address, against the cookie", () => {
    chooseInCookie("id");
    const document = openDocumentAt("/saved", "id");

    document.moveTo("/en/competitions", { routerPath: "/competitions" });

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps an English public address that is drawn in English, against the cookie", () => {
    chooseInCookie("id");
    const document = openDocumentAt("/saved", "en");

    document.moveTo("/en/competitions", { routerPath: "/competitions" });

    expect(router.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "id"],
    ["id", "en"],
  ] as const)("is %s from the cookie on a private page drawn in %s", (chosen, drawn) => {
    chooseInCookie(chosen);
    const document = openDocumentAt("/saved", drawn);

    document.moveTo("/inbox");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("is Indonesian without a cookie, so an English page is rebuilt", () => {
    const document = openDocumentAt("/saved", "en");

    document.moveTo("/inbox");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("is Indonesian without a cookie, so an Indonesian page stays", () => {
    const document = openDocumentAt("/saved", "id");

    document.moveTo("/inbox");

    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("a press on the switch", () => {
  it("rebuilds the page once, by the switch alone", () => {
    const document = openDocumentAt("/inbox", "id");

    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    document.drawAgain("en");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
