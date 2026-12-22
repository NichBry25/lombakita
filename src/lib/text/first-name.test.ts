import { describe, expect, it, vi } from "vitest";
import { greetingFirstNameOf } from "./first-name";

describe("greeting first name", () => {
  it("uses the profile name first and does not read the account", async () => {
    const readAccountName = vi.fn().mockResolvedValue("Dewi Lestari");

    const name = await greetingFirstNameOf("Bela Rahma", "Sari Wulan", readAccountName);

    expect(name).toBe("Bela");
    expect(readAccountName).not.toHaveBeenCalled();
  });

  it("uses the session name when the profile has none and does not read the account", async () => {
    const readAccountName = vi.fn().mockResolvedValue("Dewi Lestari");

    const name = await greetingFirstNameOf(null, "Sari Wulan", readAccountName);

    expect(name).toBe("Sari");
    expect(readAccountName).not.toHaveBeenCalled();
  });

  it("reads the account name when the profile and the session have none", async () => {
    const readAccountName = vi.fn().mockResolvedValue("Dewi Lestari");

    const name = await greetingFirstNameOf(null, undefined, readAccountName);

    expect(name).toBe("Dewi");
    expect(readAccountName).toHaveBeenCalledTimes(1);
  });

  it("treats a blank profile name as no name", async () => {
    const readAccountName = vi.fn().mockResolvedValue("Dewi Lestari");

    const nameFromSession = await greetingFirstNameOf("   ", "Sari Wulan", readAccountName);
    const nameFromAccount = await greetingFirstNameOf("   ", "", readAccountName);

    expect(nameFromSession).toBe("Sari");
    expect(nameFromAccount).toBe("Dewi");
    expect(readAccountName).toHaveBeenCalledTimes(1);
  });

  it("gives no name when all three are blank", async () => {
    const readsBlank = vi.fn().mockResolvedValue("  ");
    const readsNull = vi.fn().mockResolvedValue(null);

    const nameFromBlankAccount = await greetingFirstNameOf("", " ", readsBlank);
    const nameFromNullAccount = await greetingFirstNameOf(null, null, readsNull);

    expect(nameFromBlankAccount).toBeNull();
    expect(nameFromNullAccount).toBeNull();
  });
});
