// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  emptyProfileCollections,
  type ProfileCollections,
} from "@/server/user-profile/profile-collections-core";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { ProfileCollectionsEditor } from "./profile-collections-editor";

const USER_ID = "user-1";

const collectionsWithOneExperience = (): ProfileCollections => ({
  ...emptyProfileCollections(),
  experiences: [
    {
      id: "exp-1",
      title: "Magang Analis",
      organizationName: "Lombakita",
      location: null,
      startDate: null,
      endDate: null,
      isCurrent: false,
      description: null,
    },
  ],
});

const renderEditor = () =>
  render(
    <UIPrimitivesProvider>
      <ProfileCollectionsEditor
        expectedUserId={USER_ID}
        initial={collectionsWithOneExperience()}
        handleRef={null}
        isCvImportPending={false}
      />
    </UIPrimitivesProvider>,
  );

const findTrash = () => screen.queryByRole("button", { name: "Hapus pengalaman Magang Analis" });

const openDeleteConfirm = () => {
  fireEvent.click(screen.getByRole("button", { name: "Hapus pengalaman Magang Analis" }));
  return screen.getByRole("alertdialog");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("deleting a saved profile entry", () => {
  it("opens from a red icon-only button", () => {
    renderEditor();

    expect(findTrash()?.getAttribute("data-tone")).toBe("danger");
  });

  it("ends in a red main button", () => {
    renderEditor();

    const confirm = openDeleteConfirm();
    const mainButton = within(confirm).getByRole("button", { name: "Hapus pengalaman" });

    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });

  it("asks first, sends nothing until confirmed and keeps the entry until the server answers OK", async () => {
    let answer: (response: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();

    const confirm = openDeleteConfirm();

    expect(within(confirm).getByText("Hapus pengalaman ini?")).toBeTruthy();
    expect(confirm.textContent).toContain("“Magang Analis” akan dihapus dari profil Anda.");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(findTrash()).not.toBeNull();

    fireEvent.click(within(confirm).getByRole("button", { name: "Hapus pengalaman" }));

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/users/me/profile/experiences/exp-1");
    expect(init.method).toBe("DELETE");
    expect(new Headers(init.headers).get("X-Expected-User-Id")).toBe(USER_ID);
    expect(findTrash()).not.toBeNull();
    expect(screen.queryByRole("alertdialog")).not.toBeNull();

    await act(async () => answer(new Response("{}", { status: 200 })));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(findTrash()).toBeNull();
  });

  it("keeps the entry and shows the failure inside the pop-up when the server refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    renderEditor();

    const confirm = openDeleteConfirm();
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Hapus pengalaman" }));
    });

    const alert = await within(screen.getByRole("alertdialog")).findByRole("alert");
    expect(alert.textContent).toContain("Gagal menghapus entri. Coba lagi.");
    expect(findTrash()).not.toBeNull();
  });

  it("keeps the entry and shows the failure inside the pop-up when the request cannot be sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    renderEditor();

    const confirm = openDeleteConfirm();
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Hapus pengalaman" }));
    });

    const alert = await within(screen.getByRole("alertdialog")).findByRole("alert");
    expect(alert.textContent).toContain("Gagal terhubung ke server. Coba lagi.");
    expect(findTrash()).not.toBeNull();
  });
});

describe("adding an experience without an organisation", () => {
  const labelOf = (field: HTMLElement) =>
    document.querySelector(`label[for="${field.id}"]`) as HTMLElement;

  it("an experience saved with Organisasi empty sends no organisation", async () => {
    const savedEntry = {
      id: "exp-2",
      title: "Barista",
      organizationName: null,
      location: null,
      startDate: null,
      endDate: null,
      isCurrent: false,
      description: null,
    };
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ entry: savedEntry }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Tambah pengalaman" }));
    fireEvent.change(screen.getByLabelText(/Jabatan/), { target: { value: "Barista" } });
    const organisationLabel = labelOf(screen.getByLabelText(/Organisasi/));
    const locationLabel = labelOf(screen.getByLabelText(/Lokasi/));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.title).toBe("Barista");
    expect(body.organizationName).toBeNull();
    expect(organisationLabel.querySelector(".form-label-optional")?.textContent).toBe(
      locationLabel.querySelector(".form-label-optional")?.textContent,
    );
    expect(organisationLabel.querySelector(".form-label-optional")).not.toBeNull();
  });
});

