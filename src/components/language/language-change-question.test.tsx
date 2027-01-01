import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, startTransition, type ReactNode } from "react";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user_1" } }, status: "authenticated" }),
}));

import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  LanguageChangeQuestionProvider,
  useLanguageChangeQuestion,
  useReadLanguageChangeQuestion,
  type LanguageChangeQuestion,
} from "./language-change-question";
import { LanguageProvider } from "./language-context";
import { LanguageSwitch } from "./language-switch";

const ALLOWING: LanguageChangeQuestion = {
  title: "A title that allows",
  body: "A body that allows.",
  allowsChange: true,
};

const REFUSING: LanguageChangeQuestion = {
  title: "A title that refuses",
  body: "A body that refuses.",
  allowsChange: false,
};

function Asker({ question }: { question: LanguageChangeQuestion | null }) {
  useLanguageChangeQuestion(question);
  return null;
}

function Surroundings({ language, children }: { language: AppLanguage; children: ReactNode }) {
  return (
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>{children}</LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>
  );
}

const drawSwitch = (language: AppLanguage, question: LanguageChangeQuestion | null) =>
  render(
    <Surroundings language={language}>
      <Asker question={question} />
      <LanguageSwitch />
    </Surroundings>,
  );

const PAGE_WORDS = {
  id: {
    otherOption: "English",
    markedOption: "Bahasa Indonesia",
    pressedLanguage: "en",
    cancel: "Batal",
    change: "Ganti bahasa",
    gotIt: "Mengerti",
  },
  en: {
    otherOption: "Indonesian",
    markedOption: "English",
    pressedLanguage: "id",
    cancel: "Cancel",
    change: "Change the language",
    gotIt: "Got it",
  },
} as const;

const PAGE_LANGUAGES = ["id", "en"] as const;

const send = vi.fn();
const spyOnCookieWrites = () => vi.spyOn(document, "cookie", "set");
let writtenCookie: ReturnType<typeof spyOnCookieWrites>;

const radio = (name: string) => screen.getByRole("radio", { name, hidden: true });
const isMarked = (name: string) => radio(name).getAttribute("aria-checked") === "true";
const popUp = () => screen.queryByRole("alertdialog");
const popUpButton = (name: string) => screen.getByRole("button", { name });
const popUpButtonNames = () =>
  Array.from(popUp()!.querySelectorAll("button"), (button) => button.textContent);
const titleOfPopUp = () => popUp()!.querySelector(".modal-title")?.textContent;
const bodyOfPopUp = () => popUp()!.querySelector(".modal-body")?.textContent;
const pressEscape = () => fireEvent.keyDown(document, { key: "Escape" });
const tapOutside = () => fireEvent.click(document.querySelector(".modal-backdrop")!);
const popUpIsGone = () => waitFor(() => expect(popUp()).toBeNull());
// The focus returns in an effect clean-up that can run after the pop-up has left the page.
const focusIsOn = (button: Element) => waitFor(() => expect(document.activeElement).toBe(button));

function expectNothingChanged(markedOption: string) {
  expect(writtenCookie).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(router.refresh).not.toHaveBeenCalled();
  expect(isMarked(markedOption)).toBe(true);
}

beforeEach(() => {
  window.history.replaceState(null, "", "/inbox");
  send.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
  writtenCookie = spyOnCookieWrites();
});

afterEach(() => {
  router.refresh.mockReset();
  send.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a press with a question that allows the change", () => {
  it.each(PAGE_LANGUAGES)("opens the pop-up in the page language %s", (language) => {
    const words = PAGE_WORDS[language];
    drawSwitch(language, ALLOWING);

    fireEvent.click(radio(words.otherOption));

    expect(titleOfPopUp()).toBe("A title that allows");
    expect(bodyOfPopUp()).toBe("A body that allows.");
    expect(popUpButtonNames()).toEqual([words.cancel, words.change]);
    expect(popUpButton(words.change).className).toContain("modal-main-action");
    expect(document.activeElement).toBe(popUpButton(words.cancel));
    expectNothingChanged(words.markedOption);
  });

  it.each([
    ["the safe choice", () => fireEvent.click(popUpButton("Batal"))],
    ["Escape", pressEscape],
    ["a tap outside", tapOutside],
  ])("changes nothing after %s", async (_way, leave) => {
    drawSwitch("id", ALLOWING);
    radio("English").focus();
    fireEvent.click(radio("English"));

    leave();

    await popUpIsGone();
    expectNothingChanged("Bahasa Indonesia");
    await focusIsOn(radio("English"));
  });

  it.each(PAGE_LANGUAGES)(
    "changes to the pressed language after the main action, from the page language %s",
    async (language) => {
      const words = PAGE_WORDS[language];
      drawSwitch(language, ALLOWING);
      fireEvent.click(radio(words.otherOption));

      fireEvent.click(popUpButton(words.change));

      await popUpIsGone();
      expect(writtenCookie.mock.calls).toEqual([
        [`lombakita-language=${words.pressedLanguage}; path=/; max-age=31536000; SameSite=Lax`],
      ]);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0]).toBe("/api/v1/users/me/language");
      expect(send.mock.calls[0]![1].body).toBe(`{"language":"${words.pressedLanguage}"}`);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    },
  );

  it("marks the pressed option while the page is built after the main action", async () => {
    let finishRebuild = () => {};
    const rebuild = new Promise<void>((resolve) => {
      finishRebuild = resolve;
    });
    router.refresh.mockImplementation(() => startTransition(() => rebuild));
    drawSwitch("id", ALLOWING);
    fireEvent.click(radio("English"));

    await act(async () => {
      fireEvent.click(popUpButton("Ganti bahasa"));
    });

    expect(isMarked("English")).toBe(true);
    expect(radio("English").getAttribute("aria-busy")).toBe("true");
    await act(async () => finishRebuild());
  });
});

