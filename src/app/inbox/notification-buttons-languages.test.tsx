// @vitest-environment jsdom

import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { DeleteNotificationButton } from "./delete-notification-button";
import { MarkAllReadButton } from "./mark-all-read-button";
import { MarkReadButton } from "./mark-read-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const textShape = <MarkReadButton notificationId="n-1" expectedUserId="user-1" shape="text" />;
const iconShape = <MarkReadButton notificationId="n-1" expectedUserId="user-1" shape="icon" />;
const markAll = <MarkAllReadButton expectedUserId="user-1" />;
const remove = <DeleteNotificationButton notificationId="n-1" expectedUserId="user-1" />;

const pressAndRead = async (
  language: AppLanguage,
  button: ReactElement,
  buttonName: string,
  sentence: string,
): Promise<void> => {
  const { unmount } = render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{button}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: buttonName }));
  expect(await screen.findByText(sentence)).toBeTruthy();
  unmount();
};

const stubRefusal = (code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
    ),
  );

const stubBrokenConnection = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("connection lost");
    }),
  );

const BUTTONS: Array<[string, ReactElement, string, string]> = [
  [
    "mark as read, as text",
    textShape,
    "Mark as read",
    "Could not mark the notification as read. Try again.",
  ],
  [
    "mark as read, as an icon",
    iconShape,
    "Mark as read",
    "Could not mark the notification as read. Try again.",
  ],
  [
    "mark all as read",
    markAll,
    "Mark all as read",
    "Could not mark all notifications as read. Try again.",
  ],
  ["delete", remove, "Delete notification", "Could not delete the notification. Try again."],
];

describe("the notification buttons in English", () => {
  it.each(BUTTONS)("says that %s failed", async (_title, button, name, failure) => {
    stubRefusal("a_code_without_a_sentence");

    await pressAndRead("en", button, name, failure);
  });

  it.each(BUTTONS)("says that the network failed on %s", async (_title, button, name) => {
    stubBrokenConnection();

    await pressAndRead("en", button, name, "Something went wrong with the network. Try again.");
  });
});

describe("a notification that no longer exists, in both languages", () => {
  it.each<[string, ReactElement, string, string]>([
    ["mark as read, as text", textShape, "Tandai dibaca", "Mark as read"],
    ["mark as read, as an icon", iconShape, "Tandai dibaca", "Mark as read"],
    ["delete", remove, "Hapus notifikasi", "Delete notification"],
  ])("is said on %s", async (_title, button, indonesianName, englishName) => {
    stubRefusal("notification_not_found");

    await pressAndRead(
      "id",
      button,
      indonesianName,
      "Notifikasi ini sudah tidak ada. Muat ulang halaman.",
    );
    await pressAndRead(
      "en",
      button,
      englishName,
      "This notification no longer exists. Reload the page.",
    );
  });
});