describe("ordering and linking skills", () => {
  const skills = ["SQL", "Python", "Figma"].map((name, index) => ({
    id: `skill-${index + 1}`,
    name,
    position: index + 1,
    links: [],
  }));

  const renderSkills = () =>
    render(
      <UIPrimitivesProvider>
        <ProfileCollectionsEditor
          expectedUserId={USER_ID}
          handleRef={null}
          isCvImportPending={false}
          initial={{ ...collectionsWithOneExperience(), skills }}
        />
      </UIPrimitivesProvider>,
    );

  const skillNames = () =>
    Array.from(document.querySelectorAll(".pf-skill-edit-row .pf-entry-title")).map(
      (node) => node.textContent,
    );

  const jsonOk = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("moves a skill down with the arrow key and saves the whole order", async () => {
    const fetchMock = vi.fn(async () => jsonOk({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderSkills();

    fireEvent.keyDown(screen.getByRole("button", { name: /^Pindahkan SQL/ }), {
      key: "ArrowDown",
    });

    expect(skillNames()).toEqual(["Python", "SQL", "Figma"]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("/api/v1/users/me/profile/skill-order");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({
      skillIds: ["skill-2", "skill-1", "skill-3"],
    });
  });

  it("puts the earlier order back when the save is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "profile_collection_invalid_value" } }), {
            status: 400,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    renderSkills();

    fireEvent.keyDown(screen.getByRole("button", { name: /^Pindahkan Figma/ }), {
      key: "ArrowUp",
    });

    expect(skillNames()).toEqual(["SQL", "Figma", "Python"]);
    await screen.findByText("Gagal menyimpan data. Periksa kembali isian Anda.");
    expect(skillNames()).toEqual(["SQL", "Python", "Figma"]);
  });

  it("sends no save for a move past either end", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderSkills();

    fireEvent.keyDown(screen.getByRole("button", { name: /^Pindahkan SQL/ }), { key: "ArrowUp" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("offers an experience added on this visit as a link, with no reload", async () => {
    const added = {
      id: "exp-2",
      title: "Ketua Panitia",
      organizationName: null,
      location: null,
      startDate: null,
      endDate: null,
      isCurrent: false,
      description: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonOk({ entry: added })),
    );
    renderSkills();

    fireEvent.click(screen.getByRole("button", { name: "Tambah pengalaman" }));
    fireEvent.change(screen.getByLabelText(/^Jabatan/), { target: { value: "Ketua Panitia" } });
    const addPanel = screen.getByLabelText(/^Jabatan/).closest(".pf-entry-new")! as HTMLElement;
    fireEvent.click(within(addPanel).getByRole("button", { name: "Simpan" }));
    await screen.findByText("Pengalaman ditambahkan.");

    fireEvent.click(screen.getByRole("combobox", { name: /Tautkan SQL/ }));
    expect(screen.getByRole("option", { name: "Pengalaman: Ketua Panitia" })).toBeTruthy();
  });

  it("links a skill to an experience and shows the link", async () => {
    const fetchMock = vi.fn(async () => jsonOk({ linked: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderSkills();

    fireEvent.click(screen.getByRole("combobox", { name: /Tautkan SQL/ }));
    fireEvent.click(screen.getByRole("option", { name: "Pengalaman: Magang Analis" }));

    await screen.findByRole("button", { name: "Lepas Magang Analis dari SQL" });
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("/api/v1/users/me/profile/skill-links");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      skillId: "skill-1",
      kind: "experience",
      itemId: "exp-1",
    });
  });
});

describe("the actions of a saved profile entry", () => {
  it("keeps the edit and delete buttons of an entry in one action group", () => {
    renderEditor();

    const edit = screen.getByRole("button", { name: "Ubah pengalaman Magang Analis" });
    const trash = screen.getByRole("button", { name: "Hapus pengalaman Magang Analis" });

    const group = edit.closest(".pf-entry-actions");
    expect(group).not.toBeNull();
    expect(group?.contains(trash)).toBe(true);
    expect(group?.parentElement?.classList.contains("pf-entry-row")).toBe(true);
  });
});

describe("the file of a certificate", () => {
  const renderCertificate = () =>
    render(
      <UIPrimitivesProvider>
        <ProfileCollectionsEditor
          expectedUserId={USER_ID}
          handleRef={null}
          isCvImportPending={false}
          initial={{
            ...emptyProfileCollections(),
            certifications: [
              {
                id: "cert-1",
                name: "Sertifikat Data",
                issuer: null,
                issueDate: null,
                expiryDate: null,
                credentialId: null,
                credentialUrl: null,
                fileName: "lama.pdf",
                fileUrl: null,
              },
            ],
          }}
        />
      </UIPrimitivesProvider>,
    );

  const uploadButton = () => screen.getByRole("button", { name: "Unggah berkas pengganti" });
  const removeButton = () => screen.getByRole("button", { name: "Hapus berkas" });

  const startUploading = async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/upload-url")
          ? new Response(
              JSON.stringify({ uploadUrl: "https://storage.example.test/put", fileKey: "c-1" }),
            )
          : new Response("{}"),
      ),
    );
    const uploads = stubStorageUploads();
    renderCertificate();
    const file = new File(["%PDF-1.4"], "baru.pdf", { type: "application/pdf" });
    const input = document.querySelector('.pf-cert-file input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    return uploads[0]!;
  };

  it("shows one bar and marks Unggah as busy and Hapus berkas as only disabled", async () => {
    const upload = await startUploading();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(uploadButton().getAttribute("aria-busy")).toBe("true");
    expect(removeButton()).toHaveProperty("disabled", true);
    expect(removeButton().getAttribute("aria-busy")).toBeNull();

    act(() => upload.answer(200));

    expect(await screen.findByText("Berkas sertifikat diunggah.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(uploadButton().getAttribute("aria-busy")).toBeNull();
  });

  it("shows no bar after a refused upload and names the refusal", async () => {
    const upload = await startUploading();

    act(() => upload.answer(403));

    expect(await screen.findByText("Gagal mengunggah berkas ke penyimpanan.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("marks Hapus berkas as busy and Unggah as only disabled while the file is removed", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    renderCertificate();

    fireEvent.click(removeButton());

    expect(removeButton().getAttribute("aria-busy")).toBe("true");
    expect(uploadButton()).toHaveProperty("disabled", true);
    expect(uploadButton().getAttribute("aria-busy")).toBeNull();
    await act(async () => answer(new Response("{}")));
  });
});
