// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { HostTrustWatchList, type HostTrustWatchItem } from "./host-trust-watch-list";

const HEADING = "Domain watch";
const DESCRIPTION =
  "Accounts that became trusted through an organization domain that in the last 90 days had an organizer whose trusted status was removed. These accounts still go live right away. Check them if needed.";

const citra: HostTrustWatchItem = {
  userId: "user_citra",
  name: "Citra Lestari",
  signInEmail: "citra.lokal@seed.lombakita.local",
  organizationEmail: "citra@acme.example",
  domain: "acme.example",
  trustedSince: "2026-11-20T03:00:00.000Z",
  watchEndsAt: "2027-02-10T03:00:00.000Z",
};

let answer: () => Response | Promise<Response> = () => new Response("{}", { status: 500 });
vi.stubGlobal(
  "fetch",
  vi.fn(async () => answer()),
);

afterEach(() => {
  answer = () => new Response("{}", { status: 500 });
});

const listOf = (watchList: HostTrustWatchItem[], total: number) => () =>
  new Response(JSON.stringify({ watchList, total }));

const showInEnglish = () =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <HostTrustWatchList />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

describe("the domain watch on an English page", () => {
  it("names the loading state", () => {
    answer = () => new Promise<Response>(() => {});
    showInEnglish();

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading domain watch");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(HEADING);
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
  });

  it("says that the list cannot be loaded, in the message and on the page", async () => {
    showInEnglish();

    expect(await screen.findByText("The watch list cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("The watch list cannot be loaded yet. Reload the page.")).toBeTruthy();
    expect(screen.getByText("Reload the page.")).toBeTruthy();
  });

  it("says that the watch is clear", async () => {
    answer = listOf([], 0);
    showInEnglish();

    expect(await screen.findByText("The watch is clear")).toBeTruthy();
    expect(
      screen.getByText("There are no new accounts on the domains being watched."),
    ).toBeTruthy();
  });

  it("names the table, its columns, the link of a row and the paging", async () => {
    answer = listOf([citra], 40);
    showInEnglish();

    expect(await screen.findByRole("region", { name: HEADING })).toBeTruthy();
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual([
      "Name",
      "Account email",
      "Organization email",
      "Domain",
      "Trusted since",
      "Watch ends",
      "Open in the moderation console",
    ]);
    const link = screen.getByRole("link", {
      name: "Open in the moderation console: Citra Lestari",
    });
    expect(link.textContent).toBe("Open in the moderation console");
    expect(screen.getByRole("navigation", { name: "Domain watch pages" })).toBeTruthy();
  });
});
