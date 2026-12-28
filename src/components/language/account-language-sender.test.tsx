// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const auth = vi.hoisted(() => ({
  status: "authenticated" as "unauthenticated" | "loading" | "authenticated",
  userId: null as string | null,
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
// A new session object on every drawing, as next-auth hands one out now and then.
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: auth.userId === null ? null : { user: { id: auth.userId } },
    status: auth.status,
  }),
}));

import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { removeUnsentLanguage } from "./account-language-note";
import { AccountLanguageSender } from "./account-language-sender";
import {
  LanguageChangeQuestionProvider,
  useLanguageChangeQuestion,
  type LanguageChangeQuestion,
} from "./language-change-question";
import { LanguageProvider } from "./language-context";
import { LanguageSwitch } from "./language-switch";

const NOTE_KEY = "lombakita-unsent-language";

const REFUSING: LanguageChangeQuestion = {
  title: "A title that refuses",
  body: "A body that refuses.",
  allowsChange: false,
};

const ALLOWING: LanguageChangeQuestion = {
  title: "A title that allows",
  body: "A body that allows.",
  allowsChange: true,
};

function Asker({ question }: { question: LanguageChangeQuestion | null }) {
  useLanguageChangeQuestion(question);
  return null;
}

type PageSettings = {
  language?: AppLanguage;
  question?: LanguageChangeQuestion | null;
  hasSecondSwitch?: boolean;
};

const page = ({ language = "id", question = null, hasSecondSwitch = false }: PageSettings = {}) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <AccountLanguageSender />
        <Asker question={question} />
        <LanguageSwitch />
        {hasSecondSwitch ? <LanguageSwitch /> : null}
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

function signIn(userId: string) {
  auth.status = "authenticated";
  auth.userId = userId;
}

function signOut() {
  auth.status = "unauthenticated";
  auth.userId = null;
}

function loadTheSession() {
  auth.status = "loading";
  auth.userId = null;
}

function chooseInCookie(language: AppLanguage) {
  document.cookie = `lombakita-language=${language}; path=/`;
}

function removeLanguageCookie() {
  document.cookie = "lombakita-language=; path=/; max-age=0";
}

const cookieTextOf = (language: AppLanguage) =>
  `lombakita-language=${language}; path=/; max-age=31536000; SameSite=Lax`;

const noteInStorage = () => window.localStorage.getItem(NOTE_KEY);

const noteTextOf = (language: string, userId: string | null) =>
  JSON.stringify({ language, userId });

const OPTION_NAMES = { id: "Bahasa Indonesia", en: "English" } as const;

// The names of an Indonesian page, which is the language a drawn page has unless a test says so.
const press = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("radio", { name: OPTION_NAMES[language] }));

const send = vi.fn();
type HeldAnswer = { resolve: (answer: Response) => void; reject: (error: Error) => void };
const heldAnswers: HeldAnswer[] = [];

const answerSave = (status = 200) =>
  act(async () => heldAnswers.shift()!.resolve(new Response(null, { status })));

const loseSave = () =>
  act(async () => heldAnswers.shift()!.reject(new TypeError("Failed to fetch")));

const sentRequests = () =>
  send.mock.calls.map(([, init]) => ({
    expectedUser: init.headers.get("X-Expected-User-Id"),
    body: init.body,
  }));

const requestOf = (userId: string, language: AppLanguage) => ({
  expectedUser: userId,
  body: `{"language":"${language}"}`,
});

beforeEach(() => {
  window.localStorage.clear();
  removeUnsentLanguage();
  removeLanguageCookie();
  window.history.replaceState(null, "", "/inbox");
  signIn("user_1");
  send.mockImplementation(
    () =>
      new Promise<Response>((resolve, reject) => {
        heldAnswers.push({ resolve, reject });
      }),
  );
  vi.stubGlobal("fetch", send);
});

