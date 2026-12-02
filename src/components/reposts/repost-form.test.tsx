// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { RepostForm } from "@/components/reposts/repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/reposts/baru",
  useRouter: () => ({ push: routerPush, refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const API_PATH = "/api/platform-ops/reposts";

const renderForm = (values: Partial<RepostFormValues> = {}) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <RepostForm
          competitionId={null}
          status="new"
          initialValues={{ ...EMPTY_REPOST_FORM_VALUES, ...values }}
          apiBasePath={API_PATH}
          listHref="/admin/reposts"
          editHrefFor={(id) => `/admin/reposts/${id}`}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const labelWithMarker = (name: string, marker: "wajib" | "opsional") =>
  marker === "wajib"
    ? new RegExp(`^${name} \\* \\(wajib\\)$`)
    : new RegExp(`^${name} \\(opsional\\)$`);

const chooseOption = (comboboxName: RegExp, optionName: string) => {
  fireEvent.click(screen.getByRole("combobox", { name: comboboxName }));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(optionName) }));
};

describe("the required and optional markers", () => {
  it("marks a field the publish needs as wajib and one it does not need as opsional", () => {
    renderForm();

    expect(screen.getByLabelText(labelWithMarker("Judul", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Nama penyelenggara", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Akun sumber", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Tautan pendaftaran", "wajib"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib"))).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Platform (wajib)" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Lokasi (wajib)" })).toBeTruthy();

    expect(screen.getByLabelText(labelWithMarker("Situs penyelenggara", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Tautan buku panduan", "opsional"))).toBeTruthy();
    expect(screen.getByLabelText(labelWithMarker("Jam penutupan", "opsional"))).toBeTruthy();
  });
});

describe("the fee choice", () => {
  it("shows the amount and the basis only when a fee is stated", () => {
    renderForm();

    expect(screen.queryByLabelText(/^Biaya \(rupiah\)/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Biaya dihitung/ })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: /Ada biaya/ }));

    expect(screen.getByLabelText(labelWithMarker("Biaya \\(rupiah\\)", "wajib"))).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Biaya dihitung (wajib)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /Gratis/ }));

    expect(screen.queryByLabelText(/^Biaya \(rupiah\)/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Biaya dihitung/ })).toBeNull();
  });
});

describe("the city field", () => {
  it("appears for an offline competition and not for an online one", () => {
    renderForm({ location: "offline" });
    expect(screen.getByLabelText(labelWithMarker("Kota", "wajib"))).toBeTruthy();
    cleanup();

    renderForm({ location: "online" });
    expect(screen.queryByLabelText(/^Kota/)).toBeNull();
  });

  it("goes away when the location is changed to online", () => {
    renderForm({ location: "offline" });
    expect(screen.getByLabelText(labelWithMarker("Kota", "wajib"))).toBeTruthy();

    chooseOption(/^Lokasi/, "Online");

    expect(screen.queryByLabelText(/^Kota/)).toBeNull();
  });
});

describe("a WhatsApp source", () => {
  it("makes the original post link optional", () => {
    renderForm({ sourcePlatform: "instagram" });
    expect(screen.getByLabelText(labelWithMarker("Tautan postingan asli", "wajib"))).toBeTruthy();

    chooseOption(/^Platform/, "WhatsApp");

    expect(
      screen.getByLabelText(labelWithMarker("Tautan postingan asli", "opsional")),
    ).toBeTruthy();
    expect(screen.getByText("Siaran WhatsApp tidak punya tautan publik.")).toBeTruthy();
  });
});

describe("the description", () => {
  it("is held to the character limit of a repost", () => {
    renderForm();
    const description = screen.getByLabelText(/^Deskripsi/) as HTMLTextAreaElement;

    expect(description.maxLength).toBe(MAX_REPOST_DESCRIPTION_LENGTH);
    expect(MAX_REPOST_DESCRIPTION_LENGTH).toBe(500);
    expect(screen.getByText("0 / 500")).toBeTruthy();
  });

  it("says so when the limit is reached", () => {
    renderForm({ description: "a".repeat(MAX_REPOST_DESCRIPTION_LENGTH) });

    expect(screen.getByText("500 / 500")).toBeTruthy();
    expect(screen.getAllByText(/Batas 500 karakter tercapai\./).length).toBeGreaterThan(0);
  });
});

describe("saving a new repost", () => {
  it("posts the form and goes to the saved draft", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ repost: { id: "repost-1" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/admin/reposts/repost-1"));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(API_PATH);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body)).title).toBe("Lomba Desain Poster Nasional");
  });

  it("shows the refusal and a link to the listing that already holds the link", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "repost_link_exists",
            message: "x",
            details: { listingPath: "/competitions/info-lomba/lomba-ada" },
          },
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );
    renderForm({ title: "Lomba Desain Poster Nasional" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(screen.getByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy());
    const link = screen.getByRole("link", { name: "Lihat listing" });
    expect(link.getAttribute("href")).toBe("/competitions/info-lomba/lomba-ada");
    expect(routerPush).not.toHaveBeenCalled();
  });
});
