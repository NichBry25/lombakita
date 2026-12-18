// @vitest-environment jsdom

import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { PersonalDataCard, type PersonalDataCardHandle } from "./personal-data-card";

const USER_ID = "user-1";

const INITIAL = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2004-05-17",
};

const renderCard = () =>
  render(
    <UIPrimitivesProvider>
      <PersonalDataCard
        expectedUserId={USER_ID}
        initial={INITIAL}
        handleRef={createRef<PersonalDataCardHandle>()}
        onUnsavedChange={() => undefined}
        onSaveRequested={() => undefined}
      />
    </UIPrimitivesProvider>,
  );

const valueOf = (label: RegExp): string => (screen.getByLabelText(label) as HTMLInputElement).value;

afterEach(() => {
  cleanup();
  refresh.mockClear();
  vi.unstubAllGlobals();
});

describe("the Data pribadi card", () => {
  it("is the card the address #data-pribadi opens, headed Data pribadi with its info bubble", () => {
    const { container } = renderCard();

    const card = container.querySelector("#data-pribadi");
    expect(card?.querySelector("h2")?.textContent).toBe("Data pribadi");
    expect(
      screen.getByText("Data ini tidak pernah tampil di profil publik Anda.").closest(".info-hint"),
    ).not.toBeNull();
  });

  it("shows the four saved fields", () => {
    renderCard();

    expect(valueOf(/Nama lengkap/)).toBe("Dimas Pratama");
    expect(valueOf(/Nomor telepon/)).toBe("081234567890");
    expect(valueOf(/Tanggal lahir/)).toBe("2004-05-17");
    expect(screen.getByText("Mahasiswa")).toBeTruthy();
  });
});
