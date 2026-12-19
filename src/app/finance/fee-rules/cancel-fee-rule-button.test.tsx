// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CancelFeeRuleButton } from "./cancel-fee-rule-button";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const openConfirm = () => {
  render(
    <UIPrimitivesProvider>
      <CancelFeeRuleButton ruleId="rule_1" />
    </UIPrimitivesProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Batalkan aturan" }));
};

const pressMainAction = () => {
  const dialog = screen.getByRole("alertdialog", { name: "Batalkan aturan terjadwal?" });
  const buttons = dialog.querySelectorAll("button");
  const main = [...buttons].find((button) => button.textContent === "Batalkan aturan");
  fireEvent.click(main as HTMLElement);
};

describe("the cancel button of a scheduled fee rule", () => {
  it("cancels after the confirm and refreshes", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ rule: {} }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    openConfirm();

    pressMainAction();

    expect(await screen.findByText("Aturan dibatalkan.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestedUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestedUrl).toBe("/api/finance-ops/fee-rules/rule_1");
    expect(init.method).toBe("DELETE");
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with the server's words on a refusal", async () => {
    const message = "Aturan ini mulai berlaku kurang dari 1 jam lagi dan tidak bisa dibatalkan.";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "fee_rule_cancel_too_late", message } }), {
            status: 409,
          }),
      ),
    );
    openConfirm();

    pressMainAction();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