// A save left without an answer would hold back every later one of this file.
afterEach(async () => {
  while (heldAnswers.length > 0) await answerSave();
  removeLanguageCookie();
  router.refresh.mockReset();
  send.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a press while the session loads", () => {
  it("is sent for the right person once the session is there", async () => {
    loadTheSession();
    const view = render(page());

    press("en");

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBe(noteTextOf("en", null));

    signIn("user_1");
    view.rerender(page());

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    await answerSave();
    expect(noteInStorage()).toBeNull();
  });

  it("is dropped when the session turns out to be absent", () => {
    loadTheSession();
    const view = render(page());
    press("en");

    signOut();
    view.rerender(page());

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });
});

describe("a press while signed out", () => {
  it("writes no note and sends nothing", () => {
    signOut();
    render(page());

    press("en");

    expect(noteInStorage()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a press while the session is read again", () => {
  it("is sent for the person the session still names", () => {
    const view = render(page());
    auth.status = "loading";
    view.rerender(page());

    press("en");

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
  });
});

describe("a save that does not arrive", () => {
  it.each([
    ["refused", () => answerSave(500)],
    ["lost", loseSave],
  ])("leaves the note when %s, and a page drawn again sends it once", async (_way, fail) => {
    const view = render(page());
    press("en");

    await fail();

    expect(noteInStorage()).toBe(noteTextOf("en", "user_1"));
    expect(send).toHaveBeenCalledTimes(1);

    view.unmount();
    send.mockClear();
    render(page({ language: "en" }));

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    await answerSave();
    expect(send).toHaveBeenCalledTimes(1);
    expect(noteInStorage()).toBeNull();
  });
});

describe("presses while a save runs", () => {
  it("sends the second choice after the answer of the first", async () => {
    render(page());

    press("en");
    press("id");

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    expect(noteInStorage()).toBe(noteTextOf("id", "user_1"));

    await answerSave();

    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "id")]);
    expect(noteInStorage()).toBe(noteTextOf("id", "user_1"));
    await answerSave();
    expect(noteInStorage()).toBeNull();
  });

  it.each([
    [["en", "id", "en"], ["en"]],
    [
      ["id", "id", "en"],
      ["id", "en"],
    ],
  ] as const)("sends the last of the presses %j", async (presses, sentLanguages) => {
    render(page());

    for (const language of presses) press(language);

    expect(send).toHaveBeenCalledTimes(1);
    while (heldAnswers.length > 0) await answerSave();
    expect(sentRequests()).toEqual(sentLanguages.map((language) => requestOf("user_1", language)));
    expect(noteInStorage()).toBeNull();
  });

  it("sends a newer choice once when the first save is refused", async () => {
    render(page());
    press("en");
    press("id");

    await answerSave(409);

    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "id")]);
    await answerSave(500);
    expect(send).toHaveBeenCalledTimes(2);
    expect(noteInStorage()).toBe(noteTextOf("id", "user_1"));
  });
});

describe("a save refused because another person is signed in", () => {
  it("leaves nothing to send on the next person's page", async () => {
    const view = render(page());
    press("en");

    await answerSave(409);
    view.unmount();
    send.mockClear();
    signIn("user_2");
    render(page({ language: "en" }));

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });

  it("keeps a newer choice, which is sent once", async () => {
    render(page());
    press("en");
    press("id");

    await answerSave(409);

    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "id")]);
    expect(noteInStorage()).toBe(noteTextOf("id", "user_1"));
    await answerSave();
    expect(send).toHaveBeenCalledTimes(2);
    expect(noteInStorage()).toBeNull();
  });
});

describe("a save refused for another reason", () => {
  it.each([403, 500])("leaves the note after a %d", async (status) => {
    render(page());
    press("en");

    await answerSave(status);

    expect(send).toHaveBeenCalledTimes(1);
    expect(noteInStorage()).toBe(noteTextOf("en", "user_1"));
  });
});

describe("a person who changes while a save runs", () => {
  it.each(["id", "en"] as const)(
    "is named by the last request after a press on %s",
    async (choice) => {
      const view = render(page());
      press("en");
      signIn("user_2");
      view.rerender(page());

      press(choice);
      await answerSave(500);

      expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_2", choice)]);
    },
  );
});

