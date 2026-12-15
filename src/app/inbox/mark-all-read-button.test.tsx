// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { MarkAllReadButton } from "./mark-all-read-button";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const renderButton = () =>
  render(
    <UIPrimitivesProvider>
      <MarkAllReadButton expectedUserId="user-1" />
    </UIPrimitivesProvider>,
  );

const pressButton = () =>
  fireEvent.click(screen.getByRole("button", { name: "Tandai semua dibaca" }));

describe("the inbox button Tandai semua dibaca", () => {
  it("posts to the read-all address as the account the page was rendered for", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    renderButton();

    pressButton();

    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
    const [requestedUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestedUrl).toBe("/api/v1/me/notifications/read-all");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get(SESSION_USER_HEADER)).toBe("user-1");
  });

  it("says so and reloads nothing when the server refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 409 })),
    );
    renderButton();

    pressButton();

    expect(
      await screen.findByText("Gagal menandai semua notifikasi sebagai dibaca. Coba lagi."),
    ).toBeTruthy();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
