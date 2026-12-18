// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { PersonalDataCard } from "./personal-data-card";

const USER_ID = "user-1";

const INITIAL = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2004-05-17",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const renderCard = () =>
  render(
    <UIPrimitivesProvider>
      <PersonalDataCard expectedUserId={USER_ID} initial={INITIAL} />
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

  it("saves the four fields trimmed, for the account the page was drawn for", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ profile: {} }));
    vi.stubGlobal("fetch", fetchMock);
    renderCard();

    fireEvent.change(screen.getByLabelText(/Nomor telepon/), {
      target: { value: " 089999999999 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    const [address, request] = fetchMock.mock.calls[0]!;
    expect(address).toBe("/api/v1/candidate/me/profile");
    expect(request.method).toBe("PATCH");
    expect(new Headers(request.headers).get("x-expected-user-id")).toBe(USER_ID);
    expect(JSON.parse(request.body)).toEqual({ ...INITIAL, phoneNumber: "089999999999" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says Belum disimpan while a field differs from the last save, and not after Simpan", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ profile: {} })));
    renderCard();
    expect(screen.queryByText("Belum disimpan")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Nama lengkap/), { target: { value: "Dimas P." } });
    expect(screen.getByText("Belum disimpan")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Nama lengkap/), {
      target: { value: "Dimas Pratama" },
    });
    expect(screen.queryByText("Belum disimpan")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Nama lengkap/), { target: { value: "Dimas P." } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    expect(screen.queryByText("Belum disimpan")).toBeNull();
  });

  it("says the save failed and does not refresh when the server refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: { code: "candidate_profile_invalid_value" } }, 400),
        ),
    );
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(
      await screen.findByText("Gagal menyimpan data. Periksa kembali isian Anda."),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