const FAILED_ANSWERS = [
  ["a lost answer", loseSave],
  ["a 500", () => answerSave(500)],
  ["a 503", () => answerSave(503)],
] as const;

function drawPageAgainFor(userId: string, view: ReturnType<typeof render>) {
  view.unmount();
  signIn(userId);
  return render(page({ language: "en" }));
}

describe("the choice of one person when another is signed in", () => {
  it.each(FAILED_ANSWERS)("is not sent from the next page after %s", async (_answer, fail) => {
    const view = render(page());
    press("en");
    await fail();

    drawPageAgainFor("user_2", view);

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    expect(noteInStorage()).toBeNull();
  });

  it("is not sent from the next page while its save is still open", async () => {
    const view = render(page());
    press("en");

    drawPageAgainFor("user_2", view);
    await loseSave();

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    expect(noteInStorage()).toBeNull();
  });

  it.each(FAILED_ANSWERS)(
    "is not sent when the session changes before %s",
    async (_answer, fail) => {
      const view = render(page());
      press("en");
      signIn("user_2");
      view.rerender(page());

      await fail();

      expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
      expect(noteInStorage()).toBeNull();
    },
  );

  it.each([
    ["a saved answer", () => answerSave(200)],
    ["a 409", () => answerSave(409)],
    ...FAILED_ANSWERS,
  ] as const)(
    "gives way to the other person's choice of the same language after %s",
    async (_answer, answer) => {
      const view = render(page());
      press("en");
      signIn("user_2");
      view.rerender(page());
      press("en");

      await answer();

      expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_2", "en")]);
      expect(noteInStorage()).toBe(noteTextOf("en", "user_2"));
      await answerSave();
      expect(send).toHaveBeenCalledTimes(2);
      expect(noteInStorage()).toBeNull();
    },
  );
});

describe("a choice made while the session loads", () => {
  it("belongs to the person whose session arrives, and to no later one", async () => {
    loadTheSession();
    const view = render(page());
    press("en");
    signIn("user_2");
    view.rerender(page());

    expect(sentRequests()).toEqual([requestOf("user_2", "en")]);
    await loseSave();
    expect(noteInStorage()).toBe(noteTextOf("en", "user_2"));

    drawPageAgainFor("user_3", view);

    expect(sentRequests()).toEqual([requestOf("user_2", "en")]);
    expect(noteInStorage()).toBeNull();
  });
});

describe("the next page of the same person", () => {
  it("sends a choice whose save was lost", async () => {
    const view = render(page());
    press("en");
    await loseSave();

    drawPageAgainFor("user_1", view);

    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "en")]);
  });
});

describe("a stored entry that is no note", () => {
  it.each([
    ["a bare language", "en"],
    ["no JSON", "{language"],
    ["a JSON list", '["en","user_1"]'],
    ["a note of an unknown language", noteTextOf("fr", "user_1")],
    ["a note with a number as the person", '{"language":"en","userId":1}'],
  ])("is removed unsent when it is %s", (_case, entry) => {
    window.localStorage.setItem(NOTE_KEY, entry);
    chooseInCookie("en");

    render(page({ language: "en" }));

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });
});

describe("a press confirmed after the session has arrived", () => {
  it.each([
    ["a session", () => signIn("user_1"), [requestOf("user_1", "en")], noteTextOf("en", "user_1")],
    ["no session", signOut, [], null],
  ])("goes by the moment of the confirmation, with %s", async (_case, arrive, requests, note) => {
    loadTheSession();
    const view = render(page({ question: ALLOWING }));
    press("en");
    arrive();
    view.rerender(page({ question: ALLOWING }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ganti bahasa" }));
    });

    expect(sentRequests()).toEqual(requests);
    expect(noteInStorage()).toBe(note);
  });
});

describe("a save that never answers", () => {
  it("ends after 10 seconds, and the newer choice is sent", async () => {
    const limit = new AbortController();
    const startLimit = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    send.mockImplementationOnce(
      (_address, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          heldAnswers.push({ resolve, reject });
          init.signal?.addEventListener("abort", () =>
            heldAnswers.shift()!.reject(new DOMException("Timed out.", "TimeoutError")),
          );
        }),
    );
    render(page());
    press("en");
    press("id");

    await act(async () => limit.abort());

    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "id")]);
    expect(startLimit).toHaveBeenNthCalledWith(1, 10_000);
  });
});