describe("a press with a question that does not allow the change", () => {
  it.each(PAGE_LANGUAGES)("offers one action in the page language %s", (language) => {
    const words = PAGE_WORDS[language];
    drawSwitch(language, REFUSING);

    fireEvent.click(radio(words.otherOption));

    expect(titleOfPopUp()).toBe("A title that refuses");
    expect(bodyOfPopUp()).toBe("A body that refuses.");
    expect(popUpButtonNames()).toEqual([words.gotIt]);
    expect(popUpButton(words.gotIt).className).toContain("modal-main-action");
    expect(document.activeElement).toBe(popUpButton(words.gotIt));
    expectNothingChanged(words.markedOption);
  });

  it.each([
    ["its only action", () => fireEvent.click(popUpButton("Mengerti"))],
    ["Escape", pressEscape],
    ["a tap outside", tapOutside],
  ])("changes nothing after %s", async (_way, leave) => {
    drawSwitch("id", REFUSING);
    radio("English").focus();
    fireEvent.click(radio("English"));

    leave();

    await popUpIsGone();
    expectNothingChanged("Bahasa Indonesia");
    await focusIsOn(radio("English"));
  });
});

describe("what comes before and after the question", () => {
  it.each([
    ["allows", ALLOWING],
    ["refuses", REFUSING],
  ])("opens no pop-up on the marked option when the question %s", (_case, question) => {
    drawSwitch("id", question);

    fireEvent.click(radio("Bahasa Indonesia"));

    expect(popUp()).toBeNull();
    expect(writtenCookie.mock.calls).toEqual([
      ["lombakita-language=id; path=/; max-age=31536000; SameSite=Lax"],
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1].body).toBe('{"language":"id"}');
    expect(router.refresh).not.toHaveBeenCalled();
    expect(isMarked("Bahasa Indonesia")).toBe(true);
  });

  it("does not load a public page before the answer", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", {
      pathname: "/competitions",
      search: "",
      hash: "",
      assign,
      reload: vi.fn(),
    });
    drawSwitch("id", ALLOWING);

    fireEvent.click(radio("English"));

    expect(assign).not.toHaveBeenCalled();
    expectNothingChanged("Bahasa Indonesia");

    fireEvent.click(popUpButton("Ganti bahasa"));

    await popUpIsGone();
    expect(assign.mock.calls).toEqual([["/en/competitions"]]);
  });
});

function ReadQuestion({ onRead }: { onRead: (title: string | null) => void }) {
  const readQuestion = useReadLanguageChangeQuestion();
  return <button onClick={() => onRead(readQuestion()?.title ?? null)}>read</button>;
}

describe("the question that is held", () => {
  const onRead = vi.fn();
  const read = () => {
    fireEvent.click(screen.getByRole("button", { name: "read" }));
    return onRead.mock.lastCall![0];
  };

  const page = (questions: { first: boolean; second: boolean }) => (
    <LanguageChangeQuestionProvider>
      {questions.first ? <Asker question={ALLOWING} /> : null}
      {questions.second ? <Asker question={REFUSING} /> : null}
      <ReadQuestion onRead={onRead} />
    </LanguageChangeQuestionProvider>
  );

  it("is gone after its component left", () => {
    const { rerender } = render(page({ first: true, second: false }));
    expect(read()).toBe("A title that allows");

    rerender(page({ first: false, second: false }));

    expect(read()).toBeNull();
  });

  it("stays for a later component when the first one leaves", () => {
    const { rerender } = render(page({ first: true, second: false }));
    rerender(page({ first: true, second: true }));
    expect(read()).toBe("A title that refuses");

    rerender(page({ first: false, second: true }));

    expect(read()).toBe("A title that refuses");
  });

  it("is gone once its component hands null", () => {
    const withQuestion = (question: LanguageChangeQuestion | null) => (
      <LanguageChangeQuestionProvider>
        <Asker question={question} />
        <ReadQuestion onRead={onRead} />
      </LanguageChangeQuestionProvider>
    );
    const { rerender } = render(withQuestion(ALLOWING));

    rerender(withQuestion(null));

    expect(read()).toBeNull();
  });
});

describe("the hooks outside their provider", () => {
  const thrown =
    "The language change question hooks must be used inside <LanguageChangeQuestionProvider>";

  it("throws when a question is set", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<Asker question={ALLOWING} />)).toThrow(thrown);
  });

  it("throws when the question is read", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<ReadQuestion onRead={() => {}} />)).toThrow(thrown);
  });
});