describe("two switches in one page", () => {
  const pressOnSwitch = (index: number, language: AppLanguage) =>
    fireEvent.click(screen.getAllByRole("radio", { name: OPTION_NAMES[language] })[index]!);

  it("send one request at a time", async () => {
    render(page({ hasSecondSwitch: true }));

    pressOnSwitch(0, "en");
    pressOnSwitch(1, "id");

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    await answerSave();
    expect(sentRequests()).toEqual([requestOf("user_1", "en"), requestOf("user_1", "id")]);
  });
});

describe("a note that waits when a page loads", () => {
  it.each([
    ["another language than the cookie", "en", "id"],
    ["no language", "fr", "id"],
    ["a language while there is no cookie", "en", null],
    ["no language while there is no cookie", "fr", null],
  ] as const)("is removed unsent when it names %s", (_case, note, cookie) => {
    window.localStorage.setItem(NOTE_KEY, noteTextOf(note, "user_1"));
    if (cookie !== null) chooseInCookie(cookie);

    render(page());

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });

  it("is sent when it names the language of the cookie", async () => {
    window.localStorage.setItem(NOTE_KEY, noteTextOf("en", "user_1"));
    chooseInCookie("en");

    render(page({ language: "en" }));

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    await answerSave();
    expect(noteInStorage()).toBeNull();
  });

  it("is sent once for a person, not for each session object, and never for another", async () => {
    window.localStorage.setItem(NOTE_KEY, noteTextOf("en", "user_1"));
    chooseInCookie("en");
    const view = render(page({ language: "en" }));
    await answerSave(500);

    view.rerender(page({ language: "en" }));

    expect(send).toHaveBeenCalledTimes(1);

    signIn("user_2");
    view.rerender(page({ language: "en" }));

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    expect(noteInStorage()).toBeNull();
  });
});

describe("a press on the shown language", () => {
  const assign = vi.fn();
  const reload = vi.fn();

  function openAddress(pathname: string) {
    vi.stubGlobal("location", { pathname, search: "", hash: "", assign, reload });
  }

  afterEach(() => {
    assign.mockReset();
    reload.mockReset();
  });

  it.each([
    ["on a page with one address", "/inbox", null],
    ["on a public page", "/competitions", null],
    ["on a page with a question", "/inbox", REFUSING],
    ["on the address of the two-step setup page", "/auth/mfa/enroll", null],
  ])("saves it on the account and changes nothing %s", (_case, address, question) => {
    openAddress(address);
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(page({ question }));

    press("id");

    expect(sentRequests()).toEqual([requestOf("user_1", "id")]);
    expect(writtenCookie.mock.calls).toEqual([[cookieTextOf("id")]]);
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("writes the cookie alone when signed out", () => {
    signOut();
    const writtenCookie = vi.spyOn(document, "cookie", "set");
    render(page());

    press("id");

    expect(writtenCookie.mock.calls).toEqual([[cookieTextOf("id")]]);
    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });
});

describe("a page opened at an English address with no press", () => {
  it("sends nothing and notes nothing", () => {
    window.history.replaceState(null, "", "/en/competitions");
    chooseInCookie("en");

    render(page({ language: "en" }));

    expect(send).not.toHaveBeenCalled();
    expect(noteInStorage()).toBeNull();
  });
});

describe("a browser that refuses local storage", () => {
  function refuseLocalStorage() {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
  }

  it("draws the page, and a press sends one request and changes the page", async () => {
    refuseLocalStorage();
    render(page());

    press("en");

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await answerSave();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends a choice made while the session loads once it is there", () => {
    refuseLocalStorage();
    loadTheSession();
    const view = render(page());
    press("en");

    signIn("user_1");
    view.rerender(page());

    expect(sentRequests()).toEqual([requestOf("user_1", "en")]);
  });
});
